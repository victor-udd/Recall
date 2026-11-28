import { existsSync } from 'node:fs';

import { createApp } from './app.js';
import { parseEnv } from './config/env.js';
import { createLogger } from './logger.js';
import { createProviders } from './infrastructure/providers/index.js';

type ProcessWithLoadEnvFile = NodeJS.Process & {
  loadEnvFile?: (path: string) => void;
};

if (existsSync('.env')) {
  (process as ProcessWithLoadEnvFile).loadEnvFile?.('.env');
}

const env = parseEnv();
const logger = createLogger(env);
const providers = createProviders(env);
const app = createApp({ config: env, logger, ...providers });

const server = app.listen(env.PORT, env.HOST, () => {
  logger.info(
    {
      host: env.HOST,
      port: env.PORT,
      providerMode: env.PROVIDER_MODE,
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
      if (error) {
        logger.error({ err: error }, 'shutdown failed');
        process.exitCode = 1;
        return;
      }
      logger.info('shutdown complete');
    });
  });
}
