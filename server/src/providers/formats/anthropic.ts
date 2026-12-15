import { log, redactSecrets } from '../../logger.js';
import { mapHttpError, mapThrownError } from '../errors.js';
import { buildAuthHeaders, performUpstreamFetch } from '../httpClient.js';
import { parseSseStream, safeJsonParse } from '../sseParser.js';
import type { ChatMessage, ErrorCode, ModelConfig, StreamEvent } from '../types.js';

function resolveAnthropicUrl(baseUrl: string): string {
  const clean = baseUrl.replace(/\/+$/, '');
  if (clean.endsWith('/messages')) {
    return clean;
  }
  if (clean.endsWith('/v1')) {
    return `${clean}/messages`;
  }
  return `${clean}/v1/messages`;
}

function toAnthropicMessages(messages: ChatMessage[]): unknown[] {
  return messages
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .map((m) => ({
      role: m.role,
      content: m.content.map((part) => {
        if (part.type === 'text') {
          return { type: 'text', text: part.text };
        }
        return {
          type: 'image',
          source: {
            type: 'base64',
            media_type: part.mimeType,
            data: part.dataBase64,
          },
        };
      }),
    }));
}

function mapAnthropicErrorEvent(
  errorObj: Record<string, unknown>,
  secrets: string[],
): { code: ErrorCode; message: string; retryable: boolean } {
  const errType = typeof errorObj.type === 'string' ? errorObj.type : '';
  const rawMsg = typeof errorObj.message === 'string' ? errorObj.message : 'Anthropic stream error';
  const safeMsg = redactSecrets(rawMsg, secrets);

  if (errType === 'authentication_error' || errType === 'permission_error') {
    return {
      code: 'AUTH',
      message: 'Authentication failed with Anthropic. Check MODEL_B_API_KEY.',
      retryable: false,
    };
  }
  if (errType === 'rate_limit_error') {
    return { code: 'RATE_LIMIT', message: safeMsg, retryable: true };
  }
  if (errType === 'overloaded_error' || errType === 'api_error') {
    return { code: 'UPSTREAM_5XX', message: safeMsg, retryable: true };
  }
  if (errType === 'invalid_request_error') {
    const mapped = mapHttpError(400, JSON.stringify({ error: { message: safeMsg } }), undefined, secrets);
    return { code: mapped.code, message: mapped.message, retryable: false };
  }
  return { code: 'UNKNOWN', message: safeMsg, retryable: false };
}

