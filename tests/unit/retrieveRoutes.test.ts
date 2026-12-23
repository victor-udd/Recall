import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { createApp } from '../../src/app.js';
import type { EmbeddingInput, EmbeddingProvider, ProviderCallOptions } from '../../src/application/ports/index.js';
import { FakeEmbeddingProvider } from '../../src/infrastructure/providers/embeddings/fakeEmbeddingProvider.js';
import { createTestDeps } from '../helpers/testDeps.js';
import type { InMemoryEmbeddingStore } from '../helpers/inMemoryPersistence.js';

class SwitchableEmbeddingProvider implements EmbeddingProvider {
  readonly model = 'fake-embedding-768';
  readonly dimensions = 768;
  mode: 'normal' | 'error' = 'normal';
  private readonly fake = new FakeEmbeddingProvider();

  async embed(inputs: EmbeddingInput[], opts: ProviderCallOptions): Promise<number[][]> {
    if (this.mode === 'error') {
      throw new Error('GEMINI_API_KEY=secret-must-not-leak');
    }
    return this.fake.embed(inputs, opts);
  }
}

async function readyApp() {
  const deps = createTestDeps();
  const app = createApp(deps);
  const uploaded = await request(app)
    .post('/documents')
    .attach('file', Buffer.from('# Retrieval\n\nRetrieval finds relevant document chunks.\n'), {
      filename: 'retrieval.md',
      contentType: 'text/markdown',
    });
  expect(uploaded.body.status).toBe('READY');
  return { app, deps };
}

describe('POST /retrieve', () => {
  it('returns ranked chunks with source metadata', async () => {
    const { app } = await readyApp();

    const response = await request(app)
      .post('/retrieve')
      .send({ question: 'What does retrieval find?', topK: 2 });

    expect(response.status).toBe(200);
    expect(response.headers['x-request-id']).toMatch(/^[A-Za-z0-9._-]+$/);
    expect(response.body).toMatchObject({
      question: 'What does retrieval find?',
      sufficientContext: true,
      resultCount: 1,
      topK: 2,
      similarityThreshold: 0.12,
    });
    expect(response.body.results).toHaveLength(1);
    expect(response.body.results[0]).toMatchObject({
      documentId: expect.any(String),
      filename: 'retrieval.md',
      ordinal: 0,
      content: expect.stringContaining('Retrieval finds relevant document chunks.'),
      metadata: expect.objectContaining({ headingPath: expect.any(Array) }),
      similarity: expect.any(Number),
    });
    expect(response.body).not.toHaveProperty('answer');
    expect(response.body).not.toHaveProperty('rawText');
  });

  it('clearly reports insufficient context without filling topK', async () => {
    const { app } = await readyApp();

    const response = await request(app)
      .post('/retrieve')
      .send({ question: 'What is the capital of France?' });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      sufficientContext: false,
      resultCount: 0,
      results: [],
    });
  });

  it('rejects invalid questions and topK values', async () => {
    const { app } = await readyApp();

    const empty = await request(app).post('/retrieve').send({ question: '   ' });
    const oversized = await request(app)
      .post('/retrieve')
      .send({ question: 'a'.repeat(2_001) });
    const badTopK = await request(app).post('/retrieve').send({ question: 'test', topK: 11 });
    const extraField = await request(app)
      .post('/retrieve')
      .send({ question: 'test', answer: 'unexpected' });

    for (const response of [empty, oversized, badTopK, extraField]) {
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('INVALID_RETRIEVAL_REQUEST');
      expect(response.body.error.requestId).toEqual(expect.any(String));
    }
  });

  it('returns safe errors for provider and persistence failures', async () => {
    const deps = createTestDeps();
    const provider = new SwitchableEmbeddingProvider();
    const app = createApp({ ...deps, embeddingProvider: provider });
    await request(app)
      .post('/documents')
      .attach('file', Buffer.from('Retrieval stores document chunks.\n'), {
        filename: 'retrieval.txt',
        contentType: 'text/plain',
      });

    provider.mode = 'error';
    const providerFailure = await request(app).post('/retrieve').send({ question: 'retrieval?' });
    expect(providerFailure.status).toBe(422);
    expect(providerFailure.body.error.code).toBe('RETRIEVAL_PROVIDER_FAILED');
    expect(JSON.stringify(providerFailure.body)).not.toContain('secret');

    provider.mode = 'normal';
    (deps.embeddingStore as InMemoryEmbeddingStore).failNextSearch = true;
    const databaseFailure = await request(app).post('/retrieve').send({ question: 'retrieval?' });
    expect(databaseFailure.status).toBe(503);
    expect(databaseFailure.body.error.code).toBe('RETRIEVAL_UNAVAILABLE');
    expect(JSON.stringify(databaseFailure.body)).not.toContain('Simulated');
  });

  it('documents the retrieval endpoint in OpenAPI', async () => {
    const { app } = await readyApp();

    const response = await request(app).get('/openapi.json');

    expect(response.status).toBe(200);
    expect(response.body.paths).toHaveProperty('/retrieve.post');
    expect(response.body.components.schemas).toHaveProperty('RetrievalResponse');
  });
});
