import { describe, expect, it } from 'vitest';

import { ANSWER_JSON_SCHEMA } from '../../src/domain/answer.js';
import { FakeEmbeddingProvider } from '../../src/infrastructure/providers/embeddings/fakeEmbeddingProvider.js';
import { FakeLanguageModelProvider } from '../../src/infrastructure/providers/llm/fakeLanguageModelProvider.js';

const structuredInput = {
  system: 's',
  prompt: 'p',
  responseFormat: { type: 'json' as const, schema: ANSWER_JSON_SCHEMA },
};

describe('FakeEmbeddingProvider', () => {
  it('returns deterministic 768-dimensional normalized vectors', async () => {
    const provider = new FakeEmbeddingProvider(768);
    const inputs = [
      { kind: 'document' as const, text: "Paris is the capital of France." },
      { kind: 'query' as const, text: 'What is the capital of France?' },
    ];

    const first = await provider.embed(inputs, {});
    const second = await provider.embed(inputs, {});

    expect(first).toEqual(second);
    expect(first).toHaveLength(2);
    for (const vector of first) {
      expect(vector).toHaveLength(768);
      const magnitude = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
      expect(magnitude).toBeCloseTo(1, 6);
    }
  });

  it('honors an aborted signal', async () => {
    const provider = new FakeEmbeddingProvider(768);
    const controller = new AbortController();
    controller.abort();

    await expect(
      provider.embed([{ kind: 'query', text: 'test' }], { signal: controller.signal }),
    ).rejects.toThrow(/aborted/);
  });
});

describe('FakeLanguageModelProvider', () => {
  it('returns a deterministic answer with a citation', async () => {
    const provider = new FakeLanguageModelProvider();
    const output = await provider.generate(structuredInput, {});

    expect(output.text).toContain('[1]');
  });

  it('supports insufficient-context and failure paths', async () => {
    await expect(
      new FakeLanguageModelProvider('insufficient').generate(structuredInput, {}),
    ).resolves.toEqual({ text: 'INSUFFICIENT_CONTEXT' });

    await expect(
      new FakeLanguageModelProvider('error').generate(structuredInput, {}),
    ).rejects.toThrow(/failure/);
  });
});
