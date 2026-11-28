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
  readonly model = GEMINI_EMBEDDING_MODEL;
  readonly dimensions = EXPECTED_EMBEDDING_DIMENSIONS;

  private readonly client: GeminiEmbedContentClient;

  constructor(options: GeminiEmbeddingProviderOptions) {
    this.client = options.client ?? createClient(options.apiKey);
  }

  async embed(inputs: EmbeddingInput[], opts: ProviderCallOptions): Promise<number[][]> {
    const contents = inputs.map(prefix);
    const params: Record<string, unknown> = {
      model: this.model,
      contents,
      config: {
        outputDimensionality: this.dimensions,
        abortSignal: opts.signal,
      },
    };

    let response: GeminiEmbeddingResponse;
    try {
      response = await this.client.embedContent(params);
    } catch {
      throw new Error('Gemini embedding request failed');
    }

    const embeddings = response?.embeddings;
    if (!Array.isArray(embeddings) || embeddings.length !== inputs.length) {
      throw new Error('Gemini embedding provider returned an invalid vector count');
    }

    return embeddings.map((embedding) => {
      const values = embedding?.values;
      if (
        !Array.isArray(values) ||
        values.length !== this.dimensions ||
        values.some((value) => typeof value !== 'number' || !Number.isFinite(value))
      ) {
        throw new Error('Gemini embedding provider returned an invalid vector');
      }
      return values;
    });
  }
}
