import type { NextFunction, Request, Response } from 'express';

import { HttpError } from './error.js';

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

export interface RateLimitOptions {
  limitPerMinute: number;
  now?: () => number;
}

export function createRateLimitMiddleware(options: RateLimitOptions) {
  const limit = options.limitPerMinute;
  if (!Number.isInteger(limit) || limit <= 0) {
    throw new Error('limitPerMinute must be a positive integer');
  }
  const now = options.now ?? (() => Date.now());
  const entries = new Map<string, RateLimitEntry>();

  return (req: Request, _res: Response, next: NextFunction): void => {
    const key = req.ip || 'unknown';
    const current = now();
    const existing = entries.get(key);

    if (!existing || existing.resetAt <= current) {
      entries.set(key, { count: 1, resetAt: current + 60_000 });
      next();
      return;
    }

    if (existing.count >= limit) {
      next(new HttpError(429, 'RATE_LIMITED', 'Too many requests; try again later'));
      return;
    }

    existing.count += 1;
    next();
  };
}
