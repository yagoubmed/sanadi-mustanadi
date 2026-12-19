import { describe, expect, it, vi } from 'vitest';
import { getProvider, getProviderChain } from './providers';

vi.mock('../env', () => ({
  env: {
    openaiKey: 'test-openai-key',
    openaiModel: 'test-openai-model',
    deepseekKey: 'test-deepseek-key',
    deepseekModel: 'test-deepseek-model',
    deepseekBaseUrl: 'https://api.example.test',
    anthropicKey: 'test-anthropic-key',
    anthropicModel: 'test-anthropic-model',
    geminiKey: 'test-gemini-key',
    geminiModel: 'test-gemini-model',
    geminiFallbackModels: [],
    providerFallback: [],
  },
}));

describe('AI provider registry', () => {
  it('registers DeepSeek as a real, configurable provider', () => {
    const provider = getProvider('deepseek');
    expect(provider.code).toBe('deepseek');
    expect(provider.simulated).toBe(false);
    expect(provider.configured).toBe(true);
  });

  it('never uses the development mock as an automatic fallback', () => {
    const chain = getProviderChain('gemini');
    expect(chain.length).toBeGreaterThan(0);
    expect(chain.every((provider) => !provider.simulated)).toBe(true);
    expect(chain.map((provider) => provider.code)).not.toContain('dev-mock');
  });

  it('keeps an explicit dev-mock request isolated', () => {
    expect(getProviderChain('dev-mock').map((provider) => provider.code)).toEqual(['dev-mock']);
  });
});
