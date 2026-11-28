import { createHash } from 'node:crypto';

import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { createApp } from '../../src/app.js';
import type { EmbeddingInput, EmbeddingProvider, ProviderCallOptions } from '../../src/application/ports/index.js';
import { createTestDeps } from '../helpers/testDeps.js';

class SwitchableEmbeddingProvider implements EmbeddingProvider {
  readonly model = 'test-embedding-768';
  readonly dimensions = 768;
  mode: 'normal' | 'error' = 'normal';

  async embed(inputs: EmbeddingInput[], opts: ProviderCallOptions): Promise<number[][]> {
    if (opts.signal?.aborted) {
      throw new Error('aborted');
    }
    if (this.mode === 'error') {
      throw new Error('API_KEY=secret-must-not-leak');
    }

    return inputs.map(() => Array.from({ length: 768 }, (_, index) => (index === 0 ? 1 : 0)));
  }
}

function attachText(
  req: ReturnType<typeof request>,
  filename: string,
  contentType: string,
  buffer: Buffer,
) {
  return req.post('/documents').attach('file', buffer, { filename, contentType });
}

describe('M2 document routes', () => {
  it('uploads plain text with normalized content and processing status', async () => {
    const app = createApp(createTestDeps());
    const body = 'Hello.\r\nWorld.\r\n';

    const response = await attachText(request(app), 'notes.txt', 'text/plain', Buffer.from(body));

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({
      status: 'READY',
      filename: 'notes.txt',
      mimeType: 'text/plain',
      duplicate: false,
      checksum: createHash('sha256').update('Hello.\nWorld.\n').digest('hex'),
    });
    expect(response.body).not.toHaveProperty('rawText');
    expect(response.body.chunkCount).toBeGreaterThan(0);
    expect(response.headers['x-request-id']).toMatch(/^[A-Za-z0-9._-]+$/);
  });

  it('uploads Markdown files', async () => {
    const app = createApp(createTestDeps());

    const response = await attachText(
      request(app),
      'guide.md',
      'text/markdown',
      Buffer.from('# Guide\n\nRecall ingests Markdown.\n'),
    );

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({ status: 'READY', mimeType: 'text/markdown' });
  });

  it('deduplicates identical uploads by checksum', async () => {
    const app = createApp(createTestDeps());
    const buffer = Buffer.from('The same content every time.\n');

    const first = await attachText(request(app), 'first.txt', 'text/plain', buffer);
    const second = await attachText(request(app), 'second.txt', 'text/plain', buffer);

    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.body.duplicate).toBe(true);
    expect(second.body.id).toBe(first.body.id);
  });

  it('rejects unsupported MIME types and extensions', async () => {
    const app = createApp(createTestDeps());

    const mime = await attachText(
      request(app),
      'notes.txt',
      'application/pdf',
      Buffer.from('not a PDF'),
    );
    const extension = await attachText(
      request(app),
      'notes.md',
      'text/plain',
      Buffer.from('mismatch'),
    );

    expect(mime.status).toBe(415);
    expect(mime.body.error.code).toBe('UNSUPPORTED_MIME_TYPE');
    expect(extension.status).toBe(400);
    expect(extension.body.error.code).toBe('EXTENSION_MISMATCH');
  });

  it('rejects empty, binary, invalid UTF-8, and oversized files', async () => {
    const app = createApp(createTestDeps());
    const smallApp = createApp(createTestDeps({ MAX_UPLOAD_BYTES: '16' }));

    const empty = await attachText(request(app), 'empty.txt', 'text/plain', Buffer.alloc(0));
    const binary = await attachText(
      request(app),
      'binary.txt',
      'text/plain',
      Buffer.from([0x68, 0x00, 0x69]),
    );
    const invalidUtf8 = await attachText(
      request(app),
      'invalid.txt',
      'text/plain',
      Buffer.from([0xff, 0xfe]),
    );
    const oversized = await attachText(
      request(smallApp),
      'large.txt',
      'text/plain',
      Buffer.from('a'.repeat(17)),
    );

    expect(empty.status).toBe(400);
    expect(empty.body.error.code).toBe('EMPTY_DOCUMENT');
    expect(binary.status).toBe(400);
    expect(binary.body.error.code).toBe('BINARY_CONTENT');
    expect(invalidUtf8.status).toBe(400);
    expect(invalidUtf8.body.error.code).toBe('INVALID_UTF8');
    expect(oversized.status).toBe(413);
    expect(oversized.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('requires a file in the file field', async () => {
    const app = createApp(createTestDeps());

    const response = await request(app).post('/documents').field('note', 'value');

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('INVALID_UPLOAD');
  });

  it('validates retry IDs and rejects invalid status transitions', async () => {
    const app = createApp(createTestDeps());
    const uploaded = await attachText(
      request(app),
      'ready.txt',
      'text/plain',
      Buffer.from('Already processed.\n'),
    );

    const malformed = await request(app).post('/documents/not-a-uuid/retry');
    const missing = await request(app).post(
      '/documents/11111111-1111-4111-8111-111111111111/retry',
    );
    const ready = await request(app).post(`/documents/${uploaded.body.id}/retry`);

    expect(malformed.status).toBe(400);
    expect(malformed.body.error.code).toBe('INVALID_DOCUMENT_ID');
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('DOCUMENT_NOT_FOUND');
    expect(ready.status).toBe(409);
    expect(ready.body.error.code).toBe('INVALID_DOCUMENT_STATUS');
  });

  it('retries a failed document without exposing provider secrets', async () => {
    const deps = createTestDeps();
    const provider = new SwitchableEmbeddingProvider();
    provider.mode = 'error';
    const app = createApp({ ...deps, embeddingProvider: provider });
    const uploaded = await attachText(
      request(app),
      'failed.txt',
      'text/plain',
      Buffer.from('Retry me successfully.\n'),
    );

    expect(uploaded.status).toBe(201);
    expect(uploaded.body.status).toBe('FAILED');
    expect(`${uploaded.body.errorMessage}`).not.toContain('secret');

    provider.mode = 'normal';
    const retried = await request(app).post(`/documents/${uploaded.body.id}/retry`);

    expect(retried.status).toBe(200);
    expect(retried.body).toMatchObject({ status: 'READY', chunkCount: 1 });
    expect(`${JSON.stringify(retried.body)}`).not.toContain('secret');
  });

  it('documents the M2 endpoints in OpenAPI', async () => {
    const app = createApp(createTestDeps());

    const response = await request(app).get('/openapi.json');

    expect(response.status).toBe(200);
    expect(response.body.paths).toHaveProperty('/documents.post');
    expect(response.body.paths).toHaveProperty('/documents/{id}/retry.post');
  });
});
