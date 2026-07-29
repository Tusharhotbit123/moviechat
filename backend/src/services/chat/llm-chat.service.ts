import type { ChatMessage } from '@/interfaces/chat';
import { logger } from '@/logger';
import { LLMFactory } from '@/services/llm';

export class LlmChatService {

  
  static stream(messages: ChatMessage[]): AsyncIterable<string> {
    logger.debug(
      { provider: LLMFactory.getAnswerGateway().name },
      'Starting LLM stream',
    );

    return LLMFactory.getAnswerGateway().stream({
      messages,
      temperature: 0.3,
      maxTokens: 1_500,
    });
  }

  static chat(messages: ChatMessage[]): Promise<string> {
    return LLMFactory.getAnswerGateway().chat({ messages, temperature: 0.2 });
  }

}
