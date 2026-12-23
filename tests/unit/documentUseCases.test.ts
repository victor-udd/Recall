import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import type { EmbeddingProvider, EmbeddingInput, ProviderCallOptions } from '../../src/application/ports/index.js';
import { ApproximateChunker } from '../../src/application/services/chunker.js';
import { ProcessDocument } from '../../src/application/useCases/processDocument.js';
import { UploadDocument } from '../../src/application/useCases/uploadDocument.js';
import {
  DocumentNotFoundError,
  DocumentProcessingFailure,
  InvalidDocumentStatusError,
} from '../../src/domain/errors.js';
import { FakeEmbeddingProvider } from '../../src/infrastructure/providers/embeddings/fakeEmbeddingProvider.js';
import {
  InMemoryDocumentRepository,
  InMemoryEmbeddingStore,
} from '../helpers/inMemoryPersistence.js';

type ProviderMode = 'normal' | 'error' | 'timeout' | 'wrongDimensions';

class ScriptedEmbeddingProvider implements EmbeddingProvider {
  readonly model = 'scripted-embedding-768';
  readonly dimensions = 768;
  calls = 0;
  private readonly normal = new FakeEmbeddingProvider(768, 'scripted-embedding-768');

  constructor(private mode: ProviderMode = 'normal') {}

  setMode(mode: ProviderMode): void {
    this.mode = mode;
  }

  async embed(inputs: EmbeddingInput[], opts: ProviderCallOptions): Promise<number[][]> {
    this.calls += 1;

    if (this.mode === 'error') {
      throw new Error('SECRET provider key leaked internally');
    }

    if (this.mode === 'timeout') {
      await new Promise<never>((_resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error('Provider did not honor abort')),
          1_000,
        );
        opts.signal?.addEventListener(
          'abort',
          () => {
            clearTimeout(timer);
            reject(new Error('Provider aborted'));
          },
          { once: true },
        );
      });
    }

    if (this.mode === 'wrongDimensions') {
      return inputs.map(() => [1, 2]);
    }

    return this.normal.embed(inputs, opts);
  }
}

const dimensions = 768;
const text = [
  '# Overview',
  '',
  'Recall stores documents, chunks, and embeddings in PostgreSQL with pgvector.',
  'Processing uses a deterministic fake embedding provider during automated tests.',
  '',
  '## Details',
  '',
  'Each chunk records character offsets, line offsets, and its Markdown heading path.',
  'Retrieval is deliberately deferred to a later milestone.',
].join('\n');

