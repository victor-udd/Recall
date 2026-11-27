import type { Env } from '../../config/env';
import type { EmbeddingProvider, LanguageModelProvider } from '../../application/ports';
import { FakeEmbeddingProvider } from './embeddings/fakeEmbeddingProvider';
import { FakeLanguageModelProvider } from './llm/fakeLanguageModelProvider';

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
