import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    clearMocks: true,
    // Integration tests share one local pgvector database; avoid pool contention between files.
    fileParallelism: false,
  },
});
