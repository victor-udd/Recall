import type { ProviderCallOptions } from './embeddingProvider.js';

export interface StructuredResponseFormat {
  type: 'json';
  schema: Record<string, unknown>;
}

export interface LanguageModelInput {
  system: string;
  prompt: string;
  responseFormat: StructuredResponseFormat;
  maxTokens?: number;
}

export interface LanguageModelOutput {
  text: string;
}

export interface LanguageModelProvider {
  readonly model: string;
  generate(input: LanguageModelInput, opts: ProviderCallOptions): Promise<LanguageModelOutput>;
}
