import { describe, expect, it } from 'vitest';

import type {
  EmbeddingInput,
  EmbeddingProvider,
  LanguageModelInput,
  LanguageModelOutput,
  LanguageModelProvider,
  ProviderCallOptions,
} from '../../src/application/ports/index.js';
import { EmbedQuestion, GenerateAnswer, RetrieveDocuments } from '../../src/application/useCases/index.js';
import { AnswerGenerationError } from '../../src/domain/errors.js';
import { FakeEmbeddingProvider } from '../../src/infrastructure/providers/embeddings/fakeEmbeddingProvider.js';
import {
  FakeLanguageModelProvider,
  type FakeLanguageModelMode,
} from '../../src/infrastructure/providers/llm/fakeLanguageModelProvider.js';
import {
  InMemoryDocumentRepository,
  InMemoryEmbeddingStore,
} from '../helpers/inMemoryPersistence.js';

const dimensions = 768;
const retrievalConfig = {
  topK: 5,
  minSimilarity: 0.05,
  expectedDimensions: dimensions,
  timeoutMs: 1_000,
};
const answerConfig = {
  maxOutputTokens: 512,
  maxRetries: 0,
  retryBaseDelayMs: 0,
  timeoutMs: 1_000,
};

type Step = FakeLanguageModelMode | 'error';

class SequenceLanguageModelProvider implements LanguageModelProvider {
  readonly model = 'sequence-language-model';
  calls = 0;

  constructor(private readonly steps: readonly Step[]) {}

  async generate(input: LanguageModelInput, opts: ProviderCallOptions): Promise<LanguageModelOutput> {
    const step = this.steps[Math.min(this.calls, this.steps.length - 1)] ?? 'normal';
    this.calls += 1;

    if (step === 'error') {
      throw new Error('GEMINI_API_KEY=secret-must-not-leak');
    }

    return new FakeLanguageModelProvider(step).generate(input, opts);
  }
}

class FailingEmbeddingProvider implements EmbeddingProvider {
  readonly model = 'fake-embedding-768';
  readonly dimensions = dimensions;

  async embed(_inputs: EmbeddingInput[], _opts: ProviderCallOptions): Promise<number[][]> {
    throw new Error('GEMINI_API_KEY=secret-must-not-leak');
  }
}

async function readyDeps(
  languageModel: LanguageModelProvider = new FakeLanguageModelProvider(),
  overrides: Partial<typeof answerConfig> = {},
  retrievalEmbeddingProvider: EmbeddingProvider = new FakeEmbeddingProvider(),
) {
  const embeddingProvider = new FakeEmbeddingProvider();
  const documents = new InMemoryDocumentRepository();
  const embeddingStore = new InMemoryEmbeddingStore(documents);
  const document = await documents.create({
    filename: 'notes.md',
    mimeType: 'text/markdown',
    sizeBytes: 52,
    checksum: 'b'.repeat(64),
    rawText: 'Recall stores documents and chunks in PostgreSQL.',
  });
  await documents.update(document.id, { status: 'READY' });

  const chunks = [
    {
      ordinal: 0,
      content: 'Recall stores documents and chunks in PostgreSQL.',
      metadata: { index: 0 },
    },
  ];
  const vectors = await embeddingProvider.embed(
    chunks.map((chunk) => ({ text: chunk.content, kind: 'document' as const })),
    {},
  );
  await embeddingStore.replaceDocumentEmbeddings(
    document.id,
    embeddingProvider.model,
    dimensions,
    chunks.map((chunk, index) => ({ ...chunk, vector: vectors[index] })),
  );

  const retrieve = new RetrieveDocuments(
    embeddingStore,
    new EmbedQuestion(retrievalEmbeddingProvider, retrievalConfig),
    retrievalConfig,
  );
  const generate = new GenerateAnswer(retrieve, languageModel, { ...answerConfig, ...overrides });

  return { generate, embeddingStore, document };
}

