import { afterEach, describe, expect, it } from 'vitest';
import { LLMFactory } from '@/services/llm';

afterEach(() => {
  LLMFactory.reset();
});

describe('LLMFactory', () => {
  it('uses Groq as the only response-generation provider', () => {
    expect(LLMFactory.getGateway().name).toBe('Groq');
  });

  it('uses the shared Groq provider for query planning', () => {
    expect(LLMFactory.getGateway()).toHaveProperty('jsonChat');
  });
});
