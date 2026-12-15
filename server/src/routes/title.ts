import { Router } from 'express';
import type { AppConfig } from '../config.js';
import { titleRequestSchema } from '../core/validation.js';
import { log, redactSecrets } from '../logger.js';
import type { ProviderRegistry } from '../providers/index.js';

export function createFallbackTitle(userText: string): string {
  const cleaned = userText
    .replace(/\[mock:[^\]]+\]/gi, '')
    .replace(/[`*_#>[\]()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return 'New Chat';
  const maxLen = 48;
  if (cleaned.length <= maxLen) return cleaned;
  const sliced = cleaned.slice(0, maxLen);
  const lastSpace = sliced.lastIndexOf(' ');
  return (lastSpace > 18 ? sliced.slice(0, lastSpace) : sliced).trim() + '…';
}

function sanitizeGeneratedTitle(raw: string, fallbackSource: string): string {
  const cleaned = raw
    .replace(/^["'`]+|["'`]+$/g, '')
    .replace(/\r?\n.*/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return createFallbackTitle(fallbackSource);
  return cleaned.length > 64 ? `${cleaned.slice(0, 61).trim()}…` : cleaned;
}

export function createTitleRouter(config: AppConfig, registry: ProviderRegistry): Router {
  const router = Router();

  router.post('/', async (req, res) => {
    const requestId = req.requestId ?? 'unknown';
    const parsed = titleRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'BAD_REQUEST',
          message: parsed.error.issues[0]?.message || 'Invalid title request.',
          requestId,
        },
      });
      return;
    }

    const { userText, assistantText, preferredModelId } = parsed.data;
    const fallbackTitle = createFallbackTitle(userText);

    if (config.mockMode) {
      res.json({ title: fallbackTitle, fallback: false });
      return;
    }

    const target = registry.findPreferredTitleModel(config.titleModelId || preferredModelId);
    if (!target) {
      res.json({ title: fallbackTitle, fallback: true });
      return;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);

    try {
      const promptLines = [
        'Generate a concise 3 to 6 word title for this conversation. Return ONLY the title text, with no quotes or trailing punctuation.',
        '',
        `User: ${userText.slice(0, 600)}`,
      ];
      if (assistantText) {
        promptLines.push(`Assistant: ${assistantText.slice(0, 600)}`);
      }

      let generated = '';
      for await (const ev of target.adapter.stream({
        system: 'You create short, descriptive chat titles (3-6 words, plain text, no quotes).',
        messages: [{ role: 'user', content: [{ type: 'text', text: promptLines.join('\n') }] }],
        temperature: 0.3,
        maxTokens: 64,
        signal: controller.signal,
        disableThinking: true,
      })) {
        if (ev.type === 'delta') {
          generated += ev.text;
        } else if (ev.type === 'error') {
          res.json({ title: fallbackTitle, fallback: true });
          return;
        }
      }

      const finalTitle = sanitizeGeneratedTitle(generated, userText);
      res.json({ title: finalTitle, fallback: finalTitle === fallbackTitle && !generated.trim() });
    } catch (err) {
      log('warn', 'Title generation failed; using truncated fallback', {
        requestId,
        err: redactSecrets(err instanceof Error ? err.message : String(err)),
      });
      res.json({ title: fallbackTitle, fallback: true });
    } finally {
      clearTimeout(timeout);
    }
  });

  return router;
}
