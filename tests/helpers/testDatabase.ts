import type { AppDeps } from '../../src/app.js';
import type { Env } from '../../src/config/env.js';
import { createPrismaClient, type RecallPrismaClient } from '../../src/infrastructure/db/prisma.js';
import { PrismaDocumentRepository } from '../../src/infrastructure/repositories/prismaDocumentRepository.js';
import { PrismaEmbeddingStore } from '../../src/infrastructure/repositories/prismaEmbeddingStore.js';
import { createTestDeps } from './testDeps.js';

export interface DatabaseTestDeps extends AppDeps {
  env: Env;
  prisma: RecallPrismaClient;
}

export function createTestPrismaClient() {
  return createPrismaClient(createTestDeps().env);
}

export function createDatabaseDeps(overrides: NodeJS.ProcessEnv = {}): DatabaseTestDeps {
  const base = createTestDeps(overrides);
  const prisma = createTestPrismaClient();

  return {
    ...base,
    prisma,
    documentRepository: new PrismaDocumentRepository(prisma),
    embeddingStore: new PrismaEmbeddingStore(prisma),
  };
}
