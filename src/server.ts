import { existsSync } from 'node:fs';

import { createApp } from './app.js';
import { parseEnv } from './config/env.js';
import { createLogger } from './logger.js';
import { createPrismaClient } from './infrastructure/db/prisma.js';
import { createProviders } from './infrastructure/providers/index.js';
import { PrismaDocumentRepository } from './infrastructure/repositories/prismaDocumentRepository.js';
import { PrismaEmbeddingStore } from './infrastructure/repositories/prismaEmbeddingStore.js';

type ProcessWithLoadEnvFile = NodeJS.Process & {
  loadEnvFile?: (path: string) => void;
};

if (existsSync('.env')) {
  (process as ProcessWithLoadEnvFile).loadEnvFile?.('.env');
}

const env = parseEnv();
const logger = createLogger(env);
const providers = createProviders(env);
const prisma = createPrismaClient(env);
const app = createApp({
  config: env,
  logger,
  ...providers,
  documentRepository: new PrismaDocumentRepository(prisma),
  embeddingStore: new PrismaEmbeddingStore(prisma),
});

const server = app.listen(env.PORT, env.HOST, () => {
  logger.info(
    {
      host: env.HOST,
      port: env.PORT,
      providerMode: env.PROVIDER_MODE,
      embeddingProvider: providers.embeddingProvider.constructor.name,
      embeddingModel: providers.embeddingProvider.model,
      embeddingDimensions: providers.embeddingProvider.dimensions,
      languageModelProvider: providers.languageModelProvider.constructor.name,
      languageModel: providers.languageModelProvider.model,
    },
    'Recall API started',
  );
});

server.once('error', (error) => {
  logger.fatal({ err: error }, 'server failed to start');
  process.exit(1);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    logger.info({ signal }, 'shutting down');
    server.close((error) => {
      void prisma.$disconnect().finally(() => {
        if (error) {
          logger.error({ err: error }, 'shutdown failed');
          process.exitCode = 1;
          return;
        }
        logger.info('shutdown complete');
      });
    });
  });
}
