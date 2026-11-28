import type { ProviderCallOptions } from './embeddingProvider.js';

export interface LanguageModelInput {
  system: string;
  prompt: string;
  maxTokens?: number;
}

export interface LanguageModelOutput {
  text: string;
}

export interface LanguageModelProvider {
  readonly model: string;
  generate(input: LanguageModelInput, opts: ProviderCallOptions): Promise<LanguageModelOutput>;
}
