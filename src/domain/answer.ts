export interface AnswerCitation {
  chunkId: string;
  documentId: string;
  filename: string;
  ordinal: number;
}

export interface AskResult {
  question: string;
  sufficientContext: boolean;
  answer: string | null;
  citations: AnswerCitation[];
}

export type GeneratedAnswer =
  | {
      sufficientContext: true;
      answer: string;
      citations: AnswerCitation[];
    }
  | {
      sufficientContext: false;
      answer: null;
      citations: [];
    };

export const SAFE_ANSWER_MESSAGES = {
  ANSWER_GENERATION_FAILED: 'Answer generation failed',
  INVALID_GENERATED_ANSWER: 'The generated answer was invalid',
  ANSWER_TIMEOUT: 'Answer generation timed out',
  ANSWER_RETRIEVAL_UNAVAILABLE: 'Retrieval is temporarily unavailable',
} as const;

/**
 * JSON schema sent to structured-output providers. Constraints such as
 * minLength are deliberately omitted: constrained decoding does not reliably
 * enforce them, so all semantic validation happens in the application layer.
 */
export const ANSWER_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['sufficientContext', 'answer', 'citations'],
  properties: {
    sufficientContext: { type: 'boolean' },
    answer: { type: 'string', nullable: true },
    citations: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['chunkId', 'documentId', 'filename', 'ordinal'],
        properties: {
          chunkId: { type: 'string' },
          documentId: { type: 'string' },
          filename: { type: 'string' },
          ordinal: { type: 'integer', minimum: 0 },
        },
      },
    },
  },
} as const satisfies Record<string, unknown>;
