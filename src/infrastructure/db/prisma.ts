import { PrismaPg } from '@prisma/adapter-pg';

import type { Env } from '../../config/env.js';
import { PrismaClient } from '../../generated/prisma/client.js';

export type RecallPrismaClient = PrismaClient;

export function createPrismaClient(env: Pick<Env, 'DATABASE_URL'>): RecallPrismaClient {
  const adapter = new PrismaPg({
    connectionString: env.DATABASE_URL,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 300_000,
  });

  return new PrismaClient({ adapter });
}
