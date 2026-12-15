import { mapHttpError, mapThrownError } from './errors.js';
import { buildAuthHeaders, performUpstreamFetch } from './httpClient.js';
import { parseSseStream, safeJsonParse } from './sseParser.js';
import type { ChatMessage, ModelConfig, StreamEvent } from './types.js';

/**
 * Custom Provider Adapter
 * -----------------------
 * Edit this file if either Model A or Model B uses `MODEL_*_FORMAT=custom`.
 *
 * Default behavior sends a clean JSON request to `config.baseUrl`:
 *   POST <baseUrl>
 *   Body: { model, system, messages, temperature, max_tokens, stream }
 *
 * And parses either:
 *   - Non-streaming JSON: { text | content | output_text | choices[0].message.content }
 *   - SSE frames: { delta | text | content | choices[0].delta.content } or [DONE]
 *
 * Customize request payload mapping and response extraction below to match any
 * proprietary or self-hosted API schema.
 */
export async function* streamCustomFormat(
  config: ModelConfig,
  req: {
    messages: ChatMessage[];
    system?: string;
    temperature?: number;
    maxTokens?: number;
    signal: AbortSignal;
    apiKeyOverride?: string;
  },
  timeoutMs: number,
): AsyncGenerator<StreamEvent, void, undefined> {
  const effectiveConfig: ModelConfig = req.apiKeyOverride
    ? { ...config, apiKey: req.apiKeyOverride }
    : config;
  const secrets = effectiveConfig.apiKey ? [effectiveConfig.apiKey] : [];
  const headers = buildAuthHeaders(effectiveConfig);

  const isCosmosEndpoint = effectiveConfig.baseUrl.includes('/cosmos/');
  const mappedMessages = req.messages.map((m, idx) => {
    const rawContent =
      m.content.length === 1 && m.content[0]?.type === 'text'
        ? m.content[0].text
        : m.content.map((p) =>
            p.type === 'text'
              ? { type: 'text', text: p.text }
              : { type: 'image', mimeType: p.mimeType, dataBase64: p.dataBase64 },
          );
    if (isCosmosEndpoint && idx === 0 && req.system) {
      if (typeof rawContent === 'string') {
        return {
          role: m.role === 'system' ? 'user' : m.role,
          content: `${req.system}\n\n${rawContent}`,
        };
      }
      if (Array.isArray(rawContent)) {
        return {
          role: m.role === 'system' ? 'user' : m.role,
          content: [{ type: 'text', text: req.system }, ...rawContent],
        };
      }
    }
    return {
      role: m.role,
      content: rawContent,
    };
  });

  const payload = isCosmosEndpoint
    ? {
        ...(effectiveConfig.extraBody ?? {}),
        messages: mappedMessages,
        ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
        ...(req.maxTokens !== undefined ? { max_tokens: req.maxTokens } : {}),
      }
    : {
        ...(effectiveConfig.extraBody ?? {}),
        model: effectiveConfig.modelId,
        ...(req.system ? { system: req.system } : {}),
        ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
        ...(req.maxTokens !== undefined ? { max_tokens: req.maxTokens } : {}),
        ...(effectiveConfig.streaming === 'sse' ? { stream: true } : {}),
        messages: mappedMessages,
      };

  const fetchAttempt = await performUpstreamFetch({
    url: effectiveConfig.baseUrl,
    headers,
    body: payload,
    callerSignal: req.signal,
    timeoutMs,
    secrets,
    modelId: effectiveConfig.id,
  });

  if (!fetchAttempt.ok) {
    for (const ev of fetchAttempt.events) yield ev;
    return;
  }

  const { response, linked } = fetchAttempt;

  const extractCustomText = (obj: Record<string, unknown>): string => {
    if (typeof obj.delta === 'string') return obj.delta;
    if (typeof obj.text === 'string') return obj.text;
    if (typeof obj.content === 'string') return obj.content;
    if (typeof obj.output_text === 'string') return obj.output_text;
    if (typeof obj.output === 'string') return obj.output;
    if (typeof obj.response === 'string') return obj.response;
    const choices = Array.isArray(obj.choices) ? obj.choices : [];
    const first = (choices[0] ?? {}) as Record<string, unknown>;
    const delta = (first.delta ?? {}) as Record<string, unknown>;
    if (typeof delta.content === 'string') return delta.content;
    const msg = (first.message ?? {}) as Record<string, unknown>;
    if (typeof msg.content === 'string') return msg.content;
    const messagesArr = Array.isArray(obj.messages) ? obj.messages : [];
    const lastMsg = (messagesArr[messagesArr.length - 1] ?? {}) as Record<string, unknown>;
    if (typeof lastMsg.content === 'string') return lastMsg.content;
    return '';
  };

  try {
    if (config.streaming === 'none') {
      const rawText = await response.text();
      const parsed = safeJsonParse<Record<string, unknown>>(rawText);
      if (!parsed.ok) {
        yield {
          type: 'error',
          code: 'UNKNOWN',
          message: 'Custom provider returned invalid JSON.',
          retryable: true,
        };
        yield { type: 'done', finishReason: 'error' };
        return;
      }

      if (parsed.value.error) {
        const mapped = mapHttpError(500, JSON.stringify(parsed.value), undefined, secrets);
        yield {
          type: 'error',
          code: mapped.code,
          message: mapped.message,
          retryable: mapped.retryable,
        };
        yield { type: 'done', finishReason: 'error' };
        return;
      }

      yield { type: 'start', model: config.modelId };
      const text = extractCustomText(parsed.value);
      if (text) {
        yield { type: 'delta', text };
      }
      yield { type: 'done', finishReason: 'stop' };
      return;
    }

    if (!response.body) {
      yield {
        type: 'error',
        code: 'NETWORK',
        message: 'Custom provider response did not include a readable stream.',
        retryable: true,
      };
      yield { type: 'done', finishReason: 'error' };
      return;
    }

    let started = false;
    for await (const frame of parseSseStream(response.body, linked.signal)) {
      if (linked.isClientAborted()) {
        yield { type: 'done', finishReason: 'aborted' };
        return;
      }
      const dataStr = frame.data.trim();
      if (!dataStr) continue;
      if (dataStr === '[DONE]') break;

      const parsed = safeJsonParse<Record<string, unknown>>(dataStr);
      if (!parsed.ok) continue;

      if (parsed.value.error) {
        const mapped = mapHttpError(500, JSON.stringify(parsed.value), undefined, secrets);
        yield {
          type: 'error',
          code: mapped.code,
          message: mapped.message,
          retryable: mapped.retryable,
        };
        yield { type: 'done', finishReason: 'error' };
        return;
      }

      if (!started) {
        started = true;
        yield { type: 'start', model: config.modelId };
      }

      const text = extractCustomText(parsed.value);
      if (text) {
        yield { type: 'delta', text };
      }
    }

    if (linked.isClientAborted()) {
      yield { type: 'done', finishReason: 'aborted' };
      return;
    }

    if (!started) {
      yield { type: 'start', model: config.modelId };
    }
    yield { type: 'done', finishReason: 'stop' };
  } catch (err) {
    const mapped = mapThrownError(err, {
      isClientAborted: linked.isClientAborted(),
      isTimeoutAborted: linked.isTimeoutAborted(),
      secrets,
    });
    if (mapped === 'aborted') {
      yield { type: 'done', finishReason: 'aborted' };
    } else {
      yield {
        type: 'error',
        code: mapped.code,
        message: mapped.message,
        retryable: mapped.retryable,
      };
      yield { type: 'done', finishReason: 'error' };
    }
  } finally {
    linked.cleanup();
  }
}
