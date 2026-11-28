import { createPrismaClient } from '../../src/infrastructure/db/prisma';
import { createTestDeps } from './testDeps';

export function createTestPrismaClient() {
  return createPrismaClient(createTestDeps().env);
}
