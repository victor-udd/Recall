import type { Env } from '../../config/env.js';
import type { EmbeddingProvider, LanguageModelProvider } from '../../application/ports/index.js';
import { FakeEmbeddingProvider } from './embeddings/fakeEmbeddingProvider.js';
import { GeminiEmbeddingProvider } from './embeddings/geminiEmbeddingProvider.js';
import { FakeLanguageModelProvider } from './llm/fakeLanguageModelProvider.js';
import { GeminiLanguageModelProvider } from './llm/geminiLanguageModelProvider.js';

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

  if (!env.GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY is required when PROVIDER_MODE=gemini');
  }

  return {
    embeddingProvider: new GeminiEmbeddingProvider({
      apiKey: env.GEMINI_API_KEY,
      model: env.EMBEDDING_MODEL,
      dimensions: env.EMBEDDING_DIMENSIONS,
    }),
    languageModelProvider: new GeminiLanguageModelProvider({
      apiKey: env.GEMINI_API_KEY,
      model: env.LLM_MODEL,
    }),
  };
}
