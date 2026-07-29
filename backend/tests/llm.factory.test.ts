import { afterEach, describe, expect, it } from 'vitest';
import { LLMFactory } from '@/services/llm';
import { env } from '@/config';

const original = {
  answerProvider: env.ANSWER_PROVIDER,
  answerModel: env.ANSWER_MODEL,
};

afterEach(() => {
  env.ANSWER_PROVIDER = original.answerProvider;
  env.ANSWER_MODEL = original.answerModel;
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
});
