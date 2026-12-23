import { RetrievalError } from '../../domain/errors.js';
import { MAX_TOP_K, SAFE_RETRIEVAL_MESSAGES, type RetrievalResult } from '../../domain/retrieval.js';
import type {
  EmbeddingSearchMatch,
  EmbeddingSpaceSummary,
  EmbeddingStore,
} from '../ports/index.js';
import { EmbedQuestion } from './embedQuestion.js';
import { validateRetrievalConfig, type RetrievalConfig } from './retrievalConfig.js';

export interface RetrieveDocumentsInput {
  question: string;
  topK?: number;
}

export class RetrieveDocuments {
  private readonly config: RetrievalConfig;

  constructor(
    private readonly embeddings: EmbeddingStore,
    private readonly embedQuestion: EmbedQuestion,
    config: RetrievalConfig,
  ) {
    this.config = validateRetrievalConfig(config);
  }

  async execute(
    input: RetrieveDocumentsInput,
    opts: { signal?: AbortSignal } = {},
  ): Promise<RetrievalResult> {
    const topK = input.topK ?? this.config.topK;
    if (!Number.isInteger(topK) || topK < 1 || topK > MAX_TOP_K) {
      throw new RetrievalError('INVALID_TOP_K', SAFE_RETRIEVAL_MESSAGES.INVALID_TOP_K);
    }

    const embedded = await this.embedQuestion.execute(input.question, { signal: opts.signal });

    let spaces: EmbeddingSpaceSummary[];
    try {
      spaces = await this.embeddings.getEmbeddingSpaces();
    } catch {
      throw new RetrievalError('RETRIEVAL_FAILED', SAFE_RETRIEVAL_MESSAGES.RETRIEVAL_FAILED);
    }
    if (
      spaces.some(
        (space) =>
          space.model !== embedded.model || space.dimensions !== embedded.dimensions,
      )
    ) {
      throw new RetrievalError(
        'EMBEDDING_SPACE_MISMATCH',
        SAFE_RETRIEVAL_MESSAGES.EMBEDDING_SPACE_MISMATCH,
      );
    }

    let matches: EmbeddingSearchMatch[];
    try {
      matches = await this.embeddings.search({
        vector: embedded.vector,
        model: embedded.model,
        dimensions: embedded.dimensions,
        topK,
        minSimilarity: this.config.minSimilarity,
      });
    } catch {
      throw new RetrievalError('RETRIEVAL_FAILED', SAFE_RETRIEVAL_MESSAGES.RETRIEVAL_FAILED);
    }

    const results = matches
      .filter(
        (match) =>
          Number.isFinite(match.similarity) && match.similarity >= this.config.minSimilarity,
      )
      .sort((left, right) => right.similarity - left.similarity)
      .slice(0, topK)
      .map((match) => ({
        chunkId: match.chunkId,
        documentId: match.documentId,
        filename: match.filename,
        ordinal: match.ordinal,
        content: match.content,
        metadata: match.metadata,
        similarity: match.similarity,
      }));

    return {
      question: input.question,
      sufficientContext: results.length > 0,
      resultCount: results.length,
      results,
      topK,
      similarityThreshold: this.config.minSimilarity,
    };
  }
}
