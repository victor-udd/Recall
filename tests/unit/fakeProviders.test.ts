import { describe, expect, it } from 'vitest';

import { ANSWER_JSON_SCHEMA } from '../../src/domain/answer.js';
import { FakeEmbeddingProvider } from '../../src/infrastructure/providers/embeddings/fakeEmbeddingProvider.js';
import {
  FakeLanguageModelProvider,
  type FakeLanguageModelMode,
} from '../../src/infrastructure/providers/llm/fakeLanguageModelProvider.js';

const responseFormat = { type: 'json' as const, schema: ANSWER_JSON_SCHEMA };
const citedPrompt = [
  '[1] chunkId=chunk-1 | documentId=doc-1 | filename=notes.md | ordinal=0 | similarity=0.42',
  'content: Recall stores documents in PostgreSQL.',
].join('\n');

function structuredInput(prompt = citedPrompt) {
  return { system: 's', prompt, responseFormat };
}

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
  it('returns deterministic structured JSON with a citation derived from the prompt', async () => {
    const provider = new FakeLanguageModelProvider();
    const output = await provider.generate(structuredInput(), {});

    expect(JSON.parse(output.text)).toEqual({
      sufficientContext: true,
      answer: 'This is a deterministic fake answer [1].',
      citations: [
        {
          chunkId: 'chunk-1',
          documentId: 'doc-1',
          filename: 'notes.md',
          ordinal: 0,
        },
      ],
    });
  });

  it('can emit multiple citations for multi-chunk evaluation cases', async () => {
    const prompt = [
      '[1] chunkId=chunk-1 | documentId=doc-1 | filename=one.md | ordinal=0',
      '[2] chunkId=chunk-2 | documentId=doc-2 | filename=two.md | ordinal=0',
    ].join('\n');
    const output = await new FakeLanguageModelProvider('multipleCitations').generate(
      structuredInput(prompt),
      {},
    );

    expect(JSON.parse(output.text).citations).toHaveLength(2);
  });

  it('supports insufficient context and failure outputs', async () => {
    await expect(
      new FakeLanguageModelProvider('insufficient').generate(structuredInput(), {}),
    ).resolves.toEqual({ text: JSON.stringify({ sufficientContext: false, answer: null, citations: [] }) });

    await expect(
      new FakeLanguageModelProvider('error').generate(structuredInput(), {}),
    ).rejects.toThrow(/failure/);
  });

  it.each<FakeLanguageModelMode>(['invalidJson', 'invalidSchema', 'invalidCitation', 'empty'])(
    'emits %s output for validation tests',
    async (mode) => {
      const output = await new FakeLanguageModelProvider(mode).generate(structuredInput(), {});

      expect(typeof output.text).toBe('string');
      expect(output.text.length).toBeGreaterThan(0);
    },
  );

  it('honors an aborted signal during a delayed request', async () => {
    const provider = new FakeLanguageModelProvider({ delayMs: 50 });
    const controller = new AbortController();
    const pending = provider.generate(structuredInput(), { signal: controller.signal });
    controller.abort();

    await expect(pending).rejects.toThrow(/aborted/);
  });
});
