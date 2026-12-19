import { GoogleGenAI } from '@google/genai';

import { EXPECTED_EMBEDDING_DIMENSIONS } from '../../../domain/retrieval.js';
import type {
  EmbeddingInput,
  EmbeddingProvider,
  ProviderCallOptions,
} from '../../../application/ports/index.js';

export const GEMINI_EMBEDDING_MODEL = 'gemini-embedding-2';

export interface GeminiEmbeddingResponse {
  embeddings?: Array<{ values?: number[] }>;
}

export interface GeminiEmbedContentClient {
  embedContent(params: Record<string, unknown>): Promise<GeminiEmbeddingResponse>;
}

export interface GeminiEmbeddingProviderOptions {
  apiKey: string;
  model?: string;
  dimensions?: number;
  client?: GeminiEmbedContentClient;
}

function createClient(apiKey: string): GeminiEmbedContentClient {
  const genAI = new GoogleGenAI({ apiKey });
  return genAI.models as unknown as GeminiEmbedContentClient;
}

function prefix(input: EmbeddingInput): string {
  if (input.kind === 'query') {
    return `task: question answering | query: ${input.text}`;
  }
  if (input.kind === 'document') {
    return `title: ${input.title ?? 'none'} | text: ${input.text}`;
  }
  throw new Error('Unsupported embedding input kind');
}

export class GeminiEmbeddingProvider implements EmbeddingProvider {
  readonly model: string;
  readonly dimensions: number;

  private readonly client: GeminiEmbedContentClient;

  constructor(options: GeminiEmbeddingProviderOptions) {
    this.model = options.model ?? GEMINI_EMBEDDING_MODEL;
    this.dimensions = options.dimensions ?? EXPECTED_EMBEDDING_DIMENSIONS;
    this.client = options.client ?? createClient(options.apiKey);
  }

  async embed(inputs: EmbeddingInput[], opts: ProviderCallOptions): Promise<number[][]> {
    const vectors: number[][] = [];

    for (const input of inputs) {
      if (opts.signal?.aborted) {
        throw new Error('Gemini embedding request aborted');
      }

      const params: Record<string, unknown> = {
        model: this.model,
        contents: [prefix(input)],
        config: {
          outputDimensionality: this.dimensions,
          abortSignal: opts.signal,
        },
      };

      let response: GeminiEmbeddingResponse;
      try {
        response = await this.client.embedContent(params);
      } catch {
        if (opts.signal?.aborted) {
          throw new Error('Gemini embedding request aborted');
        }
        throw new Error('Gemini embedding request failed');
      }

      const embedding = response?.embeddings?.[0];
      const values = embedding?.values;
      if (
        !Array.isArray(response?.embeddings) ||
        response.embeddings.length !== 1 ||
        !Array.isArray(values) ||
        values.length !== this.dimensions ||
        values.some((value) => typeof value !== 'number' || !Number.isFinite(value))
      ) {
        throw new Error('Gemini embedding provider returned an invalid vector');
      }

      vectors.push(values);
    }

    return vectors;
  }
}
