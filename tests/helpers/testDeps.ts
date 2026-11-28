import type { AppDeps } from '../../src/app.js';
import { parseEnv, type Env } from '../../src/config/env.js';
import { createLogger } from '../../src/logger.js';
import { createProviders } from '../../src/infrastructure/providers/index.js';
import {
  InMemoryDocumentRepository,
  InMemoryEmbeddingStore,
} from './inMemoryPersistence.js';

export interface TestDeps extends AppDeps {
  env: Env;
}

export function createTestDeps(overrides: NodeJS.ProcessEnv = {}): TestDeps {
  const env = parseEnv({
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    PROVIDER_MODE: 'fake',
    ...overrides,
  });
  const logger = createLogger(env);
  const providers = createProviders(env);
  const documentRepository = new InMemoryDocumentRepository();
  const embeddingStore = new InMemoryEmbeddingStore(documentRepository);

  return {
    env,
    config: env,
    logger,
    ...providers,
    documentRepository,
    embeddingStore,
  };
}
