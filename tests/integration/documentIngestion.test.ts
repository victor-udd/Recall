import { createHash } from 'node:crypto';

import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { createApp } from '../../src/app.js';
import type { EmbeddingInput, EmbeddingProvider, ProviderCallOptions } from '../../src/application/ports/index.js';
import { ApproximateChunker } from '../../src/application/services/chunker.js';
import { ProcessDocument } from '../../src/application/useCases/processDocument.js';
import { createDatabaseDeps } from '../helpers/testDatabase.js';

class FailingEmbeddingProvider implements EmbeddingProvider {
  readonly model = 'failing-embedding-768';
  readonly dimensions = 768;

  async embed(_inputs: EmbeddingInput[], _opts: ProviderCallOptions): Promise<number[][]> {
    throw new Error('GEMINI_API_KEY=secret-should-never-be-returned');
  }
}

const deps = createDatabaseDeps();
const { prisma } = deps;
const app = createApp(deps);
const prefix = 'm2-ingestion-test-';

const markdown = [
  '# Overview',
  '',
  'Recall stores documents, chunks, and embeddings in PostgreSQL with pgvector.',
  'Processing uses deterministic fake embeddings during automated tests.',
  '',
  '## Details',
  '',
  'Every chunk records character offsets, line offsets, and its heading path.',
].join('\n');

const plainText = [
  'Concurrency safety is enforced by the unique checksum constraint.',
  'Two identical uploads must produce exactly one document.',
].join('\n');

function attachText(
  filename: string,
  contentType: string,
  content: string,
  target = request(app),
) {
  return target
    .post('/documents')
    .attach('file', Buffer.from(content, 'utf8'), { filename, contentType });
}

function checksumFor(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

async function embeddingCount(documentId: string): Promise<number> {
  const rows = await prisma.$queryRaw<Array<{ count: number }>>`
    SELECT COUNT(*)::int AS count
    FROM "Embedding" e
    JOIN "Chunk" c ON c."id" = e."chunkId"
    WHERE c."documentId" = ${documentId}::uuid
  `;
  return rows[0]?.count ?? 0;
}

beforeEach(async () => {
  await prisma.document.deleteMany({ where: { filename: { startsWith: prefix } } });
});

afterAll(async () => {
  await prisma.document.deleteMany({ where: { filename: { startsWith: prefix } } });
  await prisma.$disconnect();
});

describe('M2 database ingestion', () => {
  it('persists a ready document with 768-dimensional vectors and useful chunk metadata', async () => {
    const response = await attachText(`${prefix}ready.md`, 'text/markdown', markdown);

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({ status: 'READY', checksum: checksumFor(markdown) });

    const documentId = response.body.id as string;
    const chunks = await prisma.chunk.findMany({
      where: { documentId },
      orderBy: { ordinal: 'asc' },
    });
    expect(chunks).toHaveLength(response.body.chunkCount);
    expect(chunks[0]?.content).toBe(markdown);

    const metadata = chunks[0]?.metadata as Record<string, unknown>;
    expect(metadata).toMatchObject({
      index: 0,
      charStart: 0,
      charEnd: markdown.length,
      lineStart: 1,
      headingPath: ['Overview'],
    });

    const vectors = await prisma.$queryRaw<
      Array<{ dimensions: number; vectorDimensions: number; model: string }>
    >`
      SELECT e."dimensions"::int AS dimensions,
             vector_dims(e."vector")::int AS "vectorDimensions",
             e."model" AS model
      FROM "Embedding" e
      JOIN "Chunk" c ON c."id" = e."chunkId"
      WHERE c."documentId" = ${documentId}::uuid
    `;
    expect(vectors).toHaveLength(chunks.length);
    for (const vector of vectors) {
      expect(vector).toMatchObject({ dimensions: 768, vectorDimensions: 768, model: deps.embeddingProvider.model });
    }
  });

  it('does not duplicate documents or embeddings for identical uploads', async () => {
    const first = await attachText(`${prefix}first.txt`, 'text/plain', plainText);
    const second = await attachText(`${prefix}second.txt`, 'text/plain', plainText);

    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.body.duplicate).toBe(true);
    expect(second.body.id).toBe(first.body.id);

    expect(await prisma.document.count({ where: { checksum: checksumFor(plainText) } })).toBe(1);
    expect(await embeddingCount(first.body.id)).toBe(first.body.chunkCount);
  });

  it('handles concurrent duplicate uploads with the database constraint', async () => {
    const content = `${plainText}\nConcurrently uploaded.\n`;
    const [first, second] = await Promise.all([
      attachText(`${prefix}concurrent-a.txt`, 'text/plain', content),
      attachText(`${prefix}concurrent-b.txt`, 'text/plain', content),
    ]);

    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(await prisma.document.count({ where: { checksum: checksumFor(content) } })).toBe(1);

    const document = await prisma.document.findUnique({
      where: { checksum: checksumFor(content) },
    });
    expect(document?.status).toBe('READY');
    expect(await embeddingCount(document?.id ?? '')).toBe(document?.chunkCount);
  });

  it('retries a failed document and replaces its chunks with no duplicates', async () => {
    const failingApp = createApp({ ...deps, embeddingProvider: new FailingEmbeddingProvider() });
    const failed = await attachText(
      `${prefix}failed.txt`,
      'text/plain',
      plainText,
      request(failingApp),
    );

    expect(failed.status).toBe(201);
    expect(failed.body.status).toBe('FAILED');
    expect(failed.body.errorCode).toBe('EMBEDDING_PROVIDER_FAILED');
    expect(`${JSON.stringify(failed.body)}`).not.toContain('secret');
    expect(await embeddingCount(failed.body.id)).toBe(0);

    const retried = await request(app).post(`/documents/${failed.body.id}/retry`);

    expect(retried.status).toBe(200);
    expect(retried.body.status).toBe('READY');
    expect(retried.body.chunkCount).toBeGreaterThan(0);
    expect(await embeddingCount(failed.body.id)).toBe(retried.body.chunkCount);
  });

  it('keeps chunk counts stable when a ready document is processed again', async () => {
    const uploaded = await attachText(`${prefix}repeat.txt`, 'text/plain', plainText);
    const processor = new ProcessDocument(
      deps.documentRepository,
      deps.embeddingStore,
      {
        chunker: new ApproximateChunker({ targetTokens: 8, overlapTokens: 2 }),
        embeddingProvider: deps.embeddingProvider,
        batchSize: 4,
        timeoutMs: 10_000,
        expectedDimensions: 768,
      },
    );

    const first = await processor.execute(uploaded.body.id, { allowedStatuses: ['READY'] });
    const second = await processor.execute(uploaded.body.id, { allowedStatuses: ['READY'] });

    expect(first.chunkCount).toBe(second.chunkCount);
    expect(await embeddingCount(uploaded.body.id)).toBe(second.chunkCount);
  });
});
