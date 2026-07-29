import { logger } from '@/logger';
import type { LLMGateway, LLMProvider } from '@/interfaces/llm';
import {
  createGeminiGateway,
  createGroqGateway,
  createOllamaGateway,
  createOpenRouterGateway,
} from '@/gateways/llm';
import { env } from '@/config';

export class LLMFactory {
  private static readonly gateways = new Map<string, LLMGateway>();

  /** @deprecated Use getAnswerGateway. */
  static getGateway(): LLMGateway {
    return LLMFactory.getAnswerGateway();
  }

  static getPlannerGateway(): LLMGateway {
    return LLMFactory.getOrCreate(env.PLANNER_PROVIDER, env.PLANNER_MODEL);
  }

  static getAnswerGateway(): LLMGateway {
    return LLMFactory.getOrCreate(env.ANSWER_PROVIDER, env.ANSWER_MODEL);
  }

  static async initialize(): Promise<void> {
    const planner = LLMFactory.getPlannerGateway();
    const answer = LLMFactory.getAnswerGateway();
    await Promise.all([...new Set([planner, answer])].map((gateway) => gateway.initialize()));
    logger.info(
      {
        plannerProvider: planner.name,
        plannerModel: planner.model,
        answerProvider: answer.name,
        answerModel: answer.model,
      },
      `Planner Provider : ${planner.name}
Planner Model    : ${planner.model}

Answer Provider  : ${answer.name}
Answer Model     : ${answer.model}`,
    );
  }

  static reset(): void {
    LLMFactory.gateways.clear();
  }

  private static getOrCreate(provider: LLMProvider, model: string): LLMGateway {
    const key = `${provider}:${model}`;
    const existing = LLMFactory.gateways.get(key);
    if (existing) return existing;
    const gateway = LLMFactory.create(provider, model);
    LLMFactory.gateways.set(key, gateway);

    return gateway;
  }

  private static create(provider: LLMProvider, model: string): LLMGateway {
    switch (provider) {
      case 'ollama':
        return createOllamaGateway({
          model,
          baseUrl: env.OLLAMA_BASE_URL,
          plannerTimeoutMs: env.OLLAMA_PLANNER_TIMEOUT_MS ?? env.LLM_PLANNER_TIMEOUT_MS,
          answerTimeoutMs: env.OLLAMA_ANSWER_TIMEOUT_MS,
          healthTimeoutMs: env.OLLAMA_HEALTH_TIMEOUT_MS,
          readinessTimeoutMs: env.OLLAMA_READINESS_TIMEOUT_MS,
          keepAlive: env.OLLAMA_KEEP_ALIVE,
          ...(env.OLLAMA_CONTEXT_LENGTH !== undefined
            ? { contextLength: env.OLLAMA_CONTEXT_LENGTH } : {}),
        });
      case 'groq':
        return createGroqGateway({
          model,
          apiKey: LLMFactory.required(env.GROQ_API_KEY, 'GROQ_API_KEY'),
          baseUrl: env.GROQ_BASE_URL,
        });
      case 'gemini':
        return createGeminiGateway({
          model,
          apiKey: LLMFactory.required(env.GEMINI_API_KEY, 'GEMINI_API_KEY'),
        });
      case 'openrouter':
        return createOpenRouterGateway({
          model,
          apiKey: LLMFactory.required(env.OPENROUTER_API_KEY, 'OPENROUTER_API_KEY'),
          baseUrl: env.OPENROUTER_BASE_URL,
        });
    }
  }

  private static required(value: string | undefined, name: string): string {
    if (!value) throw new Error(`${name} is required for the configured LLM provider`);

    return value;
  }
}
