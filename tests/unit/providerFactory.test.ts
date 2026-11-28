import { describe, expect, it } from 'vitest';

import { parseEnv } from '../../src/config/env.js';
import { createProviders } from '../../src/infrastructure/providers/index.js';

describe('createProviders', () => {
  it('creates fake providers without credentials', () => {
    const providers = createProviders(parseEnv({ PROVIDER_MODE: 'fake' }));

    expect(providers.embeddingProvider.dimensions).toBe(768);
    expect(providers.languageModelProvider.model).toBe('fake-language-model');
  });

  it('does not create Gemini adapters during M0', () => {
    const env = parseEnv({ PROVIDER_MODE: 'gemini', GEMINI_API_KEY: 'test-key' });

    expect(() => createProviders(env)).toThrow(/M4/);
  });
});
