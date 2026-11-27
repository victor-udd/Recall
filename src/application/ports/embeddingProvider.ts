export type EmbeddingInputKind = 'document' | 'query';

export interface EmbeddingInput {
  text: string;
  kind: EmbeddingInputKind;
  title?: string;
}

export interface ProviderCallOptions {
  signal?: AbortSignal;
}

export interface EmbeddingProvider {
  readonly model: string;
  readonly dimensions: number;
  embed(inputs: EmbeddingInput[], opts: ProviderCallOptions): Promise<number[][]>;
}
