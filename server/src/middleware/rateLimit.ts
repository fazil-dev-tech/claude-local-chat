import type { NextFunction, Request, Response } from 'express';

interface Bucket {
  count: number;
  resetAt: number;
}

export interface RateLimiter {
  middleware: (req: Request, res: Response, next: NextFunction) => void;
  reset: () => void;
  dispose: () => void;
}

export function createRateLimiter(options: {
  maxPerMinute: number;
  windowMs?: number;
}): RateLimiter {
  const windowMs = options.windowMs ?? 60_000;
  const buckets = new Map<string, Bucket>();

  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [key, bucket] of buckets.entries()) {
      if (bucket.resetAt <= now) {
        buckets.delete(key);
      }
    }
  }, windowMs);
  cleanupTimer.unref();

  const middleware = (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const key = req.ip || '127.0.0.1';
    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(key, bucket);
    }

    bucket.count += 1;
    const remaining = Math.max(0, options.maxPerMinute - bucket.count);
    const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));

    res.setHeader('X-RateLimit-Limit', String(options.maxPerMinute));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    res.setHeader('X-RateLimit-Reset', String(Math.ceil(bucket.resetAt / 1000)));

    if (bucket.count > options.maxPerMinute) {
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: {
          code: 'RATE_LIMIT',
          message: `Rate limit exceeded (${options.maxPerMinute} requests/min). Retry in ${retryAfterSec}s.`,
          requestId: req.requestId,
        },
      });
      return;
    }

    next();
  };

  return {
    middleware,
    reset: () => buckets.clear(),
    dispose: () => {
      clearInterval(cleanupTimer);
      buckets.clear();
    },
  };
}
