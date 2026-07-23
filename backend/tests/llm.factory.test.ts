import { afterEach, describe, expect, it } from 'vitest';
import { LlmFactory } from '@/services/llm';

afterEach(() => {
  LlmFactory.reset();
});

describe('LlmFactory', () => {
  it('uses Groq as the only response-generation provider', () => {
    expect(LlmFactory.getProvider().name).toBe('Groq');
  });

  it('uses the shared Groq provider for query planning', () => {
    expect(LlmFactory.getPlannerProvider()).toBe(LlmFactory.getProvider());
  });
});
