import { log, redactSecrets } from '../../logger.js';
import { mapHttpError, mapThrownError } from '../errors.js';
import { performUpstreamFetch } from '../httpClient.js';
import { parseSseStream, safeJsonParse } from '../sseParser.js';
import type { ChatMessage, ModelConfig, StreamEvent } from '../types.js';

function resolveGeminiUrl(baseUrl: string, modelId: string, streaming: 'sse' | 'none'): string {
  const clean = baseUrl.replace(/\/+$/, '');
  const action = streaming === 'sse' ? 'streamGenerateContent?alt=sse' : 'generateContent';
  return `${clean}/models/${encodeURIComponent(modelId)}:${action}`;
}

function buildGeminiHeaders(config: ModelConfig): Record<string, string> {
  if (!config.apiKey) return {};
  if (config.authType === 'bearer') {
    return { Authorization: `Bearer ${config.apiKey}` };
  }
  if (config.authType === 'header' && config.authHeaderName) {
    return { [config.authHeaderName]: config.apiKey };
  }
  return { 'x-goog-api-key': config.apiKey };
}

function toGeminiContents(messages: ChatMessage[]): unknown[] {
  return messages
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: m.content.map((part) => {
        if (part.type === 'text') {
          return { text: part.text };
        }
        return {
          inlineData: {
            mimeType: part.mimeType,
            data: part.dataBase64,
          },
        };
      }),
    }));
}

const SAFETY_REASONS = new Set([
  'SAFETY',
  'RECITATION',
  'BLOCKLIST',
  'PROHIBITED_CONTENT',
  'SPII',
  'IMAGE_SAFETY',
]);

