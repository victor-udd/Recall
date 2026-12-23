import pino, { type Logger } from 'pino';

import type { Env } from './config/env.js';

export type AppLogger = Logger;

export function createLogger(env: Pick<Env, 'LOG_LEVEL' | 'NODE_ENV'>): AppLogger {
  return pino({
    level: env.LOG_LEVEL,
    base: {
      service: 'recall',
      env: env.NODE_ENV,
    },
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers["x-api-key"]',
        'GEMINI_API_KEY',
        'apiKey',
      ],
      remove: true,
    },
  });
}
