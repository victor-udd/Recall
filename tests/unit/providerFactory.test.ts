import { describe, expect, it } from 'vitest';

import { parseEnv } from '../../src/config/env.js';
import { GEMINI_EMBEDDING_MODEL } from '../../src/infrastructure/providers/embeddings/geminiEmbeddingProvider.js';
import { GEMINI_ANSWER_MODEL } from '../../src/infrastructure/providers/llm/geminiLanguageModelProvider.js';
import { createProviders } from '../../src/infrastructure/providers/index.js';

describe('createProviders', () => {
  it('creates fake providers without credentials', () => {
    const providers = createProviders(parseEnv({ PROVIDER_MODE: 'fake' }));

    expect(providers.embeddingProvider.dimensions).toBe(768);
    expect(providers.languageModelProvider.model).toBe('fake-language-model');
  });

  it('creates Gemini adapters for both embeddings and answers', () => {
    const providers = createProviders(
      parseEnv({ PROVIDER_MODE: 'gemini', GEMINI_API_KEY: 'test-key' }),
    );

    expect(providers.embeddingProvider.model).toBe(GEMINI_EMBEDDING_MODEL);
    expect(providers.embeddingProvider.dimensions).toBe(768);
    expect(providers.languageModelProvider.model).toBe(GEMINI_ANSWER_MODEL);
  });

  it('passes configured Gemini model names to providers', () => {
    const providers = createProviders(
      parseEnv({
        PROVIDER_MODE: 'gemini',
        GEMINI_API_KEY: 'test-key',
        EMBEDDING_MODEL: 'custom-embedding-model',
        LLM_MODEL: 'custom-llm-model',
      }),
    );

    expect(providers.embeddingProvider.model).toBe('custom-embedding-model');
    expect(providers.languageModelProvider.model).toBe('custom-llm-model');
  });

  it('fails safely when Gemini mode has no API key', () => {
    const env = parseEnv({ PROVIDER_MODE: 'fake' });
    const withoutKey = { ...env, PROVIDER_MODE: 'gemini' as const, GEMINI_API_KEY: undefined };

    expect(() => createProviders(withoutKey)).toThrow(/GEMINI_API_KEY is required/);
  });
});
