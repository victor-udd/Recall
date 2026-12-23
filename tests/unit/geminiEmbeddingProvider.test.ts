import { describe, expect, it } from 'vitest';

import {
  GEMINI_EMBEDDING_MODEL,
  GeminiEmbeddingProvider,
  type GeminiEmbedContentClient,
  type GeminiEmbeddingResponse,
} from '../../src/infrastructure/providers/embeddings/geminiEmbeddingProvider.js';

class RecordingEmbedContentClient implements GeminiEmbedContentClient {
  calls: Record<string, unknown>[] = [];

  constructor(
    private readonly responses: Array<GeminiEmbeddingResponse | Error> | GeminiEmbeddingResponse | Error,
  ) {}

  async embedContent(params: Record<string, unknown>): Promise<GeminiEmbeddingResponse> {
    this.calls.push(params);
    const response = Array.isArray(this.responses)
      ? this.responses[Math.min(this.calls.length - 1, this.responses.length - 1)]
      : this.responses;
    if (response instanceof Error) {
      throw response;
    }
    return response;
  }
}

function vector(fill = 0): number[] {
  return new Array(768).fill(fill);
}

function providerWith(response: Array<GeminiEmbeddingResponse | Error> | GeminiEmbeddingResponse | Error) {
  const client = new RecordingEmbedContentClient(response);
  return { provider: new GeminiEmbeddingProvider({ apiKey: 'test-key', client }), client };
}

const inputs = [
  { kind: 'document' as const, text: 'Recall stores documents.', title: 'Storage' },
  { kind: 'query' as const, text: 'What does Recall store?' },
];

describe('GeminiEmbeddingProvider', () => {
  it('uses task-instruction prefixes without task types', async () => {
    const { provider, client } = providerWith([
      { embeddings: [{ values: vector(0.1) }] },
      { embeddings: [{ values: vector(0.2) }] },
    ]);
    const controller = new AbortController();

    const vectors = await provider.embed(inputs, { signal: controller.signal });

    expect(provider.model).toBe(GEMINI_EMBEDDING_MODEL);
    expect(provider.dimensions).toBe(768);
    expect(vectors).toHaveLength(2);
    expect(vectors[0]?.[0]).toBe(0.1);
    expect(vectors[1]?.[0]).toBe(0.2);
    expect(client.calls).toHaveLength(2);
    expect(client.calls[0]).toMatchObject({
      model: 'gemini-embedding-2',
      contents: ['title: Storage | text: Recall stores documents.'],
      config: { outputDimensionality: 768, abortSignal: controller.signal },
    });
    expect(client.calls[1]).toMatchObject({
      model: 'gemini-embedding-2',
      contents: ['task: question answering | query: What does Recall store?'],
      config: { outputDimensionality: 768, abortSignal: controller.signal },
    });
    expect(JSON.stringify(client.calls)).not.toContain('taskType');
    expect(JSON.stringify(client.calls)).not.toContain('task_type');
    expect(JSON.stringify(client.calls)).not.toContain('RETRIEVAL_');
  });

  it('uses the none title placeholder for untitled document chunks', async () => {
    const { provider, client } = providerWith({ embeddings: [{ values: vector() }] });

    await provider.embed([{ kind: 'document', text: 'content' }], {});

    expect(client.calls[0]?.contents).toEqual(['title: none | text: content']);
  });

  it.each([
    ['count', { embeddings: [] }],
    ['missing values', { embeddings: [{}] }],
    ['wrong dimensions', { embeddings: [{ values: [1] }] }],
    ['non-finite values', { embeddings: [{ values: vector().fill(Number.NaN) }] }],
  ])('rejects an invalid %s response', async (_label, response) => {
    const { provider } = providerWith(response as GeminiEmbeddingResponse);

    await expect(provider.embed([inputs[0]!], {})).rejects.toThrow(/invalid vector/);
  });

  it('maps SDK failures to a safe provider-neutral error', async () => {
    const { provider } = providerWith(new Error('GEMINI_API_KEY=test-key'));

    await expect(provider.embed([inputs[0]!], {})).rejects.toThrow(/embedding request failed/);
    try {
      await provider.embed([inputs[0]!], {});
    } catch (error) {
      expect((error as Error).message).not.toContain('test-key');
    }
  });
});
