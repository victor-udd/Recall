import type { Document as PrismaDocument } from '../../src/generated/prisma/client.js';
import { describe, expect, it } from 'vitest';

import { toDocumentRecord } from '../../src/infrastructure/repositories/prismaDocumentRepository.js';
import { toVectorLiteral } from '../../src/infrastructure/repositories/prismaEmbeddingStore.js';

describe('toDocumentRecord', () => {
  it('maps Prisma rows into domain records', () => {
    const createdAt = new Date('2026-11-28T00:00:00.000Z');
    const row = {
      id: '11111111-1111-4111-8111-111111111111',
      filename: 'notes.md',
      mimeType: 'text/markdown',
      sizeBytes: 12,
      checksum: 'a'.repeat(64),
      status: 'READY',
      rawText: 'hello',
      chunkCount: 1,
      errorCode: null,
      errorMessage: null,
      createdAt,
      updatedAt: createdAt,
      processedAt: createdAt,
    } as PrismaDocument;

    expect(toDocumentRecord(row)).toEqual({
      id: row.id,
      filename: 'notes.md',
      mimeType: 'text/markdown',
      sizeBytes: 12,
      checksum: 'a'.repeat(64),
      status: 'READY',
      rawText: 'hello',
      chunkCount: 1,
      errorCode: null,
      errorMessage: null,
      createdAt,
      updatedAt: createdAt,
      processedAt: createdAt,
    });
  });
});

describe('toVectorLiteral', () => {
  it('formats dimensionally valid vectors', () => {
    expect(toVectorLiteral([1, 0, 0], 3)).toBe('[1,0,0]');
  });

  it('rejects wrong dimensions and non-finite values', () => {
    expect(() => toVectorLiteral([1, 0], 3)).toThrow(/Expected 3-dimensional/);
    expect(() => toVectorLiteral([1, Number.NaN, 0], 3)).toThrow(/finite/);
  });
});
