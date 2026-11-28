import { describe, expect, it } from 'vitest';

import dataset from '../../evals/retrieval-v1.json';

describe('retrieval evaluation dataset', () => {
  it('contains at least ten synthetic question and source examples', () => {
    expect(dataset.examples.length).toBeGreaterThanOrEqual(10);
    expect(new Set(dataset.examples.map((example) => example.id)).size).toBe(
      dataset.examples.length,
    );
    expect(new Set(dataset.examples.map((example) => example.question)).size).toBe(
      dataset.examples.length,
    );
  });

  it('references excerpts that exist in synthetic source documents', () => {
    const documents = new Map(dataset.documents.map((document) => [document.id, document]));

    for (const example of dataset.examples) {
      expect(example.question.trim().length).toBeGreaterThan(0);
      expect(example.relevantSources.length).toBeGreaterThan(0);

      for (const source of example.relevantSources) {
        const document = documents.get(source.documentId);
        expect(document, `Unknown document ${source.documentId}`).toBeDefined();
        expect(source.headingPath.length).toBeGreaterThan(0);
        expect(document?.content).toContain(source.excerpt);
      }
    }
  });
});
