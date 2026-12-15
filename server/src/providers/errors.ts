import { redactSecrets } from '../logger.js';
import type { ErrorCode } from './types.js';

export interface NormalizedProviderError {
  code: ErrorCode;
  message: string;
  retryable: boolean;
  statusCode?: number;
  retryAfterMs?: number;
}

function truncateText(text: string, maxLen = 280): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 1)}…`;
}

function extractVendorMessage(bodyText: string): string {
  const trimmed = bodyText.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      const nestedErr = parsed.error as Record<string, unknown> | undefined;
      if (nestedErr && typeof nestedErr.message === 'string') {
        return nestedErr.message;
      }
      if (typeof parsed.message === 'string') {
        return parsed.message;
      }
      if (typeof parsed.detail === 'string') {
        return parsed.detail;
      }
    } catch {
      // Fall back to sanitized raw body snippet below.
    }
  }
  if (/^\s*<!doctype\s+html/i.test(trimmed) || /^\s*<html/i.test(trimmed)) {
    return 'Upstream returned an HTML error page.';
  }
  return truncateText(trimmed);
}

export function parseRetryAfterMs(headerValue: string | null): number | undefined {
  if (!headerValue) return undefined;
  const seconds = Number(headerValue.trim());
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(seconds * 1000, 15000);
  }
  const targetMs = Date.parse(headerValue);
  if (Number.isFinite(targetMs)) {
    const diff = targetMs - Date.now();
    if (diff > 0) return Math.min(diff, 15000);
  }
  return undefined;
}

export function mapHttpError(
  status: number,
  bodyText: string,
  headers?: Headers,
  secrets: string[] = [],
): NormalizedProviderError {
  const rawMessage = extractVendorMessage(bodyText);
  const safeDetail = redactSecrets(rawMessage, secrets);
  const lower = `${bodyText} ${safeDetail}`.toLowerCase();

  if (status === 401 || status === 403) {
    return {
      code: 'AUTH',
      message: 'Authentication failed with the model provider. Check your server .env API key and permissions.',
      retryable: false,
      statusCode: status,
    };
  }

  if (status === 429) {
    return {
      code: 'RATE_LIMIT',
      message: safeDetail
        ? `Rate limited by provider: ${truncateText(safeDetail)}`
        : 'Rate limited by provider. Please wait a moment and try again.',
      retryable: true,
      statusCode: status,
      retryAfterMs: parseRetryAfterMs(headers?.get('retry-after') ?? null),
    };
  }

  if (status === 408 || status === 504) {
    return {
      code: 'TIMEOUT',
      message: 'The model provider timed out before completing the request.',
      retryable: true,
      statusCode: status,
    };
  }

  if (status >= 500) {
    return {
      code: 'UPSTREAM_5XX',
      message: safeDetail
        ? `Provider server error (${status}): ${truncateText(safeDetail)}`
        : `Provider encountered a temporary server error (${status}).`,
      retryable: true,
      statusCode: status,
    };
  }

  if (
    lower.includes('context_length_exceeded') ||
    lower.includes('maximum context length') ||
    lower.includes('too many tokens') ||
    lower.includes('prompt is too long') ||
    lower.includes('input is too long') ||
    lower.includes('exceeds the maximum number of tokens') ||
    lower.includes('token limit')
  ) {
    return {
      code: 'CONTEXT_TOO_LONG',
      message: safeDetail || 'The conversation exceeds the model context window.',
      retryable: false,
      statusCode: status,
    };
  }

  if (
    lower.includes('content_filter') ||
    lower.includes('content_policy') ||
    lower.includes('safety') ||
    lower.includes('moderation') ||
    lower.includes('refusal')
  ) {
    return {
      code: 'CONTENT_FILTERED',
      message: safeDetail || 'The request or response was blocked by the provider safety filter.',
      retryable: false,
      statusCode: status,
    };
  }

  if (status >= 400 && status < 500) {
    return {
      code: 'BAD_REQUEST',
      message: safeDetail ? `Provider rejected the request: ${truncateText(safeDetail)}` : `Invalid request (${status}).`,
      retryable: false,
      statusCode: status,
    };
  }

  return {
    code: 'UNKNOWN',
    message: safeDetail || `Unexpected upstream error (${status}).`,
    retryable: false,
    statusCode: status,
  };
}

export function mapThrownError(
  err: unknown,
  options: { isClientAborted: boolean; isTimeoutAborted: boolean; secrets?: string[] },
): NormalizedProviderError | 'aborted' {
  if (options.isClientAborted) {
    return 'aborted';
  }
  if (options.isTimeoutAborted) {
    return {
      code: 'TIMEOUT',
      message: 'Upstream request timed out while waiting for the model.',
      retryable: true,
    };
  }
  if (err instanceof DOMException && err.name === 'AbortError') {
    return {
      code: 'TIMEOUT',
      message: 'Upstream request was aborted due to timeout.',
      retryable: true,
    };
  }
  const msg = err instanceof Error ? redactSecrets(err.message, options.secrets) : 'Unknown network error';
  const lower = msg.toLowerCase();
  if (
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('etimedout') ||
    lower.includes('headers timeout')
  ) {
    return {
      code: 'TIMEOUT',
      message: `Connection timed out: ${truncateText(msg)}`,
      retryable: true,
    };
  }
  return {
    code: 'NETWORK',
    message: `Network connection error: ${truncateText(msg)}`,
    retryable: true,
  };
}
