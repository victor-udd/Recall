import { createHash } from 'node:crypto';

import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { createApp } from '../../src/app.js';
import { createDatabaseDeps } from '../helpers/testDatabase.js';

const deps = createDatabaseDeps();
const { prisma, documentRepository: documents, embeddingStore: embeddings } = deps;
const app = createApp(deps);
const model = deps.embeddingProvider.model;
const dimensions = 768;
const prefix = 'm3-retrieval-test-';

function unitVector(index: number): number[] {
  return Array.from({ length: dimensions }, (_, position) => (position === index ? 1 : 0));
}

function mixedVector(first: number, second: number): number[] {
  const magnitude = Math.sqrt(first * first + second * second);
  return Array.from({ length: dimensions }, (_, position) => {
    if (position === 0) return first / magnitude;
    if (position === 1) return second / magnitude;
    return 0;
  });
}

async function insertDocument(filename: string, status: 'PENDING' | 'READY' | 'FAILED' = 'READY') {
  const created = await documents.create({
    filename,
    mimeType: 'text/markdown',
    sizeBytes: 20,
    checksum: createHash('sha256').update(filename).digest('hex'),
    rawText: '# Retrieval test',
  });
  return documents.update(created.id, { status });
}

beforeEach(async () => {
  await prisma.document.deleteMany({ where: { filename: { startsWith: prefix } } });
});

afterAll(async () => {
  await prisma.document.deleteMany({ where: { filename: { startsWith: prefix } } });
  await prisma.$disconnect();
});

describe('M3 pgvector retrieval', () => {
  it('orders matches by cosine distance and maps chunk/document metadata', async () => {
    const document = await insertDocument(`${prefix}ordering.md`);
    await embeddings.replaceDocumentEmbeddings(document.id, model, dimensions, [
      {
        ordinal: 0,
        content: 'exact match',
        metadata: { headingPath: ['Guide', 'Exact'], index: 0 },
        vector: unitVector(0),
      },
      {
        ordinal: 1,
        content: 'partial match',
        metadata: { headingPath: ['Guide', 'Partial'], index: 1 },
        vector: mixedVector(1, 1),
      },
      {
        ordinal: 2,
        content: 'orthogonal',
        metadata: { headingPath: ['Guide', 'Other'], index: 2 },
        vector: unitVector(1),
      },
    ]);

    const matches = await embeddings.search({
      vector: unitVector(0),
      model,
      dimensions,
      topK: 5,
      minSimilarity: 0.5,
    });

    expect(matches.map((match) => match.ordinal)).toEqual([0, 1]);
    expect(matches[0]?.similarity).toBeCloseTo(1, 5);
    expect(matches[1]?.similarity).toBeCloseTo(Math.SQRT1_2, 5);
    expect(matches[0]).toMatchObject({
      documentId: document.id,
      filename: `${prefix}ordering.md`,
      content: 'exact match',
      metadata: { headingPath: ['Guide', 'Exact'], index: 0 },
    });
  });

  it('applies the similarity threshold and topK limit without filling empty results', async () => {
    const document = await insertDocument(`${prefix}threshold.md`);
    await embeddings.replaceDocumentEmbeddings(document.id, model, dimensions, [
      { ordinal: 0, content: 'exact', metadata: {}, vector: unitVector(0) },
      { ordinal: 1, content: 'partial', metadata: {}, vector: mixedVector(1, 1) },
    ]);

    const thresholded = await embeddings.search({
      vector: unitVector(0),
      model,
      dimensions,
      topK: 5,
      minSimilarity: 0.9,
    });
    const limited = await embeddings.search({
      vector: unitVector(0),
      model,
      dimensions,
      topK: 1,
      minSimilarity: 0.5,
    });
    const empty = await embeddings.search({
      vector: unitVector(2),
      model,
      dimensions,
      topK: 5,
      minSimilarity: 0.5,
    });

    expect(thresholded.map((match) => match.ordinal)).toEqual([0]);
    expect(limited.map((match) => match.ordinal)).toEqual([0]);
    expect(empty).toEqual([]);
  });

  it('excludes non-READY and deleted documents', async () => {
    const ready = await insertDocument(`${prefix}ready.md`, 'READY');
    const pending = await insertDocument(`${prefix}pending.md`, 'PENDING');
    const failed = await insertDocument(`${prefix}failed.md`, 'FAILED');
    for (const document of [ready, pending, failed]) {
      await embeddings.replaceDocumentEmbeddings(document.id, model, dimensions, [
        { ordinal: 0, content: 'same vector', metadata: {}, vector: unitVector(0) },
      ]);
    }

    const beforeDelete = await embeddings.search({
      vector: unitVector(0),
      model,
      dimensions,
      topK: 10,
      minSimilarity: 0.5,
    });
    expect(beforeDelete.map((match) => match.documentId)).toEqual([ready.id]);

    await documents.delete(ready.id);
    const afterDelete = await embeddings.search({
      vector: unitVector(0),
      model,
      dimensions,
      topK: 10,
      minSimilarity: 0.5,
    });
    expect(afterDelete).toEqual([]);
  });

  it('retrieves through the HTTP pipeline and reports insufficient context safely', async () => {
    const uploaded = await request(app)
      .post('/documents')
      .attach(
        'file',
        Buffer.from('# Storage\n\nRecall stores documents and chunks in PostgreSQL.\n'),
        { filename: `${prefix}http.md`, contentType: 'text/markdown' },
      );
    expect(uploaded.body.status).toBe('READY');

    const relevant = await request(app)
      .post('/retrieve')
      .send({ question: 'What does Recall store in documents?', topK: 3 });
    const irrelevant = await request(app)
      .post('/retrieve')
      .send({ question: 'What is the capital of France?' });

    expect(relevant.status).toBe(200);
    expect(relevant.body).toMatchObject({
      sufficientContext: true,
      resultCount: 1,
      topK: 3,
      similarityThreshold: 0.12,
    });
    expect(relevant.body.results[0]).toMatchObject({
      documentId: uploaded.body.id,
      filename: `${prefix}http.md`,
      content: expect.stringContaining('Recall stores documents and chunks'),
      ordinal: 0,
    });
    expect(relevant.body.results[0].similarity).toBeGreaterThan(0.12);

    expect(irrelevant.status).toBe(200);
    expect(irrelevant.body).toMatchObject({ sufficientContext: false, results: [], resultCount: 0 });
  });
});
