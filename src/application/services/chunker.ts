export interface ChunkConfig {
  targetTokens: number;
  overlapTokens: number;
}

export interface DocumentChunk {
  ordinal: number;
  content: string;
  charStart: number;
  charEnd: number;
  lineStart: number;
  lineEnd: number;
  headingPath: string[];
  approxTokens: number;
}

export interface ChunkingService {
  readonly config: ChunkConfig;
  chunk(text: string): DocumentChunk[];
}

interface ApproxToken {
  start: number;
  end: number;
}

const HEADING_PATTERN = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/;
const SENTENCE_END_PATTERN = /[.!?]+["')\]]?(?=\s|$)/gu;

function approximateTokens(text: string): ApproxToken[] {
  return Array.from(text.matchAll(/\S+/gu), (match) => ({
    start: match.index ?? 0,
    end: (match.index ?? 0) + match[0].length,
  }));
}

function lineStartsFor(text: string): number[] {
  const starts = [0];
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === '\n') {
      starts.push(index + 1);
    }
  }
  return starts;
}

function lineCountFor(text: string, lineStarts: number[]): number {
  return text.endsWith('\n') ? lineStarts.length - 1 : lineStarts.length;
}

function lineNumberAt(lineStarts: number[], lineCount: number, offset: number): number {
  let low = 0;
  let high = lineStarts.length - 1;
  let result = 0;

  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    if (lineStarts[middle] <= offset) {
      result = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }

  return Math.min(result + 1, Math.max(1, lineCount));
}

function headingPathsByLine(
  text: string,
  lineStarts: number[],
  lineCount: number,
): { paths: string[][]; headingStarts: Set<number> } {
  const paths: string[][] = [];
  const headingStarts = new Set<number>();
  const headingStack: Array<string | undefined> = [];

  for (let lineIndex = 0; lineIndex < lineCount; lineIndex += 1) {
    const start = lineStarts[lineIndex] ?? 0;
    const end = lineStarts[lineIndex + 1] !== undefined ? lineStarts[lineIndex + 1] - 1 : text.length;
    const match = text.slice(start, end).match(HEADING_PATTERN);

    if (match) {
      headingStarts.add(start);
      const level = (match[1]?.length ?? 1) - 1;
      headingStack.length = level + 1;
      headingStack[level] = match[2]?.trim() ?? '';
    }

    paths.push(headingStack.filter((value): value is string => Boolean(value)).slice());
  }

  return { paths, headingStarts };
}

function safeOffsetsFor(text: string, tokens: ApproxToken[], headingStarts: Set<number>) {
  const ends = new Set<number>([text.length, ...headingStarts]);
  const starts = new Set<number>([0, ...headingStarts]);

  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === '\n') {
      ends.add(index);
      const next = tokens.find((token) => token.start >= index + 1);
      if (next) {
        starts.add(next.start);
      }
    }
  }

  for (const match of text.matchAll(SENTENCE_END_PATTERN)) {
    const end = (match.index ?? 0) + match[0].length;
    ends.add(end);
    const next = tokens.find((token) => token.start >= end);
    if (next) {
      starts.add(next.start);
    }
  }

  return { ends, starts };
}

function firstTokenEndingAfter(tokens: ApproxToken[], offset: number): number {
  let low = 0;
  let high = tokens.length - 1;

  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    if ((tokens[middle]?.end ?? 0) <= offset) {
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }

  return low;
}

function firstTokenStartingAtOrAfter(tokens: ApproxToken[], offset: number): number {
  let low = 0;
  let high = tokens.length - 1;

  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    if ((tokens[middle]?.start ?? 0) < offset) {
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }

  return low;
}

export function estimateApproxTokens(text: string): number {
  return approximateTokens(text).length;
}

export function chunkMetadata(chunk: DocumentChunk): Record<string, unknown> {
  return {
    index: chunk.ordinal,
    charStart: chunk.charStart,
    charEnd: chunk.charEnd,
    lineStart: chunk.lineStart,
    lineEnd: chunk.lineEnd,
    headingPath: chunk.headingPath,
    approxTokens: chunk.approxTokens,
  };
}

