import type { ErrorCode } from '../providers/types.js';

export function isRetryableUpstreamBeforeToken(code: ErrorCode): boolean {
  return code === 'RATE_LIMIT' || code === 'UPSTREAM_5XX';
}

export async function waitForBackoff(
  attempt: number,
  signal: AbortSignal,
  retryAfterMs?: number,
): Promise<boolean> {
  if (signal.aborted) return false;
  const baseMs = 450 * Math.pow(2, attempt);
  const jitterMs = Math.floor(Math.random() * 150);
  const delayMs = retryAfterMs !== undefined ? Math.min(Math.max(retryAfterMs, 200), 5000) : baseMs + jitterMs;

  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve(true);
    }, delayMs);
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}
