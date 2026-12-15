import { log, redactSecrets } from '../../logger.js';
import { mapHttpError, mapThrownError } from '../errors.js';
import { buildAuthHeaders, performUpstreamFetch } from '../httpClient.js';
import { parseSseStream, safeJsonParse } from '../sseParser.js';
import type { ChatMessage, ModelConfig, StreamEvent, ThinkingDepth } from '../types.js';

function resolveOpenAiUrl(baseUrl: string): string {
  const clean = baseUrl.replace(/\/+$/, '');
  if (clean.endsWith('/chat/completions')) {
    return clean;
  }
  return `${clean}/chat/completions`;
}

function toOpenAiMessages(messages: ChatMessage[], system?: string): unknown[] {
  const out: unknown[] = [];
  if (system && system.trim().length > 0) {
    out.push({ role: 'system', content: system });
  }
  for (const msg of messages) {
    if (msg.content.length === 1 && msg.content[0]?.type === 'text') {
      out.push({ role: msg.role, content: msg.content[0].text });
      continue;
    }
    const parts = msg.content.map((part) => {
      if (part.type === 'text') {
        return { type: 'text', text: part.text };
      }
      return {
        type: 'image_url',
        image_url: {
          url: `data:${part.mimeType};base64,${part.dataBase64}`,
        },
      };
    });
    out.push({ role: msg.role, content: parts });
  }
  return out;
}

function extractTextContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((item) => {
        if (item && typeof item === 'object' && 'text' in item && typeof item.text === 'string') {
          return item.text;
        }
        return '';
      })
      .join('');
  }
  return '';
}

