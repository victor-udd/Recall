import { describe, expect, it } from 'vitest';

import type { EmbeddingInput, EmbeddingProvider, ProviderCallOptions } from '../../src/application/ports/index.js';
import { EmbedQuestion, RetrieveDocuments } from '../../src/application/useCases/index.js';
import { RetrievalError } from '../../src/domain/errors.js';
import { MAX_QUESTION_LENGTH, MAX_TOP_K } from '../../src/domain/retrieval.js';
import { FakeEmbeddingProvider } from '../../src/infrastructure/providers/embeddings/fakeEmbeddingProvider.js';
import {
  InMemoryDocumentRepository,
  InMemoryEmbeddingStore,
} from '../helpers/inMemoryPersistence.js';

const dimensions = 768;
const model = 'test-embedding-768';
const config = {
  topK: 5,
  minSimilarity: 0.5,
  expectedDimensions: dimensions,
  timeoutMs: 1_000,
};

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

type ProviderMode = 'normal' | 'error' | 'timeout' | 'wrong-count' | 'wrong-dimensions';

class ScriptedEmbeddingProvider implements EmbeddingProvider {
  readonly model = model;
  readonly dimensions: number;

  constructor(
    readonly mode: ProviderMode = 'normal',
    private readonly vector: number[] = unitVector(0),
    declaredDimensions = dimensions,
  ) {
    this.dimensions = declaredDimensions;
  }

  async embed(inputs: EmbeddingInput[], opts: ProviderCallOptions): Promise<number[][]> {
    if (this.mode === 'timeout') {
      await new Promise<void>((resolve) => opts.signal?.addEventListener('abort', () => resolve()));
      throw new Error('aborted after timeout');
    }
    if (this.mode === 'error') {
      throw new Error('GEMINI_API_KEY=secret-must-not-leak');
    }
    if (this.mode === 'wrong-count') {
      return [];
    }
    if (this.mode === 'wrong-dimensions') {
      return [new Array(12).fill(0)];
    }
    return inputs.map(() => [...this.vector]);
  }
}

async function readyStore() {
  const documents = new InMemoryDocumentRepository();
  const embeddings = new InMemoryEmbeddingStore(documents);
  const document = await documents.create({
    filename: 'notes.md',
    mimeType: 'text/markdown',
    sizeBytes: 20,
    checksum: 'a'.repeat(64),
    rawText: '# Notes\n\nUseful text.',
  });
  await documents.update(document.id, { status: 'READY' });
  await embeddings.replaceDocumentEmbeddings(document.id, model, dimensions, [
    {
      ordinal: 0,
      content: 'alpha',
      metadata: { headingPath: ['Notes'], index: 0 },
      vector: unitVector(0),
    },
    {
      ordinal: 1,
      content: 'beta',
      metadata: { headingPath: ['Notes'], index: 1 },
      vector: mixedVector(1, 1),
    },
    {
      ordinal: 2,
      content: 'gamma',
      metadata: { headingPath: ['Notes'], index: 2 },
      vector: unitVector(1),
    },
  ]);
  return { documents, embeddings, document };
}

describe('EmbedQuestion', () => {
  it('embeds a non-empty question with the fake provider', async () => {
    const provider = new FakeEmbeddingProvider();
    const embedQuestion = new EmbedQuestion(provider, config);

    const embedded = await embedQuestion.execute('  How does retrieval work?  ');

    expect(embedded.model).toBe(provider.model);
    expect(embedded.dimensions).toBe(dimensions);
    expect(embedded.vector).toHaveLength(dimensions);
    expect(embedded.vector.some((value) => !Number.isFinite(value))).toBe(false);
  });

  it('rejects empty and oversized questions', async () => {
    const embedQuestion = new EmbedQuestion(new FakeEmbeddingProvider(), config);

    await expect(embedQuestion.execute('   ')).rejects.toMatchObject({
      code: 'INVALID_QUESTION',
    });
    await expect(embedQuestion.execute('a'.repeat(MAX_QUESTION_LENGTH + 1))).rejects.toMatchObject({
      code: 'QUESTION_TOO_LONG',
    });
  });

  it('rejects invalid provider dimensions and vector shapes', async () => {
    const declaredWrong = new EmbedQuestion(
      new ScriptedEmbeddingProvider('normal', unitVector(0), 12),
      config,
    );
    const wrongLength = new EmbedQuestion(
      new ScriptedEmbeddingProvider('wrong-dimensions'),
      config,
    );
    const wrongCount = new EmbedQuestion(new ScriptedEmbeddingProvider('wrong-count'), config);

    await expect(declaredWrong.execute('test')).rejects.toMatchObject({
      code: 'INVALID_EMBEDDING_DIMENSIONS',
    });
    await expect(wrongLength.execute('test')).rejects.toMatchObject({
      code: 'INVALID_EMBEDDING_DIMENSIONS',
    });
    await expect(wrongCount.execute('test')).rejects.toMatchObject({
      code: 'INVALID_EMBEDDING_DIMENSIONS',
    });
  });

  it('returns safe errors for provider failures and timeouts', async () => {
    const failing = new EmbedQuestion(new ScriptedEmbeddingProvider('error'), config);
    const timingOut = new EmbedQuestion(new ScriptedEmbeddingProvider('timeout'), {
      ...config,
      timeoutMs: 5,
    });

    await expect(failing.execute('test')).rejects.toMatchObject({
      code: 'RETRIEVAL_PROVIDER_FAILED',
    });
    await expect(timingOut.execute('test')).rejects.toMatchObject({
      code: 'RETRIEVAL_TIMEOUT',
    });

    try {
      await failing.execute('test');
    } catch (error) {
      expect(error).toBeInstanceOf(RetrievalError);
      expect((error as Error).message).not.toContain('secret');
    }
  });
});

