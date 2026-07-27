import { logger } from '@/logger';
import type { LLMGateway } from '@/interfaces/llm';
import { GroqGateway } from '@/gateways/llm';

export class LLMFactory {
  private static gateway: LLMGateway | undefined;

  static getGateway(): LLMGateway {
    LLMFactory.gateway ??= GroqGateway;

    return LLMFactory.gateway;
  }

  static async initialize(): Promise<void> {
    const gateway = LLMFactory.getGateway();
    await gateway.initialize();
    logger.info(
      {
        provider: gateway.name,
        plannerModel: gateway.plannerModel,
        chatModel: gateway.chatModel,
      },
      `Using LLM Provider: ${gateway.name}`,
    );
  }

  static reset(): void {
    LLMFactory.gateway = undefined;
  }
}
