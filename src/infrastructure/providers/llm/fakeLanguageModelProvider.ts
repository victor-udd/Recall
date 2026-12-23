import type { AnswerCitation } from '../../../domain/answer.js';
import type {
  LanguageModelInput,
  LanguageModelOutput,
  LanguageModelProvider,
  ProviderCallOptions,
} from '../../../application/ports/index.js';

export type FakeLanguageModelMode =
  | 'normal'
  | 'multipleCitations'
  | 'insufficient'
  | 'invalidJson'
  | 'invalidSchema'
  | 'invalidCitation'
  | 'empty'
  | 'error';

export interface FakeLanguageModelOptions {
  mode?: FakeLanguageModelMode;
  delayMs?: number;
}

const CITATION_LINE =
  /chunkId=(?<chunkId>\S+)\s+\|\s+documentId=(?<documentId>\S+)\s+\|\s+filename=(?<filename>.+?)\s+\|\s+ordinal=(?<ordinal>\d+)/u;

function citationCandidates(prompt: string): AnswerCitation[] {
  const citations: AnswerCitation[] = [];
  for (const line of prompt.split('\n')) {
    const match = CITATION_LINE.exec(line);
    if (!match?.groups) {
      continue;
    }
    citations.push({
      chunkId: match.groups.chunkId,
      documentId: match.groups.documentId,
      filename: match.groups.filename.trim(),
      ordinal: Number(match.groups.ordinal),
    });
  }
  return citations;
}

function wait(delayMs: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Fake language model request aborted'));
      return;
    }

    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, delayMs);

    function onAbort(): void {
      clearTimeout(timer);
      reject(new Error('Fake language model request aborted'));
    }

    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export class FakeLanguageModelProvider implements LanguageModelProvider {
  readonly model = 'fake-language-model';

  private readonly mode: FakeLanguageModelMode;
  private readonly delayMs: number;

  constructor(config: FakeLanguageModelMode | FakeLanguageModelOptions = 'normal') {
    if (typeof config === 'string') {
      this.mode = config;
      this.delayMs = 0;
    } else {
      this.mode = config.mode ?? 'normal';
      this.delayMs = config.delayMs ?? 0;
    }
  }

  async generate(input: LanguageModelInput, opts: ProviderCallOptions): Promise<LanguageModelOutput> {
    if (opts.signal?.aborted) {
      throw new Error('Fake language model request aborted');
    }
    if (this.delayMs > 0) {
      await wait(this.delayMs, opts.signal);
    }

    if (this.mode === 'error') {
      throw new Error('Fake language model failure');
    }
    if (this.mode === 'invalidJson') {
      return { text: 'not valid json' };
    }
    if (this.mode === 'empty') {
      return { text: '   ' };
    }
    if (this.mode === 'invalidSchema') {
      return {
        text: JSON.stringify({ sufficientContext: true, answer: 42, citations: [] }),
      };
    }

    if (this.mode === 'insufficient') {
      return {
        text: JSON.stringify({ sufficientContext: false, answer: null, citations: [] }),
      };
    }

    const candidates = citationCandidates(input.prompt);
    const [citation] = candidates;
    if (!citation) {
      return {
        text: JSON.stringify({ sufficientContext: false, answer: null, citations: [] }),
      };
    }

    if (this.mode === 'multipleCitations') {
      return {
        text: JSON.stringify({
          sufficientContext: true,
          answer: 'This is a deterministic fake answer [1][2].',
          citations: candidates,
        }),
      };
    }

    if (this.mode === 'invalidCitation') {
      return {
        text: JSON.stringify({
          sufficientContext: true,
          answer: 'This is a deterministic fake answer [1].',
          citations: [{ ...citation, chunkId: 'not-a-retrieved-chunk' }],
        }),
      };
    }

    return {
      text: JSON.stringify({
        sufficientContext: true,
        answer: 'This is a deterministic fake answer [1].',
        citations: [citation],
      }),
    };
  }
}
