import { describe, expect, it } from 'vitest';

import {
  ApproximateChunker,
  chunkMetadata,
  estimateApproxTokens,
} from '../../src/application/services/chunker.js';

describe('ApproximateChunker', () => {
  it('returns no chunks for empty or whitespace-only content', () => {
    const chunker = new ApproximateChunker();

    expect(chunker.chunk('')).toEqual([]);
    expect(chunker.chunk(' \n\t ')).toEqual([]);
  });

  it('keeps short documents in one exact, offset-annotated chunk', () => {
    const text = 'First line.\nSecond line.\nThird line.';
    const chunks = new ApproximateChunker().chunk(text);

    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toMatchObject({
      ordinal: 0,
      content: text,
      charStart: 0,
      charEnd: text.length,
      lineStart: 1,
      lineEnd: 3,
      approxTokens: 6,
      headingPath: [],
    });
    expect(text.slice(chunks[0]?.charStart, chunks[0]?.charEnd)).toBe(chunks[0]?.content);
    expect(chunkMetadata(chunks[0]!)).toMatchObject({
      index: 0,
      charStart: 0,
      lineStart: 1,
      lineEnd: 3,
    });
  });

  it('uses an approximate whitespace token count', () => {
    expect(estimateApproxTokens('one, two; three\nfour')).toBe(4);
  });

  it('avoids splitting a sentence when a boundary is available', () => {
    const text = 'Alpha one two three. Beta four five six. Gamma seven eight nine.';
    const chunks = new ApproximateChunker({ targetTokens: 6, overlapTokens: 2 }).chunk(text);

    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks[0]?.content).toBe('Alpha one two three.');
    expect(chunks[0]?.content).not.toContain('Beta');
  });

  it('keeps deterministic overlap between chunks', () => {
    const text = 'one two three four five six seven eight nine ten.';
    const chunks = new ApproximateChunker({ targetTokens: 5, overlapTokens: 2 }).chunk(text);

    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks[0]?.content).toBe('one two three four five');
    expect(chunks[1]?.content.startsWith('four')).toBe(true);
    expect(chunks[1]?.charStart).toBeLessThan(chunks[0]?.charEnd ?? 0);
    expect(chunks[1]?.charStart).toBeGreaterThan(chunks[0]?.charStart ?? 0);
  });

  it('splits long documents without losing text spans', () => {
    const sentences = Array.from(
      { length: 60 },
      (_, index) => `Sentence ${index + 1} explains a deterministic fact number ${index + 1}.`,
    );
    const text = sentences.join(' ');
    const chunker = new ApproximateChunker({ targetTokens: 8, overlapTokens: 2 });
    const chunks = chunker.chunk(text);

    expect(chunks.length).toBeGreaterThan(5);
    for (const [index, chunk] of chunks.entries()) {
      expect(chunk.ordinal).toBe(index);
      expect(chunk.content).toBe(text.slice(chunk.charStart, chunk.charEnd));
      expect(chunk.approxTokens).toBeLessThanOrEqual(10);
      expect(chunk.content.trim().length).toBeGreaterThan(0);
    }

    for (let index = 1; index < chunks.length; index += 1) {
      expect(chunks[index]?.charStart).toBeGreaterThan(chunks[index - 1]?.charStart ?? 0);
      expect(chunks[index]?.charStart).toBeLessThanOrEqual(chunks[index - 1]?.charEnd ?? 0);
    }
  });

  it('tracks Markdown heading paths and accurate line offsets', () => {
    const text = [
      '# Alpha',
      '',
      'First paragraph under alpha.',
      '',
      '## Beta',
      '',
      'Second paragraph under beta.',
      '',
      '### Gamma',
      '',
      'Third paragraph under gamma.',
    ].join('\n');
    const chunks = new ApproximateChunker({ targetTokens: 6, overlapTokens: 1 }).chunk(text);
    const betaChunk = chunks.find((chunk) => chunk.content.includes('Second paragraph'));
    const gammaChunk = chunks.find((chunk) => chunk.content.includes('Third paragraph'));

    expect(betaChunk?.headingPath).toEqual(['Alpha', 'Beta']);
    expect(gammaChunk?.headingPath).toEqual(['Alpha', 'Beta', 'Gamma']);
    expect(betaChunk?.lineStart).toBe(5);
    expect(betaChunk?.lineEnd).toBeGreaterThanOrEqual(7);

    for (const chunk of chunks) {
      expect(text.slice(chunk.charStart, chunk.charEnd)).toBe(chunk.content);
      expect(chunk.lineStart).toBeGreaterThanOrEqual(1);
      expect(chunk.lineEnd).toBeGreaterThanOrEqual(chunk.lineStart);
    }
  });

  it('rejects invalid chunk configurations', () => {
    expect(() => new ApproximateChunker({ targetTokens: 0 })).toThrow(/targetTokens/);
    expect(
      () => new ApproximateChunker({ targetTokens: 10, overlapTokens: 10 }),
    ).toThrow(/overlapTokens/);
  });
});
