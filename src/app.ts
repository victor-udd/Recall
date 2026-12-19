import express, { type Express } from 'express';

import type { Env } from './config/env.js';
import type { AppLogger } from './logger.js';
import type {
  DocumentRepository,
  EmbeddingProvider,
  EmbeddingStore,
  LanguageModelProvider,
} from './application/ports/index.js';
import type { ChunkingService } from './application/services/chunker.js';
import { ApproximateChunker } from './application/services/chunker.js';
import {
  EmbedQuestion,
  GenerateAnswer,
  ProcessDocument,
  RetrieveDocuments,
  UploadDocument,
} from './application/useCases/index.js';
import {
  errorMiddleware,
  notFoundMiddleware,
} from './http/middleware/error.js';
import { domainErrorMiddleware } from './http/middleware/domainError.js';
import { requestLoggerMiddleware } from './http/middleware/logger.js';
import { createRateLimitMiddleware } from './http/middleware/rateLimit.js';
import { requestIdMiddleware } from './http/middleware/requestId.js';
import { askRouter } from './http/routes/ask.js';
import { documentsRouter } from './http/routes/documents.js';
import { healthRouter } from './http/routes/health.js';
import { openApiRouter } from './http/routes/openapi.js';
import { retrieveRouter } from './http/routes/retrieve.js';

export interface AppDeps {
  config: Pick<
    Env,
    | 'NODE_ENV'
    | 'HOST'
    | 'PORT'
    | 'LOG_LEVEL'
    | 'PROVIDER_MODE'
    | 'MAX_UPLOAD_BYTES'
    | 'CHUNK_SIZE_TOKENS'
    | 'CHUNK_OVERLAP_TOKENS'
    | 'EMBEDDING_BATCH_SIZE'
    | 'PROVIDER_TIMEOUT_MS'
    | 'PROVIDER_MAX_RETRIES'
    | 'RETRY_BASE_DELAY_MS'
    | 'LLM_MAX_OUTPUT_TOKENS'
    | 'EMBEDDING_DIMENSIONS'
    | 'TOP_K'
    | 'MIN_SIMILARITY'
    | 'APP_RATE_LIMIT_PER_MINUTE'
  >;
  logger: AppLogger;
  embeddingProvider: EmbeddingProvider;
  languageModelProvider: LanguageModelProvider;
  documentRepository: DocumentRepository;
  embeddingStore: EmbeddingStore;
  chunker?: ChunkingService;
}

export function createApp(deps: AppDeps): Express {
  const app = express();
  const chunker =
    deps.chunker ??
    new ApproximateChunker({
      targetTokens: deps.config.CHUNK_SIZE_TOKENS,
      overlapTokens: deps.config.CHUNK_OVERLAP_TOKENS,
    });
  const processDocument = new ProcessDocument(
    deps.documentRepository,
    deps.embeddingStore,
    {
      chunker,
      embeddingProvider: deps.embeddingProvider,
      batchSize: deps.config.EMBEDDING_BATCH_SIZE,
      timeoutMs: deps.config.PROVIDER_TIMEOUT_MS,
      expectedDimensions: deps.config.EMBEDDING_DIMENSIONS,
    },
  );
  const uploadDocument = new UploadDocument(
    deps.documentRepository,
    processDocument,
    deps.config.MAX_UPLOAD_BYTES,
  );
  const retrievalConfig = {
    topK: deps.config.TOP_K,
    minSimilarity: deps.config.MIN_SIMILARITY,
    expectedDimensions: deps.config.EMBEDDING_DIMENSIONS,
    timeoutMs: deps.config.PROVIDER_TIMEOUT_MS,
  };
  const embedQuestion = new EmbedQuestion(deps.embeddingProvider, retrievalConfig);
  const retrieveDocuments = new RetrieveDocuments(
    deps.embeddingStore,
    embedQuestion,
    retrievalConfig,
  );
  const generateAnswer = new GenerateAnswer(retrieveDocuments, deps.languageModelProvider, {
    maxOutputTokens: deps.config.LLM_MAX_OUTPUT_TOKENS,
    maxRetries: deps.config.PROVIDER_MAX_RETRIES,
    retryBaseDelayMs: deps.config.RETRY_BASE_DELAY_MS,
    timeoutMs: deps.config.PROVIDER_TIMEOUT_MS,
  });

  app.disable('x-powered-by');
  app.use(requestIdMiddleware);
  app.use(requestLoggerMiddleware(deps.logger));
  app.use(createRateLimitMiddleware({ limitPerMinute: deps.config.APP_RATE_LIMIT_PER_MINUTE }));
  app.use(express.json({ limit: '64kb' }));

  app.use(healthRouter);
  app.use(openApiRouter);
  app.use(
    documentsRouter({
      maxUploadBytes: deps.config.MAX_UPLOAD_BYTES,
      upload: uploadDocument,
      process: processDocument,
    }),
  );
  app.use(retrieveRouter({ retrieve: retrieveDocuments }));
  app.use(askRouter({ generate: generateAnswer }));

  app.use(notFoundMiddleware);
  app.use(domainErrorMiddleware);
  app.use(errorMiddleware(deps.logger));

  return app;
}
