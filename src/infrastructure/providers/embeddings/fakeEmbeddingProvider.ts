import type {
  EmbeddingInput,
  EmbeddingProvider,
  ProviderCallOptions,
} from '../../../application/ports/index.js';

function hashToken(token: string): number {
  let hash = 2_166_136_261;
  for (let index = 0; index < token.length; index += 1) {
    hash ^= token.charCodeAt(index);
    hash = Math.imul(hash, 16_777_619);
  }
  return hash >>> 0;
}

export class FakeEmbeddingProvider implements EmbeddingProvider {
  constructor(
    readonly dimensions = 768,
    readonly model = `fake-embedding-${dimensions}`,
  ) {}

  async embed(inputs: EmbeddingInput[], opts: ProviderCallOptions): Promise<number[][]> {
    if (opts.signal?.aborted) {
      throw new Error('Embedding request aborted');
    }

    return inputs.map(({ text }) => {
      const vector = new Array<number>(this.dimensions).fill(0);
      const tokens = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

      for (const token of tokens) {
        vector[hashToken(token) % this.dimensions] += 1;
      }

      const magnitude = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
      if (magnitude === 0) {
        return vector;
      }

      return vector.map((value) => Number((value / magnitude).toFixed(8)));
    });
  }
}