describe('RetrieveDocuments', () => {
  it('returns ranked results with metadata and similarity scores', async () => {
    const { embeddings, document } = await readyStore();
    const retrieve = new RetrieveDocuments(
      embeddings,
      new EmbedQuestion(new ScriptedEmbeddingProvider(), config),
      config,
    );

    const result = await retrieve.execute({ question: 'alpha?' });

    expect(result).toMatchObject({
      question: 'alpha?',
      sufficientContext: true,
      resultCount: 2,
      topK: 5,
      similarityThreshold: 0.5,
    });
    expect(result.results.map((match) => match.ordinal)).toEqual([0, 1]);
    expect(result.results[0]?.similarity).toBeCloseTo(1, 6);
    expect(result.results[1]?.similarity).toBeCloseTo(Math.SQRT1_2, 6);
    expect(result.results[0]).toMatchObject({
      documentId: document.id,
      filename: 'notes.md',
      content: 'alpha',
      metadata: { headingPath: ['Notes'], index: 0 },
    });
  });

  it('fails closed when READY chunks use a different embedding space', async () => {
    const { documents, embeddings } = await readyStore();
    const foreign = await documents.create({
      filename: 'foreign.md',
      mimeType: 'text/markdown',
      sizeBytes: 8,
      checksum: 'c'.repeat(64),
      rawText: 'foreign',
    });
    await documents.update(foreign.id, { status: 'READY' });
    await embeddings.replaceDocumentEmbeddings(foreign.id, 'other-embedding-768', dimensions, [
      { ordinal: 0, content: 'foreign', metadata: {}, vector: unitVector(0) },
    ]);

    const retrieve = new RetrieveDocuments(
      embeddings,
      new EmbedQuestion(new ScriptedEmbeddingProvider(), config),
      config,
    );

    await expect(retrieve.execute({ question: 'alpha?' })).rejects.toMatchObject({
      code: 'EMBEDDING_SPACE_MISMATCH',
    });
  });

  it('returns empty results when no chunk clears the threshold', async () => {
    const { embeddings } = await readyStore();
    const retrieve = new RetrieveDocuments(
      embeddings,
      new EmbedQuestion(new ScriptedEmbeddingProvider('normal', unitVector(2)), config),
      config,
    );

    const result = await retrieve.execute({ question: 'unrelated?' });

    expect(result.sufficientContext).toBe(false);
    expect(result.results).toEqual([]);
    expect(result.resultCount).toBe(0);
  });

  it('applies topK from the request and rejects invalid values', async () => {
    const { embeddings } = await readyStore();
    const retrieve = new RetrieveDocuments(
      embeddings,
      new EmbedQuestion(new ScriptedEmbeddingProvider(), config),
      config,
    );

    const limited = await retrieve.execute({ question: 'alpha?', topK: 1 });

    expect(limited.results).toHaveLength(1);
    await expect(retrieve.execute({ question: 'alpha?', topK: 0 })).rejects.toMatchObject({
      code: 'INVALID_TOP_K',
    });
    await expect(
      retrieve.execute({ question: 'alpha?', topK: MAX_TOP_K + 1 }),
    ).rejects.toMatchObject({ code: 'INVALID_TOP_K' });
  });

  it('propagates safe provider errors and hides database failures', async () => {
    const { embeddings } = await readyStore();
    const failing = new RetrieveDocuments(
      embeddings,
      new EmbedQuestion(new ScriptedEmbeddingProvider('error'), config),
      config,
    );
    const brokenStore = new RetrieveDocuments(
      embeddings,
      new EmbedQuestion(new ScriptedEmbeddingProvider(), config),
      config,
    );
    embeddings.failNextSearch = true;

    await expect(failing.execute({ question: 'test' })).rejects.toMatchObject({
      code: 'RETRIEVAL_PROVIDER_FAILED',
    });

    try {
      await brokenStore.execute({ question: 'test' });
      throw new Error('Expected retrieval to fail');
    } catch (error) {
      expect(error).toMatchObject({ code: 'RETRIEVAL_FAILED' });
      expect((error as Error).message).not.toContain('Simulated');
    }
  });

  it('rejects invalid retrieval configuration', () => {
    const { embeddings } = readyStoreSync();
    const embedQuestion = new EmbedQuestion(new FakeEmbeddingProvider(), config);

    expect(
      () => new RetrieveDocuments(embeddings, embedQuestion, { ...config, topK: 0 }),
    ).toThrow(/topK/);
    expect(
      () => new RetrieveDocuments(embeddings, embedQuestion, { ...config, minSimilarity: 1.1 }),
    ).toThrow(/minSimilarity/);
    expect(
      () => new RetrieveDocuments(embeddings, embedQuestion, { ...config, timeoutMs: 0 }),
    ).toThrow(/timeoutMs/);
    expect(
      () => new RetrieveDocuments(embeddings, embedQuestion, { ...config, expectedDimensions: 10 }),
    ).toThrow(/expectedDimensions/);
  });
});

function readyStoreSync() {
  const documents = new InMemoryDocumentRepository();
  return { embeddings: new InMemoryEmbeddingStore(documents) };
}
