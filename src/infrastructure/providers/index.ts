import type { Env } from '../../config/env.js';
import type { EmbeddingProvider, LanguageModelProvider } from '../../application/ports/index.js';
import { FakeEmbeddingProvider } from './embeddings/fakeEmbeddingProvider.js';
import { FakeLanguageModelProvider } from './llm/fakeLanguageModelProvider.js';

export interface Providers {
  embeddingProvider: EmbeddingProvider;
  languageModelProvider: LanguageModelProvider;
}

export function createProviders(env: Env): Providers {
  if (env.PROVIDER_MODE === 'fake') {
    return {
      embeddingProvider: new FakeEmbeddingProvider(env.EMBEDDING_DIMENSIONS),
      languageModelProvider: new FakeLanguageModelProvider(),
    };
  }

  throw new Error('Gemini adapters are introduced in M4. Use PROVIDER_MODE=fake for now.');
}
