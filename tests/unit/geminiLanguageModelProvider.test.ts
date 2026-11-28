import { describe, expect, it } from 'vitest';

import { ANSWER_JSON_SCHEMA } from '../../src/domain/answer.js';
import {
  GEMINI_ANSWER_MODEL,
  GeminiLanguageModelProvider,
  type GeminiInteractionResponse,
  type GeminiInteractionsClient,
} from '../../src/infrastructure/providers/llm/geminiLanguageModelProvider.js';

class RecordingInteractionsClient implements GeminiInteractionsClient {
  lastParams?: Record<string, unknown>;
  lastOptions?: Record<string, unknown>;

  constructor(private readonly response: GeminiInteractionResponse | Error) {}

  async create(
    params: Record<string, unknown>,
    options?: Record<string, unknown>,
  ): Promise<GeminiInteractionResponse> {
    this.lastParams = params;
    this.lastOptions = options;
    if (this.response instanceof Error) {
      throw this.response;
    }
    return this.response;
  }
}

const input = {
  system: 'answer from context only',
  prompt: 'Question: test',
  responseFormat: { type: 'json' as const, schema: ANSWER_JSON_SCHEMA },
  maxTokens: 321,
};

describe('GeminiLanguageModelProvider', () => {
  it('uses the supported Interactions fields and disables SDK retries', async () => {
    const client = new RecordingInteractionsClient({
      output_text: JSON.stringify({ sufficientContext: false, answer: null, citations: [] }),
    });
    const provider = new GeminiLanguageModelProvider({ apiKey: 'test-key', client });
    const controller = new AbortController();

    const output = await provider.generate(input, { signal: controller.signal });

    expect(provider.model).toBe(GEMINI_ANSWER_MODEL);
    expect(output.text).toContain('sufficientContext');
    expect(client.lastParams).toMatchObject({
      model: 'gemini-3.5-flash-lite',
      input: input.prompt,
      system_instruction: input.system,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: ANSWER_JSON_SCHEMA,
      },
      generation_config: { max_output_tokens: 321 },
      store: false,
      stream: false,
      automatic_continuation: false,
    });
    expect(client.lastParams).not.toHaveProperty('developer_instructions');
    expect(client.lastOptions).toMatchObject({
      retries: { strategy: 'none' },
      signal: controller.signal,
    });
    expect(client.lastOptions).not.toHaveProperty('timeout_ms');
  });

  it.each([
    ['missing', {}],
    ['empty', { output_text: '' }],
    ['whitespace', { output_text: '   ' }],
    ['non-string', { output_text: 42 }],
  ])('rejects %s output without exposing provider details', async (_label, response) => {
    const provider = new GeminiLanguageModelProvider({
      apiKey: 'test-key',
      client: new RecordingInteractionsClient(response as GeminiInteractionResponse),
    });

    await expect(provider.generate(input, {})).rejects.toThrow(/no usable text/);
  });

  it('maps SDK failures to a safe provider-neutral error', async () => {
    const provider = new GeminiLanguageModelProvider({
      apiKey: 'test-key',
      client: new RecordingInteractionsClient(new Error('GEMINI_API_KEY=test-key')),
    });

    await expect(provider.generate(input, {})).rejects.toThrow(/request failed/);
    try {
      await provider.generate(input, {});
    } catch (error) {
      expect((error as Error).message).not.toContain('test-key');
    }
  });
});
