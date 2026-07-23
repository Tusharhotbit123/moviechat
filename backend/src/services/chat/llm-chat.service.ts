import type { ChatMessage } from '@/interfaces/chat';
import { logger } from '@/logger';
import { LlmFactory } from '@/services/llm';

export class LlmChatService {

  
  static stream(messages: ChatMessage[]): AsyncIterable<string> {
    logger.debug({ provider: LlmFactory.getProvider().name }, 'Starting LLM stream');

    return LlmFactory.getProvider().stream({ messages, temperature: 0.3 });
  }

  static chat(messages: ChatMessage[]): Promise<string> {
    return LlmFactory.getProvider().chat({ messages, temperature: 0.2 });
  }

  static generate(prompt: string): Promise<string> {
    return LlmFactory.getProvider().generate({ prompt, temperature: 0.2 });
  }
}
