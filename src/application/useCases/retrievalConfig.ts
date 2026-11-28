import { EXPECTED_EMBEDDING_DIMENSIONS, MAX_TOP_K } from '../../domain/retrieval.js';

export interface RetrievalConfig {
  topK: number;
  minSimilarity: number;
  expectedDimensions: number;
  timeoutMs: number;
}

export function validateRetrievalConfig(config: RetrievalConfig): RetrievalConfig {
  if (!Number.isInteger(config.topK) || config.topK < 1 || config.topK > MAX_TOP_K) {
    throw new Error(`Retrieval topK must be an integer between 1 and ${MAX_TOP_K}`);
  }
  if (
    !Number.isFinite(config.minSimilarity) ||
    config.minSimilarity < 0 ||
    config.minSimilarity > 1
  ) {
    throw new Error('Retrieval minSimilarity must be a number between 0 and 1');
  }
  if (config.expectedDimensions !== EXPECTED_EMBEDDING_DIMENSIONS) {
    throw new Error(`Retrieval expectedDimensions must be ${EXPECTED_EMBEDDING_DIMENSIONS}`);
  }
  if (!Number.isInteger(config.timeoutMs) || config.timeoutMs <= 0) {
    throw new Error('Retrieval timeoutMs must be a positive integer');
  }

  return { ...config };
}
