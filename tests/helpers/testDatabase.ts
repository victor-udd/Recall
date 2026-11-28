import { createPrismaClient } from '../../src/infrastructure/db/prisma.js';
import { createTestDeps } from './testDeps.js';

export function createTestPrismaClient() {
  return createPrismaClient(createTestDeps().env);
}
