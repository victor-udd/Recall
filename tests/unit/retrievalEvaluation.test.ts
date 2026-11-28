import { describe, expect, it } from 'vitest';

import {
  round,
  runSignature,
  scoreExample,
  summarizeScores,
  type EvaluationSource,
} from '../../scripts/retrievalEvaluation.js';

const sources: EvaluationSource[] = [
  { documentId: 'doc-a', headingPath: ['A'], excerpt: 'alpha answer' },
  { documentId: 'doc-b', headingPath: ['B'], excerpt: 'beta answer' },
];

describe('retrieval evaluation metrics', () => {
  it('computes recall, precision, and MRR for ranked results', () => {
    const perfect = scoreExample(
      [
        { documentId: 'doc-b', content: 'beta answer here', similarity: 0.9 },
        { documentId: 'doc-a', content: 'alpha answer here', similarity: 0.8 },
        { documentId: 'doc-c', content: 'unrelated', similarity: 0.5 },
      ],
      sources,
    );

    expect(perfect).toMatchObject({
      recallAtK: 1,
      precisionAtK: round(2 / 3),
      reciprocalRank: 1,
      firstRelevantRank: 1,
    });
  });

  it('gives partial credit only for annotated documents found in the ranked results', () => {
    const partial = scoreExample(
      [
        { documentId: 'doc-c', content: 'unrelated', similarity: 0.8 },
        { documentId: 'doc-b', content: 'beta answer here', similarity: 0.7 },
        { documentId: 'doc-d', content: 'another unrelated document', similarity: 0.6 },
      ],
      sources,
    );

    expect(partial).toMatchObject({
      recallAtK: 0.5,
      precisionAtK: round(1 / 3),
      reciprocalRank: 0.5,
      firstRelevantRank: 2,
    });
  });

  it('does not require a chunk to contain the whole annotated excerpt', () => {
    const splitExcerpt = scoreExample(
      [{ documentId: 'doc-a', content: 'only part of the answer', similarity: 0.7 }],
      sources,
    );

    expect(splitExcerpt).toMatchObject({ recallAtK: 0.5, precisionAtK: 1 });
  });

  it('returns zero metrics for empty or irrelevant results', () => {
    expect(scoreExample([], sources)).toMatchObject({
      recallAtK: 0,
      precisionAtK: 0,
      reciprocalRank: 0,
      firstRelevantRank: null,
    });
    expect(
      scoreExample([{ documentId: 'doc-c', content: 'unrelated', similarity: 0.2 }], sources),
    ).toMatchObject({ recallAtK: 0, reciprocalRank: 0 });
  });

  it('averages per-example metrics and produces repeatable signatures', () => {
    const summary = summarizeScores([
      scoreExample([{ documentId: 'doc-a', content: 'alpha answer', similarity: 0.9 }], sources),
      scoreExample([{ documentId: 'doc-c', content: 'unrelated', similarity: 0.1 }], sources),
    ]);
    expect(summary).toEqual({ recallAtK: 0.25, precisionAtK: 0.5, mrr: 0.5 });

    const first = [
      { id: 'q1', ranked: [{ documentId: 'doc-a', ordinal: 0, similarity: 0.51234567 }] },
    ];
    const second = [
      { id: 'q1', ranked: [{ documentId: 'doc-a', ordinal: 0, similarity: 0.51234562 }] },
    ];
    expect(runSignature(first)).toBe(runSignature(second));

    const changed = [
      { id: 'q1', ranked: [{ documentId: 'doc-b', ordinal: 0, similarity: 0.51234567 }] },
    ];
    expect(runSignature(first)).not.toBe(runSignature(changed));
  });
});
