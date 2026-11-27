import type { AppDeps } from '../../src/app';
import { parseEnv, type Env } from '../../src/config/env';
import { createLogger } from '../../src/logger';
import { createProviders } from '../../src/infrastructure/providers';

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