describe('GenerateAnswer', () => {
  it('returns a validated answer with citations from retrieved chunks', async () => {
    const { generate } = await readyDeps();

    const result = await generate.execute({ question: 'Recall stores documents' });

    expect(result.sufficientContext).toBe(true);
    expect(result.answer).toContain('deterministic fake answer');
    expect(result.citations).toHaveLength(1);
    expect(result.citations[0]).toMatchObject({
      filename: 'notes.md',
      ordinal: 0,
    });
    expect(Object.keys(result).sort()).toEqual([
      'answer',
      'citations',
      'question',
      'sufficientContext',
    ]);
  });

  it('does not call the language model when retrieval finds no context', async () => {
    const languageModel = new SequenceLanguageModelProvider([]);
    const { generate } = await readyDeps(languageModel, {}, new FakeEmbeddingProvider());

    const result = await generate.execute({ question: 'zzzz nonexistent vocabulary' });

    expect(result).toEqual({
      question: 'zzzz nonexistent vocabulary',
      sufficientContext: false,
      answer: null,
      citations: [],
    });
    expect(languageModel.calls).toBe(0);
  });

  it('retries malformed output and succeeds when a later attempt is valid', async () => {
    const languageModel = new SequenceLanguageModelProvider(['invalidJson', 'normal']);
    const { generate } = await readyDeps(languageModel, { maxRetries: 1 });

    const result = await generate.execute({ question: 'Recall stores documents' });

    expect(result.sufficientContext).toBe(true);
    expect(languageModel.calls).toBe(2);
  });

  it('rejects invalid citations after validation', async () => {
    const { generate } = await readyDeps(new FakeLanguageModelProvider('invalidCitation'));

    await expect(generate.execute({ question: 'Recall stores documents' })).rejects.toMatchObject({
      code: 'INVALID_GENERATED_ANSWER',
    });
  });

  it('returns a safe failure after retry exhaustion and hides provider details', async () => {
    const languageModel = new SequenceLanguageModelProvider(['error', 'error']);
    const { generate } = await readyDeps(languageModel, { maxRetries: 1 });

    try {
      await generate.execute({ question: 'Recall stores documents' });
      throw new Error('Expected answer generation to fail');
    } catch (error) {
      expect(error).toBeInstanceOf(AnswerGenerationError);
      expect(error).toMatchObject({ code: 'ANSWER_GENERATION_FAILED' });
      expect((error as Error).message).not.toContain('secret');
      expect(languageModel.calls).toBe(2);
    }
  });

  it('uses an explicit signal instead of the configured timeout', async () => {
    const controller = new AbortController();
    const { generate } = await readyDeps(
      new FakeLanguageModelProvider({ delayMs: 40 }),
      { timeoutMs: 5 },
    );

    const result = await generate.execute(
      { question: 'Recall stores documents' },
      { signal: controller.signal },
    );

    expect(result.sufficientContext).toBe(true);
  });

  it('covers backoff waits with the overall deadline', async () => {
    const languageModel = new SequenceLanguageModelProvider(['error']);
    const { generate } = await readyDeps(languageModel, {
      maxRetries: 5,
      retryBaseDelayMs: 50,
      timeoutMs: 80,
    });

    await expect(generate.execute({ question: 'Recall stores documents' })).rejects.toMatchObject({
      code: 'ANSWER_TIMEOUT',
    });
    expect(languageModel.calls).toBeLessThanOrEqual(2);
  });

  it('maps retrieval failures to a safe 503-mapped error', async () => {
    const languageModel = new SequenceLanguageModelProvider([]);
    const { generate, embeddingStore } = await readyDeps(languageModel);
    embeddingStore.failNextSearch = true;

    try {
      await generate.execute({ question: 'Recall stores documents' });
      throw new Error('Expected retrieval to fail');
    } catch (error) {
      expect(error).toMatchObject({ code: 'ANSWER_RETRIEVAL_UNAVAILABLE' });
      expect((error as Error).message).not.toContain('Simulated');
      expect(languageModel.calls).toBe(0);
    }
  });

  it('maps embedding provider failures to the safe retrieval error', async () => {
    const languageModel = new SequenceLanguageModelProvider([]);
    const { generate } = await readyDeps(languageModel, {}, new FailingEmbeddingProvider());

    try {
      await generate.execute({ question: 'Recall stores documents' });
      throw new Error('Expected retrieval to fail');
    } catch (error) {
      expect(error).toMatchObject({ code: 'ANSWER_RETRIEVAL_UNAVAILABLE' });
      expect((error as Error).message).not.toContain('secret');
      expect(languageModel.calls).toBe(0);
    }
  });

  it('honors an already aborted signal without calling providers', async () => {
    const languageModel = new SequenceLanguageModelProvider([]);
    const { generate } = await readyDeps(languageModel);
    const controller = new AbortController();
    controller.abort();

    await expect(
      generate.execute({ question: 'Recall stores documents' }, { signal: controller.signal }),
    ).rejects.toMatchObject({ code: 'ANSWER_TIMEOUT' });
    expect(languageModel.calls).toBe(0);
  });
});
