import type {
  LanguageModelInput,
  LanguageModelOutput,
  LanguageModelProvider,
  ProviderCallOptions,
} from '../../../application/ports/index.js';

export type FakeLanguageModelMode = 'normal' | 'insufficient' | 'error';

export class FakeLanguageModelProvider implements LanguageModelProvider {
  readonly model = 'fake-language-model';

  constructor(private readonly mode: FakeLanguageModelMode = 'normal') {}

  async generate(input: LanguageModelInput, opts: ProviderCallOptions): Promise<LanguageModelOutput> {
    if (opts.signal?.aborted) {
      throw new Error('Language model request aborted');
    }

    if (this.mode === 'error') {
      throw new Error('Fake language model failure');
    }

    if (this.mode === 'insufficient' || input.prompt.includes('INSUFFICIENT_CONTEXT')) {
      return { text: 'INSUFFICIENT_CONTEXT' };
    }

    return { text: 'This is a deterministic fake answer [1].' };
  }
}
