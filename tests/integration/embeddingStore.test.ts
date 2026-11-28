import { createHash } from 'node:crypto';

import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { PrismaDocumentRepository } from '../../src/infrastructure/repositories/prismaDocumentRepository.js';
import { PrismaEmbeddingStore } from '../../src/infrastructure/repositories/prismaEmbeddingStore.js';
import { createTestPrismaClient } from '../helpers/testDatabase.js';

const prisma = createTestPrismaClient();
const documents = new PrismaDocumentRepository(prisma);
const embeddings = new PrismaEmbeddingStore(prisma);
const model = 'fake-embedding-768';
const dimensions = 768;
const prefix = 'embedding-store-test-';

function unitVector(index: number): number[] {
  return Array.from({ length: dimensions }, (_, position) => (position === index ? 1 : 0));
}

async function embeddingCount(documentId: string): Promise<number> {
  const rows = await prisma.$queryRaw<Array<{ count: bigint }>>`
    SELECT COUNT(*)::bigint AS count
    FROM "Embedding" e
    JOIN "Chunk" c ON c."id" = e."chunkId"
    WHERE c."documentId" = ${documentId}::uuid
  `;
  return Number(rows[0]?.count ?? 0);
}

async function insertDocumentOnce(
  filename: string,
  status: 'PENDING' | 'READY' = 'READY',
) {
  const created = await documents.create({
    filename,
    mimeType: 'text/plain',
    sizeBytes: 5,
    checksum: createHash('sha256').update(filename).digest('hex'),
    rawText: 'hello',
  });
  return documents.update(created.id, { status });
}

async function insertReadyDocument(filename: string) {
  return insertDocumentOnce(filename, 'READY');
}

beforeEach(async () => {
  await prisma.document.deleteMany({ where: { filename: { startsWith: prefix } } });
});

afterAll(async () => {
  await prisma.document.deleteMany({ where: { filename: { startsWith: prefix } } });
  await prisma.$disconnect();
});

describe('PrismaEmbeddingStore', () => {
  it('replaces chunks and embeddings atomically', async () => {
    const document = await insertReadyDocument(`${prefix}a.txt`);

    await embeddings.replaceDocumentEmbeddings(document.id, model, dimensions, [
      { ordinal: 0, content: 'alpha', metadata: { heading: 'A' }, vector: unitVector(0) },
      { ordinal: 1, content: 'beta', metadata: { heading: 'B' }, vector: unitVector(1) },
    ]);

    expect(await prisma.chunk.count({ where: { documentId: document.id } })).toBe(2);
    expect(await embeddingCount(document.id)).toBe(2);
    expect((await documents.findById(document.id))?.chunkCount).toBe(2);

    await embeddings.replaceDocumentEmbeddings(document.id, model, dimensions, [
      { ordinal: 0, content: 'gamma', metadata: {}, vector: unitVector(0) },
    ]);

    expect(await prisma.chunk.count({ where: { documentId: document.id } })).toBe(1);
    expect(await embeddingCount(document.id)).toBe(1);
  });

  it('searches ready documents by cosine similarity', async () => {
    const document = await insertReadyDocument(`${prefix}b.txt`);
    await embeddings.replaceDocumentEmbeddings(document.id, model, dimensions, [
      { ordinal: 0, content: 'alpha', metadata: {}, vector: unitVector(0) },
      { ordinal: 1, content: 'beta', metadata: {}, vector: unitVector(1) },
    ]);

    const matches = await embeddings.search({
      vector: unitVector(0),
      model,
      dimensions,
      topK: 5,
      minSimilarity: 0.5,
    });

    expect(matches).toHaveLength(1);
    expect(matches[0]).toMatchObject({
      documentId: document.id,
      ordinal: 0,
      content: 'alpha',
      filename: `${prefix}b.txt`,
    });
    expect(matches[0].similarity).toBeCloseTo(1, 5);
  });

  it('reports READY embedding spaces so incompatible providers can be detected', async () => {
    const ready = await insertReadyDocument(`${prefix}g.txt`);
    const pending = await insertDocumentOnce(`${prefix}h.txt`, 'PENDING');
    await embeddings.replaceDocumentEmbeddings(ready.id, model, dimensions, [
      { ordinal: 0, content: 'alpha', metadata: {}, vector: unitVector(0) },
      { ordinal: 1, content: 'beta', metadata: {}, vector: unitVector(1) },
    ]);
    await embeddings.replaceDocumentEmbeddings(pending.id, 'other-embedding-768', dimensions, [
      { ordinal: 0, content: 'hidden', metadata: {}, vector: unitVector(0) },
    ]);

    expect(await embeddings.getEmbeddingSpaces()).toEqual([
      { model, dimensions, chunkCount: 2 },
    ]);
  });

  it('filters by document id and embedding metadata', async () => {
    const first = await insertReadyDocument(`${prefix}c.txt`);
    const second = await insertReadyDocument(`${prefix}d.txt`);
    await embeddings.replaceDocumentEmbeddings(first.id, model, dimensions, [
      { ordinal: 0, content: 'alpha', metadata: {}, vector: unitVector(0) },
    ]);
    await embeddings.replaceDocumentEmbeddings(second.id, model, dimensions, [
      { ordinal: 0, content: 'alpha', metadata: {}, vector: unitVector(0) },
    ]);

    const matches = await embeddings.search({
      vector: unitVector(0),
      model,
      dimensions,
      documentIds: [second.id],
      topK: 5,
      minSimilarity: 0.5,
    });

    expect(matches.map((match) => match.documentId)).toEqual([second.id]);
  });

  it('rejects vectors with the wrong dimensions', async () => {
    const document = await insertReadyDocument(`${prefix}e.txt`);

    await expect(
      embeddings.replaceDocumentEmbeddings(document.id, model, dimensions, [
        { ordinal: 0, content: 'alpha', metadata: {}, vector: [1, 0] },
      ]),
    ).rejects.toThrow(/Expected 768-dimensional/);
  });

  it('cascades chunk and embedding deletion', async () => {
    const document = await insertReadyDocument(`${prefix}f.txt`);
    await embeddings.replaceDocumentEmbeddings(document.id, model, dimensions, [
      { ordinal: 0, content: 'alpha', metadata: {}, vector: unitVector(0) },
    ]);

    await documents.delete(document.id);

    expect(await prisma.chunk.count({ where: { documentId: document.id } })).toBe(0);
    expect(await embeddingCount(document.id)).toBe(0);
  });
});
