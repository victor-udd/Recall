import { describe, expect, it } from 'vitest';

import dataset from '../../evals/retrieval-v1.json';
import { MAX_TOP_K } from '../../src/domain/retrieval.js';

describe('retrieval evaluation dataset', () => {
  it('preserves the original examples and adds unanswerable examples', () => {
    expect(dataset.version).toBe('1.1');
    expect(dataset.changelog.length).toBeGreaterThanOrEqual(2);

    const ids = dataset.examples.map((example) => example.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(expect.arrayContaining(['q01', 'q02', 'q03', 'q04', 'q05', 'q06', 'q07', 'q08', 'q09', 'q10']));

    const answerable = dataset.examples.filter((example) => example.relevantSources.length > 0);
    const unanswerable = dataset.examples.filter((example) => example.relevantSources.length === 0);
    expect(answerable.length).toBeGreaterThanOrEqual(15);
    expect(unanswerable.length).toBeGreaterThanOrEqual(5);

    const questions = dataset.examples.map((example) => example.question);
    expect(new Set(questions).size).toBe(questions.length);
  });

  it('defines valid, explicit evaluation configuration', () => {
    expect(dataset.config.topK).toBeGreaterThanOrEqual(1);
    expect(dataset.config.topK).toBeLessThanOrEqual(MAX_TOP_K);
    expect(dataset.config.minSimilarity).toBeGreaterThan(0);
    expect(dataset.config.minSimilarity).toBeLessThanOrEqual(1);
    expect(dataset.config.chunkSizeTokens).toBeGreaterThan(dataset.config.overlapTokens);
    expect(dataset.config.overlapTokens).toBeGreaterThanOrEqual(0);
  });

  it('references excerpts that exist in synthetic source documents', () => {
    const documents = new Map(dataset.documents.map((document) => [document.id, document]));

    for (const example of dataset.examples) {
      expect(example.question.trim().length).toBeGreaterThan(0);

      for (const source of example.relevantSources) {
        const document = documents.get(source.documentId);
        expect(document, `Unknown document ${source.documentId}`).toBeDefined();
        expect(source.headingPath.length).toBeGreaterThan(0);
        expect(document?.content).toContain(source.excerpt);
      }
    }
  });
});