export async function* streamGeminiFormat(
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
  const url = resolveGeminiUrl(
    effectiveConfig.baseUrl,
    effectiveConfig.modelId,
    effectiveConfig.streaming,
  );
  const secrets = effectiveConfig.apiKey ? [effectiveConfig.apiKey] : [];
  const headers = buildGeminiHeaders(effectiveConfig);

  const generationConfig: Record<string, unknown> = {};
  if (req.temperature !== undefined) generationConfig.temperature = req.temperature;
  if (req.maxTokens !== undefined) generationConfig.maxOutputTokens = req.maxTokens;

  const payload: Record<string, unknown> = {
    contents: toGeminiContents(req.messages),
    ...(Object.keys(generationConfig).length > 0 ? { generationConfig } : {}),
  };
  if (req.system && req.system.trim().length > 0) {
    payload.systemInstruction = { parts: [{ text: req.system }] };
  }

  const fetchAttempt = await performUpstreamFetch({
    url,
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

  const extractCandidate = (
    chunk: Record<string, unknown>,
  ): {
    text: string;
    reasoning: string;
    finishReason?: string;
    blocked: boolean;
    inputTokens?: number;
    outputTokens?: number;
  } => {
    const promptFeedback = chunk.promptFeedback as Record<string, unknown> | undefined;
    if (promptFeedback && typeof promptFeedback.blockReason === 'string') {
      return { text: '', reasoning: '', blocked: true };
    }

    const candidates = Array.isArray(chunk.candidates) ? chunk.candidates : [];
    const first = (candidates[0] ?? {}) as Record<string, unknown>;
    const finish = typeof first.finishReason === 'string' ? first.finishReason : undefined;

    if (finish && SAFETY_REASONS.has(finish)) {
      return { text: '', reasoning: '', finishReason: finish, blocked: true };
    }

    const content = (first.content ?? {}) as Record<string, unknown>;
    const parts = (Array.isArray(content.parts) ? content.parts : []).filter(
      (p): p is Record<string, unknown> => Boolean(p && typeof p === 'object'),
    );
    const reasoning = parts
      .filter((p) => p.thought === true && typeof p.text === 'string')
      .map((p) => p.text as string)
      .join('');
    const text = parts
      .filter((p) => p.thought !== true && typeof p.text === 'string')
      .map((p) => p.text as string)
      .join('');

    const usage = chunk.usageMetadata as Record<string, unknown> | undefined;
    return {
      text,
      reasoning,
      finishReason: finish,
      blocked: false,
      inputTokens: typeof usage?.promptTokenCount === 'number' ? usage.promptTokenCount : undefined,
      outputTokens:
        typeof usage?.candidatesTokenCount === 'number' ? usage.candidatesTokenCount : undefined,
    };
  };

  try {
    if (config.streaming === 'none') {
      const rawText = await response.text();
      const parsed = safeJsonParse<Record<string, unknown>>(rawText);
      if (!parsed.ok) {
        yield {
          type: 'error',
          code: 'UNKNOWN',
          message: 'Gemini returned malformed JSON.',
          retryable: true,
        };
        yield { type: 'done', finishReason: 'error' };
        return;
      }

      const data = parsed.value;
      if (data.error) {
        const mapped = mapHttpError(500, JSON.stringify(data), undefined, secrets);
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
      const extracted = extractCandidate(data);
      if (extracted.blocked) {
        yield {
          type: 'error',
          code: 'CONTENT_FILTERED',
          message: 'Response was blocked by the provider safety filter.',
          retryable: false,
        };
        yield { type: 'done', finishReason: 'error' };
        return;
      }

      if (extracted.reasoning.length > 0) {
        yield { type: 'reasoning', text: extracted.reasoning };
      }
      if (extracted.text.length > 0) {
        yield { type: 'delta', text: extracted.text };
      }

      if (extracted.inputTokens !== undefined || extracted.outputTokens !== undefined) {
        yield {
          type: 'usage',
          inputTokens: extracted.inputTokens,
          outputTokens: extracted.outputTokens,
        };
      }

      yield {
        type: 'done',
        finishReason: extracted.finishReason === 'MAX_TOKENS' ? 'length' : 'stop',
      };
      return;
    }

    if (!response.body) {
      yield {
        type: 'error',
        code: 'NETWORK',
        message: 'Gemini response did not include a readable stream body.',
        retryable: true,
      };
      yield { type: 'done', finishReason: 'error' };
      return;
    }

    let started = false;
    let sawValidFrame = false;
    let sawMalformed = false;
    let finishReason: 'stop' | 'length' = 'stop';
    let inputTokens: number | undefined;
    let outputTokens: number | undefined;

    for await (const frame of parseSseStream(response.body, linked.signal)) {
      if (linked.isClientAborted()) {
        yield { type: 'done', finishReason: 'aborted' };
        return;
      }

      const dataStr = frame.data.trim();
      if (!dataStr) continue;

      const parsed = safeJsonParse<Record<string, unknown>>(dataStr);
      if (!parsed.ok) {
        sawMalformed = true;
        log('warn', `Malformed Gemini SSE chunk from ${config.id}`, {
          snippet: redactSecrets(dataStr.slice(0, 120), secrets),
        });
        continue;
      }

      sawValidFrame = true;
      const chunk = parsed.value;
      if (chunk.error) {
        const mapped = mapHttpError(500, JSON.stringify(chunk), undefined, secrets);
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

      const extracted = extractCandidate(chunk);
      if (extracted.blocked) {
        yield {
          type: 'error',
          code: 'CONTENT_FILTERED',
          message: 'Response was blocked by the provider safety filter.',
          retryable: false,
        };
        yield { type: 'done', finishReason: 'error' };
        return;
      }

      if (extracted.reasoning.length > 0) {
        yield { type: 'reasoning', text: extracted.reasoning };
      }
      if (extracted.text.length > 0) {
        yield { type: 'delta', text: extracted.text };
      }
      if (extracted.finishReason === 'MAX_TOKENS') {
        finishReason = 'length';
      }
      if (extracted.inputTokens !== undefined) inputTokens = extracted.inputTokens;
      if (extracted.outputTokens !== undefined) outputTokens = extracted.outputTokens;
    }

    if (linked.isClientAborted()) {
      yield { type: 'done', finishReason: 'aborted' };
      return;
    }

    if (linked.isTimeoutAborted()) {
      yield {
        type: 'error',
        code: 'TIMEOUT',
        message: 'Upstream stream timed out before completion.',
        retryable: true,
      };
      yield { type: 'done', finishReason: 'error' };
      return;
    }

    if (sawMalformed && !sawValidFrame) {
      yield {
        type: 'error',
        code: 'UNKNOWN',
        message: 'Provider returned invalid stream data.',
        retryable: true,
      };
      yield { type: 'done', finishReason: 'error' };
      return;
    }

    if (!started) {
      yield { type: 'start', model: config.modelId };
    }
    if (inputTokens !== undefined || outputTokens !== undefined) {
      yield { type: 'usage', inputTokens, outputTokens };
    }
    yield { type: 'done', finishReason };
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
