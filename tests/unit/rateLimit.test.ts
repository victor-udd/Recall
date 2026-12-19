import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { errorMiddleware } from '../../src/http/middleware/error.js';
import { createRateLimitMiddleware } from '../../src/http/middleware/rateLimit.js';
import { requestIdMiddleware } from '../../src/http/middleware/requestId.js';
import { createLogger } from '../../src/logger.js';
import { parseEnv } from '../../src/config/env.js';

describe('rate limit middleware', () => {
  it('returns 429 after the configured limit', async () => {
    const app = express();
    let now = 0;
    const logger = createLogger(parseEnv({ NODE_ENV: 'test', LOG_LEVEL: 'silent' }));
    app.use(requestIdMiddleware);
    app.use(createRateLimitMiddleware({ limitPerMinute: 2, now: () => now }));
    app.get('/x', (_req, res) => res.json({ ok: true }));
    app.use(errorMiddleware(logger));

    await request(app).get('/x').expect(200);
    await request(app).get('/x').expect(200);
    const limited = await request(app).get('/x').expect(429);
    expect(limited.body.error.code).toBe('RATE_LIMITED');

    now = 61_000;
    await request(app).get('/x').expect(200);
  });
});
