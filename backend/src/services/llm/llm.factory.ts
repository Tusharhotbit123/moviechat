import { logger } from '@/logger';
import { env } from '@/config';
import type { LlmProvider, QueryPlannerProvider } from '@/interfaces/llm';
import { GroqGateway } from '@/gateways/llm';

export class LlmFactory {
  private static provider: LlmProvider | undefined;

  static getProvider(): LlmProvider {
    LlmFactory.provider ??= GroqGateway;

    return LlmFactory.provider;
  }

  static getPlannerProvider(): QueryPlannerProvider {
    return GroqGateway;
  }

  static async initialize(): Promise<void> {
    const provider = LlmFactory.getProvider();
    await provider.initialize();
    logger.info(
      {
        provider: provider.name,
        plannerModel: env.GROQ_PLANNER_MODEL,
        chatModel: env.GROQ_CHAT_MODEL,
      },
      `Using LLM Provider: ${provider.name}`,
    );
  }

  static reset(): void {
    LlmFactory.provider = undefined;
  }
}
