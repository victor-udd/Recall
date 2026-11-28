import { PrismaClient } from '@prisma/client';

import type { Env } from '../../config/env.js';

export type RecallPrismaClient = PrismaClient;

export function createPrismaClient(env: Pick<Env, 'DATABASE_URL'>): RecallPrismaClient {
  return new PrismaClient({
    datasources: {
      db: { url: env.DATABASE_URL },
    },
  });
}