export class ApproximateChunker implements ChunkingService {
  readonly config: ChunkConfig;

  constructor(config: Partial<ChunkConfig> = {}) {
    const targetTokens = config.targetTokens ?? 500;
    const overlapTokens = config.overlapTokens ?? 75;

    if (!Number.isInteger(targetTokens) || targetTokens <= 0) {
      throw new Error('targetTokens must be a positive integer');
    }
    if (!Number.isInteger(overlapTokens) || overlapTokens < 0 || overlapTokens >= targetTokens) {
      throw new Error('overlapTokens must be a non-negative integer smaller than targetTokens');
    }

    this.config = { targetTokens, overlapTokens };
  }

  chunk(text: string): DocumentChunk[] {
    const tokens = approximateTokens(text);
    if (tokens.length === 0) {
      return [];
    }

    const lineStarts = lineStartsFor(text);
    const lineCount = lineCountFor(text, lineStarts);
    const headings = headingPathsByLine(text, lineStarts, lineCount);
    const safe = safeOffsetsFor(text, tokens, headings.headingStarts);
    const chunks: DocumentChunk[] = [];
    const { targetTokens, overlapTokens } = this.config;

    let startToken = 0;
    while (startToken < tokens.length) {
      const desiredEndToken = Math.min(startToken + targetTokens, tokens.length);
      const desiredEndChar = tokens[desiredEndToken - 1]?.end ?? text.length;
      const minimumToken = Math.min(
        desiredEndToken - 1,
        startToken + Math.max(1, Math.floor(targetTokens * 0.6)),
      );
      const minimumEndChar = tokens[minimumToken]?.end ?? desiredEndChar;
      const startChar = tokens[startToken]?.start ?? 0;

      let chosenSafeEnd: number | undefined;
      for (const candidate of safe.ends) {
        if (candidate <= desiredEndChar && candidate >= minimumEndChar && candidate > startChar) {
          chosenSafeEnd = Math.max(chosenSafeEnd ?? startChar, candidate);
        }
      }

      let endChar = chosenSafeEnd ?? desiredEndChar;
      let endToken = firstTokenEndingAfter(tokens, endChar);
      if (endToken <= startToken) {
        endToken = desiredEndToken;
        endChar = tokens[endToken - 1]?.end ?? text.length;
      }

      const isFinalChunk = endToken === tokens.length;
      if (isFinalChunk) {
        endChar = text.length;
      } else {
        endChar = tokens[endToken - 1]?.end ?? endChar;
      }

      const lineStart = lineNumberAt(lineStarts, lineCount, startChar);
      const lineEnd = lineNumberAt(lineStarts, lineCount, Math.max(startChar, endChar - 1));

      chunks.push({
        ordinal: chunks.length,
        content: text.slice(startChar, endChar),
        charStart: startChar,
        charEnd: endChar,
        lineStart,
        lineEnd,
        headingPath: headings.paths[lineStart - 1] ?? [],
        approxTokens: endToken - startToken,
      });

      if (isFinalChunk) {
        break;
      }

      const overlapToken = Math.max(endToken - overlapTokens, startToken + 1);
      const searchEndToken = Math.min(endToken, overlapToken + Math.max(1, Math.floor(overlapTokens / 2)));
      const overlapStartChar = tokens[overlapToken]?.start ?? startChar;
      const searchEndChar = tokens[searchEndToken]?.start ?? overlapStartChar;
      let nextStartToken = overlapToken;

      for (const candidate of safe.starts) {
        if (candidate >= overlapStartChar && candidate <= searchEndChar) {
          nextStartToken = firstTokenStartingAtOrAfter(tokens, candidate);
          break;
        }
      }

      startToken = Math.min(Math.max(nextStartToken, startToken + 1), endToken);
    }

    return chunks;
  }
}
