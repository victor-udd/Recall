import { createHash } from 'node:crypto';

import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import {
  DocumentStatusConflictError,
  DuplicateDocumentChecksumError,
} from '../../src/domain/errors.js';
import { PrismaDocumentRepository } from '../../src/infrastructure/repositories/prismaDocumentRepository.js';
import { createTestPrismaClient } from '../helpers/testDatabase.js';

const prisma = createTestPrismaClient();
const repository = new PrismaDocumentRepository(prisma);
const prefix = 'repository-test-';

function checksumFor(filename: string): string {
  return createHash('sha256').update(filename).digest('hex');
}

async function insert(filename: string) {
  return repository.create({
    filename,
    mimeType: 'text/plain',
    sizeBytes: 5,
    checksum: checksumFor(filename),
    rawText: 'hello',
  });
}

beforeEach(async () => {
  await prisma.document.deleteMany({ where: { filename: { startsWith: prefix } } });
});

afterAll(async () => {
  await prisma.document.deleteMany({ where: { filename: { startsWith: prefix } } });
  await prisma.$disconnect();
});

describe('PrismaDocumentRepository', () => {
  it('creates and reads documents', async () => {
    const created = await insert(`${prefix}a.txt`);

    expect(created.status).toBe('PENDING');
    expect(created.chunkCount).toBe(0);
    expect(await repository.findById(created.id)).toEqual(created);
    expect(await repository.findByChecksum(created.checksum)).toEqual(created);
  });

  it('lists, updates, and deletes documents', async () => {
    const first = await insert(`${prefix}b.txt`);
    const second = await insert(`${prefix}c.txt`);
    await repository.update(first.id, { status: 'READY', chunkCount: 2, processedAt: new Date() });

    const listed = await repository.list({ limit: 1000, offset: 0, status: 'READY' });
    expect(listed.map((document) => document.id)).toContain(first.id);
    expect(listed.map((document) => document.id)).not.toContain(second.id);

    expect(await repository.delete(second.id)).toBe(true);
    expect(await repository.findById(second.id)).toBeNull();
    expect(await repository.delete(second.id)).toBe(false);
  });

  it('enforces unique checksums with a domain error', async () => {
    const filename = `${prefix}duplicate.txt`;
    await insert(filename);

    await expect(insert(filename)).rejects.toBeInstanceOf(DuplicateDocumentChecksumError);
  });

  it('updates only when the expected status still matches', async () => {
    const document = await insert(`${prefix}conditional.txt`);

    const updated = await repository.update(document.id, {
      status: 'PROCESSING',
      expectedStatus: 'PENDING',
    });
    expect(updated.status).toBe('PROCESSING');

    await expect(
      repository.update(document.id, { status: 'READY', expectedStatus: 'PENDING' }),
    ).rejects.toBeInstanceOf(DocumentStatusConflictError);
    expect((await repository.findById(document.id))?.status).toBe('PROCESSING');
  });
});