export async function* streamOpenAiFormat(
  config: ModelConfig,
  req: {
    messages: ChatMessage[];
    system?: string;
    temperature?: number;
    maxTokens?: number;
    signal: AbortSignal;
    apiKeyOverride?: string;
    disableThinking?: boolean;
    depth?: ThinkingDepth;
  },
  timeoutMs: number,
): AsyncGenerator<StreamEvent, void, undefined> {
  const effectiveConfig: ModelConfig = req.apiKeyOverride
    ? { ...config, apiKey: req.apiKeyOverride }
    : config;
  const url = resolveOpenAiUrl(effectiveConfig.baseUrl);
  const headers = buildAuthHeaders(effectiveConfig);
  const secrets = effectiveConfig.apiKey ? [effectiveConfig.apiKey] : [];
  const messages = toOpenAiMessages(req.messages, req.system);

  const buildPayload = (includeStreamUsage: boolean): Record<string, unknown> => {
    const extra: Record<string, unknown> = { ...(effectiveConfig.extraBody ?? {}) };
    const existingKwargs =
      'chat_template_kwargs' in extra &&
      extra.chat_template_kwargs &&
      typeof extra.chat_template_kwargs === 'object' &&
      !Array.isArray(extra.chat_template_kwargs)
        ? (extra.chat_template_kwargs as Record<string, unknown>)
        : {};
    const supportsNimThinking = Boolean(
      'chat_template_kwargs' in extra ||
        'reasoning_budget' in extra ||
        effectiveConfig.baseUrl.includes('integrate.api.nvidia.com'),
    );

    const effectiveDepth: ThinkingDepth | undefined = req.disableThinking
      ? 'fast'
      : req.depth;

    if (effectiveDepth === 'fast') {
      delete extra.reasoning_budget;
      delete extra.low_effort;
      if (supportsNimThinking) {
        extra.chat_template_kwargs = {
          ...existingKwargs,
          enable_thinking: false,
        };
      }
    } else if (effectiveDepth === 'balanced' && supportsNimThinking) {
      const targetMax = req.maxTokens ?? 4096;
      if (targetMax <= 512) {
        delete extra.reasoning_budget;
        delete extra.low_effort;
        extra.chat_template_kwargs = {
          ...existingKwargs,
          enable_thinking: false,
        };
      } else {
        extra.chat_template_kwargs = {
          ...existingKwargs,
          enable_thinking: true,
        };
        extra.low_effort = true;
        extra.reasoning_budget = Math.min(1024, Math.max(256, Math.floor(targetMax * 0.3)));
      }
    } else if (effectiveDepth === 'deep' && supportsNimThinking) {
      const targetMax = req.maxTokens ?? 16384;
      delete extra.low_effort;
      extra.chat_template_kwargs = {
        ...existingKwargs,
        enable_thinking: true,
      };
      extra.reasoning_budget = Math.min(16384, Math.max(1024, Math.floor(targetMax * 0.65)));
    }

    const payload: Record<string, unknown> = {
      ...extra,
      model: effectiveConfig.modelId,
      messages,
      stream: effectiveConfig.streaming === 'sse',
    };
    if (effectiveConfig.streaming === 'sse' && includeStreamUsage) {
      payload.stream_options = { include_usage: true };
    }
    if (req.temperature !== undefined) {
      payload.temperature = req.temperature;
    }
    if (req.maxTokens !== undefined) {
      payload.max_tokens = req.maxTokens;
    }
    return payload;
  };

  let fetchAttempt = await performUpstreamFetch({
    url,
    headers,
    body: buildPayload(true),
    callerSignal: req.signal,
    timeoutMs,
    secrets,
    modelId: config.id,
  });

  // Fallback for OpenAI-compatible proxies that reject stream_options
  if (!fetchAttempt.ok && config.streaming === 'sse') {
    const firstErr = fetchAttempt.events.find((e) => e.type === 'error');
    if (
      firstErr &&
      firstErr.type === 'error' &&
      firstErr.code === 'BAD_REQUEST' &&
      firstErr.message.toLowerCase().includes('stream_options')
    ) {
      fetchAttempt = await performUpstreamFetch({
        url,
        headers,
        body: buildPayload(false),
        callerSignal: req.signal,
        timeoutMs,
        secrets,
        modelId: config.id,
      });
    }
  }

  if (!fetchAttempt.ok) {
    for (const ev of fetchAttempt.events) yield ev;
    return;
  }

  const { response, linked } = fetchAttempt;

  try {
    if (config.streaming === 'none') {
      const rawText = await response.text();
      const parsed = safeJsonParse<Record<string, unknown>>(rawText);
      if (!parsed.ok) {
        yield {
          type: 'error',
          code: 'UNKNOWN',
          message: 'Upstream returned malformed JSON response.',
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

      const modelName = typeof data.model === 'string' ? data.model : config.modelId;
      yield { type: 'start', model: modelName };

      const choices = Array.isArray(data.choices) ? data.choices : [];
      const first = (choices[0] ?? {}) as Record<string, unknown>;
      const messageObj = (first.message ?? {}) as Record<string, unknown>;
      const reasoning = extractTextContent(messageObj.reasoning_content);
      const text = extractTextContent(messageObj.content);
      const finishReasonRaw = typeof first.finish_reason === 'string' ? first.finish_reason : 'stop';

      if (finishReasonRaw === 'content_filter') {
        yield {
          type: 'error',
          code: 'CONTENT_FILTERED',
          message: 'Response was blocked by the provider safety filter.',
          retryable: false,
        };
        yield { type: 'done', finishReason: 'error' };
        return;
      }

      if (reasoning.length > 0) {
        yield { type: 'reasoning', text: reasoning };
      }
      if (text.length > 0) {
        yield { type: 'delta', text };
      }

      const usage = data.usage as Record<string, unknown> | undefined;
      if (usage) {
        yield {
          type: 'usage',
          inputTokens: typeof usage.prompt_tokens === 'number' ? usage.prompt_tokens : undefined,
          outputTokens:
            typeof usage.completion_tokens === 'number' ? usage.completion_tokens : undefined,
        };
      }

      yield {
        type: 'done',
        finishReason: finishReasonRaw === 'length' ? 'length' : 'stop',
      };
      return;
    }

    if (!response.body) {
      yield {
        type: 'error',
        code: 'NETWORK',
        message: 'Upstream response did not include a readable stream body.',
        retryable: true,
      };
      yield { type: 'done', finishReason: 'error' };
      return;
    }

    let started = false;
    let emittedDelta = false;
    let sawDoneMarker = false;
    let sawMalformedLine = false;
    let sawValidFrame = false;
    let finishReason: 'stop' | 'length' = 'stop';
    let sawFinishReason = false;
    let inputTokens: number | undefined;
    let outputTokens: number | undefined;

    for await (const frame of parseSseStream(response.body, linked.signal)) {
      if (linked.isClientAborted()) {
        yield { type: 'done', finishReason: 'aborted' };
        return;
      }

      const dataStr = frame.data.trim();
      if (!dataStr) continue;

      if (dataStr === '[DONE]') {
        sawDoneMarker = true;
        sawValidFrame = true;
        break;
      }

      const parsed = safeJsonParse<Record<string, unknown>>(dataStr);
      if (!parsed.ok) {
        sawMalformedLine = true;
        log('warn', `Malformed SSE JSON chunk from ${config.id}`, {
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
        const modelName = typeof chunk.model === 'string' ? chunk.model : config.modelId;
        yield { type: 'start', model: modelName };
      }

      const usage = chunk.usage as Record<string, unknown> | undefined;
      if (usage) {
        if (typeof usage.prompt_tokens === 'number') inputTokens = usage.prompt_tokens;
        if (typeof usage.completion_tokens === 'number') outputTokens = usage.completion_tokens;
      }

      const choices = Array.isArray(chunk.choices) ? chunk.choices : [];
      const first = (choices[0] ?? null) as Record<string, unknown> | null;
      if (first) {
        const delta = (first.delta ?? {}) as Record<string, unknown>;
        const reasoningText = extractTextContent(delta.reasoning_content);
        if (reasoningText.length > 0) {
          yield { type: 'reasoning', text: reasoningText };
        }
        const deltaText = extractTextContent(delta.content);
        if (deltaText.length > 0) {
          emittedDelta = true;
          yield { type: 'delta', text: deltaText };
        }

        const chunkFinish = first.finish_reason;
        if (typeof chunkFinish === 'string' && chunkFinish.length > 0) {
          sawFinishReason = true;
          if (chunkFinish === 'content_filter') {
            yield {
              type: 'error',
              code: 'CONTENT_FILTERED',
              message: 'Response was blocked by the provider safety filter.',
              retryable: false,
            };
            yield { type: 'done', finishReason: 'error' };
            return;
          }
          if (chunkFinish === 'length') {
            finishReason = 'length';
          }
        }
      }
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

    if (!sawDoneMarker && !sawFinishReason) {
      if (emittedDelta) {
        yield {
          type: 'error',
          code: 'NETWORK',
          message: 'Upstream stream ended unexpectedly before completion.',
          retryable: true,
        };
        yield { type: 'done', finishReason: 'error' };
        return;
      }
      if (sawMalformedLine && !sawValidFrame) {
        yield {
          type: 'error',
          code: 'UNKNOWN',
          message: 'Provider returned invalid or corrupted stream data.',
          retryable: true,
        };
        yield { type: 'done', finishReason: 'error' };
        return;
      }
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
