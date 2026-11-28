import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { createApp } from '../../src/app.js';
import { FakeLanguageModelProvider } from '../../src/infrastructure/providers/llm/fakeLanguageModelProvider.js';
import { createTestDeps } from '../helpers/testDeps.js';
import type { InMemoryEmbeddingStore } from '../helpers/inMemoryPersistence.js';

async function readyApp(overrides: NodeJS.ProcessEnv = {}) {
  const deps = createTestDeps({ PROVIDER_MAX_RETRIES: '0', ...overrides });
  const app = createApp(deps);
  const uploaded = await request(app)
    .post('/documents')
    .attach('file', Buffer.from('# Storage\n\nRecall stores documents in PostgreSQL.\n'), {
      filename: 'storage.md',
      contentType: 'text/markdown',
    });
  expect(uploaded.body.status).toBe('READY');
  return { app, deps };
}

describe('POST /ask', () => {
  it('returns a grounded answer with retrieved citations', async () => {
    const { app } = await readyApp();

    const response = await request(app)
      .post('/ask')
      .send({ question: 'Recall stores documents', topK: 2 });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      question: 'Recall stores documents',
      sufficientContext: true,
      answer: expect.stringContaining('deterministic fake answer'),
    });
    expect(response.body.citations).toHaveLength(1);
    expect(response.body.citations[0]).toMatchObject({
      filename: 'storage.md',
      ordinal: 0,
    });
    expect(response.headers['x-request-id']).toEqual(expect.any(String));
  });

  it('returns an explicit insufficient-context result', async () => {
    const { app } = await readyApp();

    const response = await request(app)
      .post('/ask')
      .send({ question: 'What is the capital of France?' });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      question: 'What is the capital of France?',
      sufficientContext: false,
      answer: null,
      citations: [],
    });
  });

  it('rejects invalid request bodies', async () => {
    const { app } = await readyApp();

    const empty = await request(app).post('/ask').send({ question: '  ' });
    const oversized = await request(app).post('/ask').send({ question: 'a'.repeat(2_001) });
    const badTopK = await request(app).post('/ask').send({ question: 'test', topK: 11 });
    const extraField = await request(app).post('/ask').send({ question: 'test', extra: true });

    for (const response of [empty, oversized, badTopK, extraField]) {
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('INVALID_ASK_REQUEST');
    }
  });

  it('returns a safe 422 for answer generation failures', async () => {
    const deps = createTestDeps({ PROVIDER_MAX_RETRIES: '0' });
    const app = createApp({
      ...deps,
      languageModelProvider: new FakeLanguageModelProvider('error'),
    });
    await request(app)
      .post('/documents')
      .attach('file', Buffer.from('Recall stores documents.\n'), {
        filename: 'failure.txt',
        contentType: 'text/plain',
      });

    const response = await request(app).post('/ask').send({ question: 'Recall stores documents' });

    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe('ANSWER_GENERATION_FAILED');
    expect(JSON.stringify(response.body)).not.toContain('secret');
  });

  it('returns a safe 422 for invalid generated citations', async () => {
    const deps = createTestDeps({ PROVIDER_MAX_RETRIES: '0' });
    const app = createApp({
      ...deps,
      languageModelProvider: new FakeLanguageModelProvider('invalidCitation'),
    });
    await request(app)
      .post('/documents')
      .attach('file', Buffer.from('Recall stores documents.\n'), {
        filename: 'citations.txt',
        contentType: 'text/plain',
      });

    const response = await request(app).post('/ask').send({ question: 'Recall stores documents' });

    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe('INVALID_GENERATED_ANSWER');
    expect(JSON.stringify(response.body)).not.toContain('not-a-retrieved-chunk');
  });

  it('returns a safe 503 when retrieval storage fails', async () => {
    const { app, deps } = await readyApp();
    (deps.embeddingStore as InMemoryEmbeddingStore).failNextSearch = true;

    const response = await request(app).post('/ask').send({ question: 'Recall stores documents' });

    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe('ANSWER_RETRIEVAL_UNAVAILABLE');
    expect(JSON.stringify(response.body)).not.toContain('Simulated');
  });

  it('documents the ask endpoint in OpenAPI', async () => {
    const { app } = await readyApp();

    const response = await request(app).get('/openapi.json');

    expect(response.status).toBe(200);
    expect(response.body.paths).toHaveProperty('/ask.post');
    expect(response.body.components.schemas).toHaveProperty('AskResponse');
    expect(response.body.paths['/ask'].post.responses['503']).toEqual({
      $ref: '#/components/responses/RetrievalUnavailable',
    });
  });
});
