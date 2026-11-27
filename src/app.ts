import express, { type Express } from 'express';

import type { Env } from './config/env';
import type { AppLogger } from './logger';
import type { EmbeddingProvider, LanguageModelProvider } from './application/ports';
import {
  errorMiddleware,
  notFoundMiddleware,
} from './http/middleware/error';
import { requestLoggerMiddleware } from './http/middleware/logger';
import { requestIdMiddleware } from './http/middleware/requestId';
import { healthRouter } from './http/routes/health';
import { openApiRouter } from './http/routes/openapi';

export interface AppDeps {
  config: Pick<Env, 'NODE_ENV' | 'HOST' | 'PORT' | 'LOG_LEVEL' | 'PROVIDER_MODE'>;
  logger: AppLogger;
  embeddingProvider: EmbeddingProvider;
  languageModelProvider: LanguageModelProvider;
}

export function createApp(deps: AppDeps): Express {
  const app = express();

  app.disable('x-powered-by');
  app.use(requestIdMiddleware);
  app.use(requestLoggerMiddleware(deps.logger));
  app.use(express.json({ limit: '64kb' }));

  app.use(healthRouter);
  app.use(openApiRouter);

  app.use(notFoundMiddleware);
  app.use(errorMiddleware(deps.logger));

  return app;
}
