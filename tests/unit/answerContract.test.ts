import { describe, expect, it } from 'vitest';

import { ANSWER_JSON_SCHEMA } from '../../src/domain/answer.js';

describe('ANSWER_JSON_SCHEMA', () => {
  it('requires the answer fields and forbids extra properties', () => {
    expect(ANSWER_JSON_SCHEMA.type).toBe('object');
    expect(ANSWER_JSON_SCHEMA.additionalProperties).toBe(false);
    expect(ANSWER_JSON_SCHEMA.required).toEqual(['sufficientContext', 'answer', 'citations']);
    expect(Object.keys(ANSWER_JSON_SCHEMA.properties)).toEqual([
      'sufficientContext',
      'answer',
      'citations',
    ]);
  });

  it('does not rely on length constraints that constrained decoding may ignore', () => {
    expect(JSON.stringify(ANSWER_JSON_SCHEMA)).not.toContain('minLength');
    expect(JSON.stringify(ANSWER_JSON_SCHEMA)).not.toContain('maxLength');
  });
});
