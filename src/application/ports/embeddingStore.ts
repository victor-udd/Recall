export interface NewChunkEmbedding {
  ordinal: number;
  content: string;
  metadata: Record<string, unknown>;
  vector: number[];
}

export interface EmbeddingSearchInput {
  vector: number[];
  model: string;
  dimensions: number;
  documentIds?: string[];
  topK: number;
  minSimilarity: number;
}

export interface EmbeddingSearchMatch {
  chunkId: string;
  documentId: string;
  ordinal: number;
  content: string;
  metadata: Record<string, unknown>;
  filename: string;
  similarity: number;
}

export interface EmbeddingSpaceSummary {
  model: string;
  dimensions: number;
  chunkCount: number;
}

export interface EmbeddingStore {
  replaceDocumentEmbeddings(
    documentId: string,
    model: string,
    dimensions: number,
    chunks: NewChunkEmbedding[],
  ): Promise<void>;
  search(input: EmbeddingSearchInput): Promise<EmbeddingSearchMatch[]>;
  getEmbeddingSpaces(): Promise<EmbeddingSpaceSummary[]>;
}
