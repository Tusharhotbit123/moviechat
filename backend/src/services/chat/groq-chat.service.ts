import { groq } from '@/config';
import { env } from '@/config/env.js';
import { InternalServerException } from '@/exceptions';
import type { ChatMessage } from '@/interfaces/chat';
import { logger } from '@/logger';

export class GroqChatService {
  static async *stream(messages: ChatMessage[]): AsyncIterable<string> {
    if (!groq) throw new InternalServerException('Groq is not configured');

    const started = performance.now();
    const stream = await groq.chat.completions.create({
      model: env.GROQ_CHAT_MODEL,
      messages,
      stream: true,
      temperature: 0.3,
    });

    for await (const event of stream) {
      const text = event.choices[0]?.delta.content;
      if (text) yield text;
    }

    logger.info(
      {
        latencyMs: Math.round(performance.now() - started),
        model: env.GROQ_CHAT_MODEL,
      },
      'LLM stream completed',
    );
  }

  static async complete(messages: ChatMessage[]): Promise<string> {
    if (!groq) throw new InternalServerException('Groq is not configured');

    const result = await groq.chat.completions.create({
      model: env.GROQ_CHAT_MODEL,
      messages,
      temperature: 0.2,
    });

    return result.choices[0]?.message.content ?? '';
  }
}
