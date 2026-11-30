import { env } from '@/config';
import type { LLMGateway, LLMProvider } from '@/interfaces/llm';
import { logger } from '@/logger';
import { createGeminiGateway } from './gemini.gateway.js';
import { createGroqGateway } from './groq.gateway.js';
import { createCloudflareGateway } from './cloudflare.gateway.js';
import { createMistralGateway } from './mistral.gateway.js';
import { createOllamaGateway } from './ollama.gateway.js';
import { createOpenRouterGateway } from './openrouter.gateway.js';
import { createSarvamGateway } from './sarvam.gateway.js';

export class LLMFactory {
  private static readonly gateways = new Map<string, LLMGateway>();

  static getAnswerGateway(): LLMGateway {
    return LLMFactory.getOrCreate(env.ANSWER_PROVIDER, env.ANSWER_MODEL);
  }

  /**
   * The answer model, then the optional backup used when it fails or hits
   * its rate limit (free tiers have small per-minute limits).
   */
  static getAnswerGateways(): LLMGateway[] {
    return [
      LLMFactory.getAnswerGateway(),
      ...(env.ANSWER_FALLBACK_PROVIDER && env.ANSWER_FALLBACK_MODEL
        ? [
            LLMFactory.getOrCreate(
              env.ANSWER_FALLBACK_PROVIDER,
              env.ANSWER_FALLBACK_MODEL,
            ),
          ]
        : []),
    ];
  }

  static async initialize(): Promise<void> {
    const answer = LLMFactory.getAnswerGateway();
    await answer.initialize();
    logger.info(
      {
        answerProvider: answer.name,
        answerModel: answer.model,
      },
      `Answer Provider  : ${answer.name}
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
          answerTimeoutMs: env.OLLAMA_ANSWER_TIMEOUT_MS,
          healthTimeoutMs: env.OLLAMA_HEALTH_TIMEOUT_MS,
          readinessTimeoutMs: env.OLLAMA_READINESS_TIMEOUT_MS,
          keepAlive: env.OLLAMA_KEEP_ALIVE,
          ...(env.OLLAMA_CONTEXT_LENGTH !== undefined
            ? { contextLength: env.OLLAMA_CONTEXT_LENGTH }
            : {}),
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
      case 'mistral':
        return createMistralGateway({
          model,
          apiKey: LLMFactory.required(env.MISTRAL_API_KEY, 'MISTRAL_API_KEY'),
          baseUrl: env.MISTRAL_BASE_URL,
        });
      case 'sarvam':
        return createSarvamGateway({
          model,
          apiKey: LLMFactory.required(env.SARVAM_API_KEY, 'SARVAM_API_KEY'),
          baseUrl: env.SARVAM_BASE_URL,
          reasoningEffort: env.SARVAM_REASONING_EFFORT,
        });
      case 'cloudflare':
        return createCloudflareGateway({
          model,
          apiToken: LLMFactory.required(env.CLOUDFLARE_API_TOKEN, 'CLOUDFLARE_API_TOKEN'),
          accountId: LLMFactory.required(
            env.CLOUDFLARE_ACCOUNT_ID,
            'CLOUDFLARE_ACCOUNT_ID',
          ),
          baseUrl: env.CLOUDFLARE_BASE_URL,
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
