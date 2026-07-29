import { afterEach, describe, expect, it } from 'vitest';
import { LLMFactory } from '@/services/llm';
import { env } from '@/config';

const original = {
  plannerProvider: env.PLANNER_PROVIDER,
  plannerModel: env.PLANNER_MODEL,
  answerProvider: env.ANSWER_PROVIDER,
  answerModel: env.ANSWER_MODEL,
};

afterEach(() => {
  env.PLANNER_PROVIDER = original.plannerProvider;
  env.PLANNER_MODEL = original.plannerModel;
  env.ANSWER_PROVIDER = original.answerProvider;
  env.ANSWER_MODEL = original.answerModel;
  LLMFactory.reset();
});

describe('LLMFactory', () => {
  it('creates the configured planner gateway', () => {
    expect(LLMFactory.getPlannerGateway()).toMatchObject({
      name: 'groq',
      model: 'test-planner-model',
    });
  });

  it('creates the configured answer gateway independently', () => {
    expect(LLMFactory.getAnswerGateway()).toMatchObject({
      name: 'groq',
      model: 'test-answer-model',
    });
    expect(LLMFactory.getPlannerGateway()).not.toBe(LLMFactory.getAnswerGateway());
  });

  it('retains getGateway as an answer-gateway compatibility alias', () => {
    expect(LLMFactory.getGateway()).toBe(LLMFactory.getAnswerGateway());
  });

  it('supports different planner and answer providers simultaneously', () => {
    env.PLANNER_PROVIDER = 'ollama';
    env.PLANNER_MODEL = 'local-planner';
    env.ANSWER_PROVIDER = 'groq';
    env.ANSWER_MODEL = 'remote-answer';
    LLMFactory.reset();

    expect(LLMFactory.getPlannerGateway()).toMatchObject({
      name: 'ollama',
      model: 'local-planner',
    });
    expect(LLMFactory.getAnswerGateway()).toMatchObject({
      name: 'groq',
      model: 'remote-answer',
    });
  });

  it('supports Groq planning with Ollama answers', () => {
    env.PLANNER_PROVIDER = 'groq';
    env.PLANNER_MODEL = 'remote-planner';
    env.ANSWER_PROVIDER = 'ollama';
    env.ANSWER_MODEL = 'local-answer';
    LLMFactory.reset();

    expect(LLMFactory.getPlannerGateway()).toMatchObject({
      name: 'groq',
      model: 'remote-planner',
    });
    expect(LLMFactory.getAnswerGateway()).toMatchObject({
      name: 'ollama',
      model: 'local-answer',
    });
  });
});
