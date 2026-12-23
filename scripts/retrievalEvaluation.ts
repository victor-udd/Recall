export interface EvaluationSource {
  documentId: string;
  headingPath: string[];
  excerpt: string;
}

export interface EvaluationDocument {
  id: string;
  title: string;
  content: string;
}

export interface EvaluationExample {
  id: string;
  question: string;
  relevantSources: EvaluationSource[];
}

export interface RetrievalDataset {
  version: string;
  purpose: string;
  changelog: string[];
  config: {
    topK: number;
    minSimilarity: number;
    chunkSizeTokens: number;
    overlapTokens: number;
  };
  documents: EvaluationDocument[];
  examples: EvaluationExample[];
}

export interface RankedEvaluationResult {
  documentId: string;
  content: string;
  similarity: number;
}

export interface ExampleScore {
  recallAtK: number;
  precisionAtK: number;
  reciprocalRank: number;
  relevantChunksFound: number;
  firstRelevantRank: number | null;
}

export interface RunSignatureRow {
  id: string;
  ranked: Array<{ documentId: string; ordinal: number; similarity: number }>;
}

export function round(value: number, digits = 4): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/**
 * Relevance is judged at the annotated source-document level: a chunk is
 * relevant when it comes from a document listed in `relevantSources`. The
 * excerpt and headingPath remain human-readable evidence for the annotation;
 * they are not exact-match keys because chunk boundaries can split an excerpt.
 * Recall is source-level; precision and MRR are chunk-level.
 */
export function scoreExample(
  ranked: RankedEvaluationResult[],
  relevantSources: EvaluationSource[],
): ExampleScore {
  const relevantDocumentIds = new Set(relevantSources.map((source) => source.documentId));
  const retrievedDocumentIds = new Set(ranked.map((result) => result.documentId));
  const relevantFlags = ranked.map((result) => relevantDocumentIds.has(result.documentId));
  const sourcesFound = new Set(
    relevantSources
      .filter((source) => retrievedDocumentIds.has(source.documentId))
      .map((source) => source.documentId),
  ).size;
  const firstRelevantIndex = relevantFlags.findIndex(Boolean);
  const relevantChunksFound = relevantFlags.filter(Boolean).length;

  return {
    recallAtK:
      relevantSources.length === 0 ? 0 : round(sourcesFound / relevantSources.length),
    precisionAtK: ranked.length === 0 ? 0 : round(relevantChunksFound / ranked.length),
    reciprocalRank: firstRelevantIndex < 0 ? 0 : round(1 / (firstRelevantIndex + 1)),
    relevantChunksFound,
    firstRelevantRank: firstRelevantIndex < 0 ? null : firstRelevantIndex + 1,
  };
}

export function summarizeScores(scores: ExampleScore[]) {
  if (scores.length === 0) {
    return { recallAtK: 0, precisionAtK: 0, mrr: 0 };
  }

  const mean = (select: (score: ExampleScore) => number) =>
    scores.reduce((sum, score) => sum + select(score), 0) / scores.length;

  return {
    recallAtK: round(mean((score) => score.recallAtK)),
    precisionAtK: round(mean((score) => score.precisionAtK)),
    mrr: round(mean((score) => score.reciprocalRank)),
  };
}

export function runSignature(rows: RunSignatureRow[]): string {
  return JSON.stringify(
    rows.map((row) => ({
      id: row.id,
      ranked: row.ranked.map((result) => ({
        documentId: result.documentId,
        ordinal: result.ordinal,
        similarity: round(result.similarity, 6),
      })),
    })),
  );
}
