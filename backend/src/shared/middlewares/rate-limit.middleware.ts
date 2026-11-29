import type { RequestHandler } from 'express';
import { AppError } from '../errors/app-error.ts';

export function limitRequests(limit: number, windowMs: number): RequestHandler {
  const buckets = new Map<string, { count: number; expires: number }>();
  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [key, bucket] of buckets) if (bucket.expires <= now) buckets.delete(key);
  }, windowMs);
  cleanup.unref();
  return (req, res, next) => {
    const key = req.ip ?? req.socket.remoteAddress ?? '';
    const now = Date.now();
    let bucket = buckets.get(key);
    if (!bucket || bucket.expires <= now) {
      bucket = { count: 0, expires: now + windowMs };
      buckets.set(key, bucket);
    }
    if (++bucket.count > limit) {
      res.setHeader('Retry-After', Math.ceil((bucket.expires - now) / 1000));
      next(new AppError(429, 'TOO_MANY_REQUESTS', 'Bạn đã thử quá nhiều lần. Vui lòng thử lại sau.'));
      return;
    }
    next();
  };
}