export async function* streamAnthropicFormat(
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
  const url = resolveAnthropicUrl(effectiveConfig.baseUrl);
  const secrets = effectiveConfig.apiKey ? [effectiveConfig.apiKey] : [];
  const headers: Record<string, string> = {
    'anthropic-version': '2023-06-01',
    ...buildAuthHeaders(effectiveConfig),
  };

  const payload: Record<string, unknown> = {
    model: effectiveConfig.modelId,
    max_tokens: req.maxTokens ?? 4096,
    messages: toAnthropicMessages(req.messages),
    stream: effectiveConfig.streaming === 'sse',
  };
  if (req.system && req.system.trim().length > 0) {
    payload.system = req.system;
  }
  if (req.temperature !== undefined) {
    payload.temperature = req.temperature;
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

  try {
    if (config.streaming === 'none') {
      const rawText = await response.text();
      const parsed = safeJsonParse<Record<string, unknown>>(rawText);
      if (!parsed.ok) {
        yield {
          type: 'error',
          code: 'UNKNOWN',
          message: 'Anthropic returned malformed JSON.',
          retryable: true,
        };
        yield { type: 'done', finishReason: 'error' };
        return;
      }
      const data = parsed.value;
      if (data.type === 'error' && data.error && typeof data.error === 'object') {
        const mapped = mapAnthropicErrorEvent(data.error as Record<string, unknown>, secrets);
        yield { type: 'error', ...mapped };
        yield { type: 'done', finishReason: 'error' };
        return;
      }

      const modelName = typeof data.model === 'string' ? data.model : config.modelId;
      yield { type: 'start', model: modelName };

      const contentBlocks = Array.isArray(data.content) ? data.content : [];
      const thinkingText = contentBlocks
        .filter((b): b is Record<string, unknown> => Boolean(b && typeof b === 'object'))
        .filter((b) => b.type === 'thinking' && typeof b.thinking === 'string')
        .map((b) => b.thinking as string)
        .join('');
      const text = contentBlocks
        .filter((b): b is Record<string, unknown> => Boolean(b && typeof b === 'object'))
        .filter((b) => b.type === 'text' && typeof b.text === 'string')
        .map((b) => b.text as string)
        .join('');

      const stopReason = typeof data.stop_reason === 'string' ? data.stop_reason : 'end_turn';
      if (stopReason === 'refusal') {
        yield {
          type: 'error',
          code: 'CONTENT_FILTERED',
          message: 'Response was declined by the provider safety filter.',
          retryable: false,
        };
        yield { type: 'done', finishReason: 'error' };
        return;
      }

      if (thinkingText.length > 0) {
        yield { type: 'reasoning', text: thinkingText };
      }
      if (text.length > 0) {
        yield { type: 'delta', text };
      }

      const usage = data.usage as Record<string, unknown> | undefined;
      if (usage) {
        yield {
          type: 'usage',
          inputTokens: typeof usage.input_tokens === 'number' ? usage.input_tokens : undefined,
          outputTokens: typeof usage.output_tokens === 'number' ? usage.output_tokens : undefined,
        };
      }

      yield {
        type: 'done',
        finishReason: stopReason === 'max_tokens' ? 'length' : 'stop',
      };
      return;
    }

    if (!response.body) {
      yield {
        type: 'error',
        code: 'NETWORK',
        message: 'Anthropic response did not include a readable stream body.',
        retryable: true,
      };
      yield { type: 'done', finishReason: 'error' };
      return;
    }

    let started = false;
    let emittedDelta = false;
    let sawStop = false;
    let sawMalformed = false;
    let sawValidFrame = false;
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
        log('warn', `Malformed Anthropic SSE chunk from ${config.id}`, {
          snippet: redactSecrets(dataStr.slice(0, 120), secrets),
        });
        continue;
      }

      sawValidFrame = true;
      const chunk = parsed.value;
      const evType = typeof chunk.type === 'string' ? chunk.type : frame.event;

      if (evType === 'ping') continue;

      if (evType === 'error' && chunk.error && typeof chunk.error === 'object') {
        const mapped = mapAnthropicErrorEvent(chunk.error as Record<string, unknown>, secrets);
        yield { type: 'error', ...mapped };
        yield { type: 'done', finishReason: 'error' };
        return;
      }

      if (evType === 'message_start') {
        const msg = (chunk.message ?? {}) as Record<string, unknown>;
        const modelName = typeof msg.model === 'string' ? msg.model : config.modelId;
        if (!started) {
          started = true;
          yield { type: 'start', model: modelName };
        }
        const usage = msg.usage as Record<string, unknown> | undefined;
        if (usage && typeof usage.input_tokens === 'number') {
          inputTokens = usage.input_tokens;
        }
        continue;
      }

      if (evType === 'content_block_delta') {
        if (!started) {
          started = true;
          yield { type: 'start', model: config.modelId };
        }
        const delta = (chunk.delta ?? {}) as Record<string, unknown>;
        if (
          delta.type === 'thinking_delta' &&
          typeof delta.thinking === 'string' &&
          delta.thinking.length > 0
        ) {
          yield { type: 'reasoning', text: delta.thinking };
        }
        if (delta.type === 'text_delta' && typeof delta.text === 'string' && delta.text.length > 0) {
          emittedDelta = true;
          yield { type: 'delta', text: delta.text };
        }
        continue;
      }

      if (evType === 'message_delta') {
        const delta = (chunk.delta ?? {}) as Record<string, unknown>;
        if (delta.stop_reason === 'refusal') {
          yield {
            type: 'error',
            code: 'CONTENT_FILTERED',
            message: 'Response was declined by the provider safety filter.',
            retryable: false,
          };
          yield { type: 'done', finishReason: 'error' };
          return;
        }
        if (delta.stop_reason === 'max_tokens') {
          finishReason = 'length';
        }
        const usage = chunk.usage as Record<string, unknown> | undefined;
        if (usage && typeof usage.output_tokens === 'number') {
          outputTokens = usage.output_tokens;
        }
        continue;
      }

      if (evType === 'message_stop') {
        sawStop = true;
        break;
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

    if (!sawStop) {
      if (emittedDelta) {
        yield {
          type: 'error',
          code: 'NETWORK',
          message: 'Upstream stream terminated unexpectedly before message_stop.',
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