function checksumFor(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function setup(mode: ProviderMode = 'normal', timeoutMs = 10_000) {
  const documents = new InMemoryDocumentRepository();
  const embeddings = new InMemoryEmbeddingStore(documents);
  const provider = new ScriptedEmbeddingProvider(mode);
  const process = new ProcessDocument(documents, embeddings, {
    chunker: new ApproximateChunker({ targetTokens: 8, overlapTokens: 2 }),
    embeddingProvider: provider,
    batchSize: 2,
    timeoutMs,
    expectedDimensions: dimensions,
  });

  return { documents, embeddings, provider, process };
}

async function insertDocument(
  documents: InMemoryDocumentRepository,
  overrides: Partial<Parameters<InMemoryDocumentRepository['create']>[0]> = {},
) {
  return documents.create({
    filename: 'notes.txt',
    mimeType: 'text/plain',
    sizeBytes: Buffer.byteLength(text, 'utf8'),
    checksum: checksumFor(text),
    rawText: text,
    ...overrides,
  });
}

describe('ProcessDocument', () => {
  it('processes a document and persists 768-dimensional chunk embeddings', async () => {
    const { documents, embeddings, process } = setup();
    const created = await insertDocument(documents);

    const result = await process.execute(created.id);

    expect(result.status).toBe('READY');
    expect(result.processedAt).toBeInstanceOf(Date);
    expect(result.chunkCount).toBeGreaterThan(0);
    expect(result.chunkCount).toBe(embeddings.getChunks(created.id).length);

    for (const chunk of embeddings.getChunks(created.id)) {
      expect(chunk.vector).toHaveLength(768);
      expect(chunk.metadata).toMatchObject({
        index: chunk.ordinal,
        charStart: expect.any(Number),
        charEnd: expect.any(Number),
        lineStart: expect.any(Number),
        lineEnd: expect.any(Number),
      });
    }
  });

  it('rejects missing documents and invalid status transitions', async () => {
    const { documents, embeddings, process } = setup();
    const ready = await insertDocument(documents);
    await documents.update(ready.id, { status: 'READY' });

    await expect(process.execute('11111111-1111-4111-8111-111111111111')).rejects.toBeInstanceOf(
      DocumentNotFoundError,
    );
    await expect(process.execute(ready.id)).rejects.toBeInstanceOf(InvalidDocumentStatusError);
    expect(embeddings.getChunks(ready.id)).toEqual([]);
  });

  it('marks document FAILED without leaking provider errors', async () => {
    const { documents, embeddings, process } = setup('error');
    const created = await insertDocument(documents);

    await expect(process.execute(created.id)).rejects.toMatchObject({
      code: 'EMBEDDING_PROVIDER_FAILED',
      message: 'Embedding provider failed to process the document',
    });

    const failed = await documents.findById(created.id);
    expect(failed).toMatchObject({
      status: 'FAILED',
      errorCode: 'EMBEDDING_PROVIDER_FAILED',
      errorMessage: 'Embedding provider failed to process the document',
      chunkCount: 0,
    });
    expect(`${failed?.errorMessage}`).not.toContain('SECRET');
    expect(embeddings.getChunks(created.id)).toEqual([]);
  });

  it('treats a provider timeout as a safe processing failure', async () => {
    const { documents, process } = setup('timeout', 20);
    const created = await insertDocument(documents);

    await expect(process.execute(created.id)).rejects.toMatchObject({
      code: 'EMBEDDING_TIMEOUT',
    });
    expect((await documents.findById(created.id))?.status).toBe('FAILED');
  });

  it('rejects invalid embedding dimensions before persistence', async () => {
    const { documents, embeddings, process } = setup('wrongDimensions');
    const created = await insertDocument(documents);

    await expect(process.execute(created.id)).rejects.toMatchObject({
      code: 'INVALID_EMBEDDING_DIMENSIONS',
    });
    expect(embeddings.getChunks(created.id)).toEqual([]);
    expect((await documents.findById(created.id))?.status).toBe('FAILED');
  });

  it('marks document FAILED when persistence fails', async () => {
    const { documents, embeddings, process } = setup();
    const created = await insertDocument(documents);
    embeddings.failNextReplace = true;

    await expect(process.execute(created.id)).rejects.toMatchObject({
      code: 'PERSISTENCE_FAILED',
    });
    expect((await documents.findById(created.id))?.status).toBe('FAILED');
  });

  it('retries a failed document and replaces rather than duplicates chunks', async () => {
    const { documents, embeddings, provider, process } = setup('error');
    const created = await insertDocument(documents);

    await expect(process.execute(created.id)).rejects.toBeInstanceOf(DocumentProcessingFailure);
    provider.setMode('normal');

    const retried = await process.execute(created.id, { allowedStatuses: ['FAILED'] });
    expect(retried.status).toBe('READY');
    const count = embeddings.getChunks(created.id).length;
    expect(count).toBeGreaterThan(0);

    const repeated = await process.execute(created.id, { allowedStatuses: ['READY'] });
    expect(repeated.status).toBe('READY');
    expect(repeated.chunkCount).toBe(count);
    expect(embeddings.getChunks(created.id)).toHaveLength(count);
  });

  it('rejects stored content whose checksum does not match', async () => {
    const { documents, process } = setup();
    const created = await insertDocument(documents, { checksum: 'a'.repeat(64) });

    await expect(process.execute(created.id)).rejects.toMatchObject({ code: 'INVALID_DOCUMENT' });
    expect((await documents.findById(created.id))?.status).toBe('FAILED');
  });
});

describe('UploadDocument', () => {
  it('uploads text and Markdown, normalizes line endings, and returns processing status', async () => {
    const { documents, process } = setup();
    const upload = new UploadDocument(documents, process);

    const result = await upload.execute({
      filename: 'notes.md',
      mimeType: 'text/markdown; charset=utf-8',
      buffer: Buffer.from(text.replaceAll('\n', '\r\n'), 'utf8'),
    });

    expect(result.duplicate).toBe(false);
    expect(result.document).toMatchObject({
      status: 'READY',
      checksum: checksumFor(text),
      filename: 'notes.md',
      mimeType: 'text/markdown',
    });
    expect(result.document.rawText).toBe(text);
  });

  it('returns the existing document for duplicate checksums', async () => {
    const { documents, provider, process } = setup();
    const upload = new UploadDocument(documents, process);
    const input = {
      filename: 'first.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from(text, 'utf8'),
    };

    const first = await upload.execute(input);
    const callsAfterFirstUpload = provider.calls;
    const second = await upload.execute({ ...input, filename: 'second.txt' });

    expect(second.duplicate).toBe(true);
    expect(second.document.id).toBe(first.document.id);
    expect(provider.calls).toBe(callsAfterFirstUpload);
  });

  it('returns a failed document with a safe error when processing fails', async () => {
    const { documents, process } = setup('error');
    const upload = new UploadDocument(documents, process);

    const result = await upload.execute({
      filename: 'notes.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from(text, 'utf8'),
    });

    expect(result.document.status).toBe('FAILED');
    expect(result.processingError?.code).toBe('EMBEDDING_PROVIDER_FAILED');
    expect(result.processingError?.message).not.toContain('SECRET');
  });
});
