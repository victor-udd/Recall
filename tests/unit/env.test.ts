import { describe, expect, it } from 'vitest';

import { parseEnv } from '../../src/config/env.js';

describe('parseEnv', () => {
  it('uses local, fake-provider defaults', () => {
    const env = parseEnv({});

    expect(env.HOST).toBe('127.0.0.1');
    expect(env.PORT).toBe(3000);
    expect(env.PROVIDER_MODE).toBe('fake');
    expect(env.EMBEDDING_MODEL).toBe('gemini-embedding-2');
    expect(env.EMBEDDING_DIMENSIONS).toBe(768);
    expect(env.LLM_MODEL).toBe('gemini-3.5-flash-lite');
  });

  it('allows 768 to be provided as a string', () => {
    expect(parseEnv({ EMBEDDING_DIMENSIONS: '768' }).EMBEDDING_DIMENSIONS).toBe(768);
  });

  it('requires an API key only in Gemini mode', () => {
    expect(parseEnv({ PROVIDER_MODE: 'fake' }).PROVIDER_MODE).toBe('fake');
    expect(() => parseEnv({ PROVIDER_MODE: 'gemini' })).toThrow(/GEMINI_API_KEY/);
  });

  it('rejects non-loopback hosts', () => {
    expect(() => parseEnv({ HOST: '0.0.0.0' })).toThrow(/loopback/);
  });

  it('locks embedding dimensions to 768', () => {
    expect(() => parseEnv({ EMBEDDING_DIMENSIONS: '1536' })).toThrow(/768/);
  });

  it('rejects invalid chunk overlap', () => {
    expect(() =>
      parseEnv({ CHUNK_SIZE_TOKENS: '100', CHUNK_OVERLAP_TOKENS: '100' }),
    ).toThrow(/CHUNK_OVERLAP_TOKENS/);
  });
});
