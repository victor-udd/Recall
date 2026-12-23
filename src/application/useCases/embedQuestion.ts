import { RetrievalError } from '../../domain/errors.js';
import { MAX_QUESTION_LENGTH, SAFE_RETRIEVAL_MESSAGES } from '../../domain/retrieval.js';
import type { EmbeddingProvider } from '../ports/index.js';
import { validateRetrievalConfig, type RetrievalConfig } from './retrievalConfig.js';

export interface EmbeddedQuestion {
  vector: number[];
  model: string;
  dimensions: number;
}

function isTimeout(error: unknown, signal: AbortSignal): boolean {
  return (
    signal.aborted ||
    (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError'))
  );
}

export class EmbedQuestion {
  private readonly config: RetrievalConfig;

  constructor(
    private readonly provider: EmbeddingProvider,
    config: RetrievalConfig,
  ) {
    this.config = validateRetrievalConfig(config);
  }

  async execute(question: string, opts: { signal?: AbortSignal } = {}): Promise<EmbeddedQuestion> {
    if (typeof question !== 'string') {
      throw new RetrievalError('INVALID_QUESTION', SAFE_RETRIEVAL_MESSAGES.INVALID_QUESTION);
    }

    const normalized = question.trim();
    if (normalized.length === 0) {
      throw new RetrievalError('INVALID_QUESTION', SAFE_RETRIEVAL_MESSAGES.INVALID_QUESTION);
    }
    if (normalized.length > MAX_QUESTION_LENGTH) {
      throw new RetrievalError('QUESTION_TOO_LONG', SAFE_RETRIEVAL_MESSAGES.QUESTION_TOO_LONG);
    }
    if (this.provider.dimensions !== this.config.expectedDimensions) {
      throw new RetrievalError(
        'INVALID_EMBEDDING_DIMENSIONS',
        SAFE_RETRIEVAL_MESSAGES.INVALID_EMBEDDING_DIMENSIONS,
      );
    }

    const signal = opts.signal ?? AbortSignal.timeout(this.config.timeoutMs);
    let vectors: number[][];
    try {
      vectors = await this.provider.embed([{ text: normalized, kind: 'query' }], { signal });
    } catch (error) {
      throw new RetrievalError(
        isTimeout(error, signal) ? 'RETRIEVAL_TIMEOUT' : 'RETRIEVAL_PROVIDER_FAILED',
        isTimeout(error, signal)
          ? SAFE_RETRIEVAL_MESSAGES.RETRIEVAL_TIMEOUT
          : SAFE_RETRIEVAL_MESSAGES.RETRIEVAL_PROVIDER_FAILED,
      );
    }

    const vector = vectors?.[0];
    if (
      !Array.isArray(vectors) ||
      vectors.length !== 1 ||
      !Array.isArray(vector) ||
      vector.length !== this.config.expectedDimensions ||
      vector.some((value) => typeof value !== 'number' || !Number.isFinite(value))
    ) {
      throw new RetrievalError(
        'INVALID_EMBEDDING_DIMENSIONS',
        SAFE_RETRIEVAL_MESSAGES.INVALID_EMBEDDING_DIMENSIONS,
      );
    }

    return {
      vector,
      model: this.provider.model,
      dimensions: this.config.expectedDimensions,
    };
  }
}
