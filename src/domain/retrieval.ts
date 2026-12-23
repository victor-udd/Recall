export const MAX_QUESTION_LENGTH = 2_000;
export const MAX_TOP_K = 10;
export const DEFAULT_TOP_K = 5;
export const EXPECTED_EMBEDDING_DIMENSIONS = 768;

/**
 * Initial cosine-similarity floor for the deterministic fake provider.
 *
 * The synthetic evaluation set produces roughly 0.12–0.72 cosine similarity for
 * known-relevant question/chunk pairs and 0 for unrelated pairs. A 0.12 floor
 * keeps every known positive example while rejecting zero-overlap chunks. It is
 * deliberately configurable because live embedding models have different score
 * distributions; see `evals/retrieval-v1.json` and the README methodology.
 */
export const DEFAULT_MIN_SIMILARITY = 0.12;

export const SAFE_RETRIEVAL_MESSAGES = {
  INVALID_QUESTION: 'Question must not be empty',
  QUESTION_TOO_LONG: `Question must be at most ${MAX_QUESTION_LENGTH} characters`,
  INVALID_TOP_K: `topK must be an integer between 1 and ${MAX_TOP_K}`,
  RETRIEVAL_PROVIDER_FAILED: 'Question embedding failed',
  RETRIEVAL_TIMEOUT: 'Question embedding timed out',
  INVALID_EMBEDDING_DIMENSIONS: 'Embedding provider returned an invalid vector',
  EMBEDDING_SPACE_MISMATCH: 'Stored embeddings use a different provider; reprocess documents',
  RETRIEVAL_FAILED: 'Retrieval is temporarily unavailable',
} as const;

export interface RetrievedChunk {
  chunkId: string;
  documentId: string;
  filename: string;
  ordinal: number;
  content: string;
  metadata: Record<string, unknown>;
  similarity: number;
}

export interface RetrievalResult {
  question: string;
  sufficientContext: boolean;
  resultCount: number;
  results: RetrievedChunk[];
  topK: number;
  similarityThreshold: number;
}
