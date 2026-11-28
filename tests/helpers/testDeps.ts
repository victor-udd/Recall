import type { AppDeps } from '../../src/app.js';
import { parseEnv, type Env } from '../../src/config/env.js';
import { createLogger } from '../../src/logger.js';
import { createProviders } from '../../src/infrastructure/providers/index.js';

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

  return {
    env,
    config: env,
    logger,
    ...providers,
  };
}
