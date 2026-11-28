import { describe, expect, it } from 'vitest';

import {
  GEMINI_EMBEDDING_MODEL,
  GeminiEmbeddingProvider,
  type GeminiEmbedContentClient,
  type GeminiEmbeddingResponse,
} from '../../src/infrastructure/providers/embeddings/geminiEmbeddingProvider.js';

class RecordingEmbedContentClient implements GeminiEmbedContentClient {
  lastParams?: Record<string, unknown>;

  constructor(private readonly response: GeminiEmbeddingResponse | Error) {}

  async embedContent(params: Record<string, unknown>): Promise<GeminiEmbeddingResponse> {
    this.lastParams = params;
    if (this.response instanceof Error) {
      throw this.response;
    }
    return this.response;
  }
}

function vector(fill = 0): number[] {
  return new Array(768).fill(fill);
}

function providerWith(response: GeminiEmbeddingResponse | Error) {
  const client = new RecordingEmbedContentClient(response);
  return { provider: new GeminiEmbeddingProvider({ apiKey: 'test-key', client }), client };
}

const inputs = [
  { kind: 'document' as const, text: 'Recall stores documents.', title: 'Storage' },
  { kind: 'query' as const, text: 'What does Recall store?' },
];

describe('GeminiEmbeddingProvider', () => {
  it('uses task-instruction prefixes without task types', async () => {
    const { provider, client } = providerWith({
      embeddings: [{ values: vector(0.1) }, { values: vector(0.2) }],
    });
    const controller = new AbortController();

    const vectors = await provider.embed(inputs, { signal: controller.signal });

    expect(provider.model).toBe(GEMINI_EMBEDDING_MODEL);
    expect(provider.dimensions).toBe(768);
    expect(vectors).toHaveLength(2);
    expect(client.lastParams).toMatchObject({
      model: 'gemini-embedding-2',
      contents: [
        'title: Storage | text: Recall stores documents.',
        'task: question answering | query: What does Recall store?',
      ],
      config: {
        outputDimensionality: 768,
        abortSignal: controller.signal,
      },
    });
    expect(JSON.stringify(client.lastParams)).not.toContain('taskType');
    expect(JSON.stringify(client.lastParams)).not.toContain('task_type');
    expect(JSON.stringify(client.lastParams)).not.toContain('RETRIEVAL_');
  });

  it('uses the none title placeholder for untitled document chunks', async () => {
    const { provider, client } = providerWith({ embeddings: [{ values: vector() }] });

    await provider.embed([{ kind: 'document', text: 'content' }], {});

    expect(client.lastParams?.contents).toEqual(['title: none | text: content']);
  });

  it.each([
    ['count', { embeddings: [] }],
    ['missing values', { embeddings: [{}, {}] }],
    ['wrong dimensions', { embeddings: [{ values: [1] }, { values: vector() }] }],
    ['non-finite values', { embeddings: [{ values: vector().fill(Number.NaN) }, { values: vector() }] }],
  ])('rejects an invalid %s response', async (_label, response) => {
    const { provider } = providerWith(response as GeminiEmbeddingResponse);

    await expect(provider.embed(inputs, {})).rejects.toThrow(/invalid vector/);
  });

  it('maps SDK failures to a safe provider-neutral error', async () => {
    const { provider } = providerWith(new Error('GEMINI_API_KEY=test-key'));

    await expect(provider.embed(inputs, {})).rejects.toThrow(/embedding request failed/);
    try {
      await provider.embed(inputs, {});
    } catch (error) {
      expect((error as Error).message).not.toContain('test-key');
    }
  });
});
