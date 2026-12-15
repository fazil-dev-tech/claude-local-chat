import { describe, expect, it } from 'vitest';
import { mapHttpError, mapThrownError, parseRetryAfterMs } from '../../server/src/providers/errors.js';

describe('provider error normalization and secret redaction', () => {
  it('parses Retry-After seconds and HTTP dates cleanly', () => {
    expect(parseRetryAfterMs(null)).toBeUndefined();
    expect(parseRetryAfterMs('3')).toBe(3000);
    expect(parseRetryAfterMs('999')).toBe(15000);
    const future = new Date(Date.now() + 4000).toUTCString();
    const parsedDate = parseRetryAfterMs(future);
    expect(parsedDate).toBeGreaterThan(0);
    expect(parsedDate).toBeLessThanOrEqual(15000);
  });

  it('maps HTTP 401/403, 429, 408/504, 5xx, context length, content filter, HTML, and 4xx errors', () => {
    const secret = 'nvapi-secret-abc123456';

    expect(mapHttpError(401, `bad ${secret}`, undefined, [secret])).toMatchObject({
      code: 'AUTH',
      retryable: false,
    });
    expect(mapHttpError(403, 'forbidden').code).toBe('AUTH');

    const h = new Headers({ 'retry-after': '4' });
    const rl = mapHttpError(429, JSON.stringify({ error: { message: 'Slow down' } }), h);
    expect(rl).toMatchObject({ code: 'RATE_LIMIT', retryable: true, retryAfterMs: 4000 });

    expect(mapHttpError(408, 'timeout')).toMatchObject({ code: 'TIMEOUT', retryable: true });
    expect(mapHttpError(504, 'gateway timeout')).toMatchObject({ code: 'TIMEOUT', retryable: true });
    expect(mapHttpError(502, '<!doctype html><html>Bad Gateway</html>')).toMatchObject({
      code: 'UPSTREAM_5XX',
      retryable: true,
    });

    expect(
      mapHttpError(400, JSON.stringify({ message: 'maximum context length exceeded' })),
    ).toMatchObject({ code: 'CONTEXT_TOO_LONG', retryable: false });

    expect(
      mapHttpError(400, JSON.stringify({ detail: 'Blocked by content_filter policy' })),
    ).toMatchObject({ code: 'CONTENT_FILTERED', retryable: false });

    const bad = mapHttpError(422, `Invalid param ${secret}`, undefined, [secret]);
    expect(bad.code).toBe('BAD_REQUEST');
    expect(bad.message).not.toContain(secret);
    expect(bad.message).toContain('[REDACTED]');

    expect(mapHttpError(302, 'redirect').code).toBe('UNKNOWN');
  });

  it('maps thrown AbortError, timeout, and network errors accurately', () => {
    expect(
      mapThrownError(new Error('anything'), { isClientAborted: true, isTimeoutAborted: false }),
    ).toBe('aborted');

    expect(
      mapThrownError(new Error('aborted'), { isClientAborted: false, isTimeoutAborted: true }),
    ).toMatchObject({ code: 'TIMEOUT', retryable: true });

    expect(
      mapThrownError(new DOMException('timeout', 'AbortError'), {
        isClientAborted: false,
        isTimeoutAborted: false,
      }),
    ).toMatchObject({ code: 'TIMEOUT', retryable: true });

    expect(
      mapThrownError(new Error('ECONNREFUSED 127.0.0.1'), {
        isClientAborted: false,
        isTimeoutAborted: false,
      }),
    ).toMatchObject({ code: 'NETWORK', retryable: true });
  });
});
