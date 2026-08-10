import { afterEach, describe, expect, it } from 'vitest';
import { LLMFactory } from '@/gateways/llm';
import { env } from '@/config';
import { OPENROUTER_LLAMA_MODEL } from '@/interfaces/llm';

const original = {
  answerProvider: env.ANSWER_PROVIDER,
  answerModel: env.ANSWER_MODEL,
  openRouterApiKey: env.OPENROUTER_API_KEY,
};

afterEach(() => {
  env.ANSWER_PROVIDER = original.answerProvider;
  env.ANSWER_MODEL = original.answerModel;
  env.OPENROUTER_API_KEY = original.openRouterApiKey;
  LLMFactory.reset();
});

describe('LLMFactory', () => {
  it('creates the configured answer gateway', () => {
    expect(LLMFactory.getAnswerGateway()).toMatchObject({
      name: 'groq',
      model: 'test-answer-model',
    });
  });

  it('supports Groq answers', () => {
    env.ANSWER_PROVIDER = 'groq';
    env.ANSWER_MODEL = 'remote-answer';
    LLMFactory.reset();

    expect(LLMFactory.getAnswerGateway()).toMatchObject({
      name: 'groq',
      model: 'remote-answer',
    });
  });

  it('supports Ollama answers', () => {
    env.ANSWER_PROVIDER = 'ollama';
    env.ANSWER_MODEL = 'local-answer';
    LLMFactory.reset();

    expect(LLMFactory.getAnswerGateway()).toMatchObject({
      name: 'ollama',
      model: 'local-answer',
    });
  });

  it('supports OpenRouter Llama 3.1 8B answers', () => {
    env.ANSWER_PROVIDER = 'openrouter';
    env.ANSWER_MODEL = OPENROUTER_LLAMA_MODEL;
    env.OPENROUTER_API_KEY = 'test-openrouter-key';
    LLMFactory.reset();

    expect(LLMFactory.getAnswerGateway()).toMatchObject({
      name: 'openrouter',
      model: OPENROUTER_LLAMA_MODEL,
    });
  });

  it('requires an OpenRouter key when constructing the selected gateway', () => {
    env.ANSWER_PROVIDER = 'openrouter';
    env.ANSWER_MODEL = OPENROUTER_LLAMA_MODEL;
    env.OPENROUTER_API_KEY = undefined;
    LLMFactory.reset();

    expect(() => LLMFactory.getAnswerGateway()).toThrow(
      'OPENROUTER_API_KEY is required for the configured LLM provider',
    );
  });
});
