import { log } from '../logger.js';
import { mapHttpError, mapThrownError } from './errors.js';
import type { ModelConfig, StreamEvent } from './types.js';

export function buildAuthHeaders(config: ModelConfig): Record<string, string> {
  const headers: Record<string, string> = {};
  if (!config.apiKey) return headers;

  switch (config.authType) {
    case 'bearer':
      headers['Authorization'] = `Bearer ${config.apiKey}`;
      break;
    case 'x-api-key':
      headers['x-api-key'] = config.apiKey;
      break;
    case 'header': {
      const name = config.authHeaderName?.trim() || 'Authorization';
      headers[name] = config.apiKey;
      break;
    }
  }
  return headers;
}

export interface LinkedSignal {
  signal: AbortSignal;
  isClientAborted: () => boolean;
  isTimeoutAborted: () => boolean;
  cleanup: () => void;
}

export function createLinkedAbortSignal(
  callerSignal: AbortSignal,
  timeoutMs: number,
): LinkedSignal {
  const controller = new AbortController();
  let clientAborted = callerSignal.aborted;
  let timeoutAborted = false;

  const onCallerAbort = () => {
    clientAborted = true;
    controller.abort(callerSignal.reason);
  };

  if (callerSignal.aborted) {
    controller.abort(callerSignal.reason);
  } else {
    callerSignal.addEventListener('abort', onCallerAbort, { once: true });
  }

  const timer = setTimeout(() => {
    timeoutAborted = true;
    controller.abort(new Error('Upstream request timed out'));
  }, timeoutMs);

  return {
    signal: controller.signal,
    isClientAborted: () => clientAborted || callerSignal.aborted,
    isTimeoutAborted: () => timeoutAborted && !clientAborted && !callerSignal.aborted,
    cleanup: () => {
      clearTimeout(timer);
      callerSignal.removeEventListener('abort', onCallerAbort);
    },
  };
}

export async function performUpstreamFetch(options: {
  url: string;
  headers: Record<string, string>;
  body: unknown;
  callerSignal: AbortSignal;
  timeoutMs: number;
  secrets?: string[];
  modelId: string;
}): Promise<{ ok: true; response: Response; linked: LinkedSignal } | { ok: false; events: StreamEvent[] }> {
  const linked = createLinkedAbortSignal(options.callerSignal, options.timeoutMs);

  try {
    const response = await fetch(options.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...options.headers,
      },
      body: JSON.stringify(options.body),
      signal: linked.signal,
    });

    if (!response.ok) {
      let bodyText = '';
      try {
        bodyText = await response.text();
      } catch {
        bodyText = '';
      }
      linked.cleanup();
      const mapped = mapHttpError(response.status, bodyText, response.headers, options.secrets);
      log('warn', `Upstream HTTP ${response.status} from ${options.modelId}`, {
        code: mapped.code,
        detail: mapped.message,
      });
      return {
        ok: false,
        events: [
          {
            type: 'error',
            code: mapped.code,
            message: mapped.message,
            retryable: mapped.retryable,
            ...(mapped.retryAfterMs !== undefined ? { retryAfterMs: mapped.retryAfterMs } : {}),
          },
          { type: 'done', finishReason: 'error' },
        ],
      };
    }

    return { ok: true, response, linked };
  } catch (err) {
    linked.cleanup();
    const mapped = mapThrownError(err, {
      isClientAborted: linked.isClientAborted(),
      isTimeoutAborted: linked.isTimeoutAborted(),
      secrets: options.secrets,
    });
    if (mapped === 'aborted') {
      return {
        ok: false,
        events: [{ type: 'done', finishReason: 'aborted' }],
      };
    }
    log('warn', `Upstream fetch failed for ${options.modelId}`, {
      code: mapped.code,
      detail: mapped.message,
    });
    return {
      ok: false,
      events: [
        {
          type: 'error',
          code: mapped.code,
          message: mapped.message,
          retryable: mapped.retryable,
        },
        { type: 'done', finishReason: 'error' },
      ],
    };
  }
}
