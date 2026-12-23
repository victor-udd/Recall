import { GoogleGenAI } from '@google/genai';

import type {
  LanguageModelInput,
  LanguageModelOutput,
  LanguageModelProvider,
  ProviderCallOptions,
} from '../../../application/ports/index.js';

export const GEMINI_ANSWER_MODEL = 'gemini-3.5-flash-lite';

export interface GeminiInteractionResponse {
  output_text?: string;
}

export interface GeminiInteractionsClient {
  create(
    params: Record<string, unknown>,
    options?: Record<string, unknown>,
  ): Promise<GeminiInteractionResponse>;
}

export interface GeminiLanguageModelOptions {
  apiKey: string;
  client?: GeminiInteractionsClient;
  model?: string;
}

function createClient(apiKey: string): GeminiInteractionsClient {
  const genAI = new GoogleGenAI({ apiKey });
  return genAI.interactions as unknown as GeminiInteractionsClient;
}

export class GeminiLanguageModelProvider implements LanguageModelProvider {
  readonly model: string;

  private readonly client: GeminiInteractionsClient;

  constructor(options: GeminiLanguageModelOptions) {
    this.model = options.model ?? GEMINI_ANSWER_MODEL;
    this.client = options.client ?? createClient(options.apiKey);
  }

  async generate(input: LanguageModelInput, opts: ProviderCallOptions): Promise<LanguageModelOutput> {
    const params: Record<string, unknown> = {
      model: this.model,
      input: input.prompt,
      system_instruction: input.system,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: input.responseFormat.schema,
      },
      generation_config: {
        max_output_tokens: input.maxTokens,
      },
      store: false,
      stream: false,
      automatic_continuation: false,
    };
    const requestOptions: Record<string, unknown> = {
      retries: { strategy: 'none' },
      signal: opts.signal,
    };

    let response: GeminiInteractionResponse;
    try {
      response = await this.client.create(params, requestOptions);
    } catch {
      throw new Error('Gemini language model request failed');
    }

    const text = response?.output_text;
    if (typeof text !== 'string' || text.trim().length === 0) {
      throw new Error('Gemini language model returned no usable text');
    }

    return { text };
  }
}
