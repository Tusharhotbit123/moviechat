import type { Prisma } from '@prisma/client';
import { ConflictException, NotFoundException } from '@/exceptions';
import type { PromptMessage } from '@/interfaces/prompt';
import { logger } from '@/logger';
import { ConversationRepository } from '@/repositories/conversations';
import { ChatPipeline } from '@/services/chat/chat-pipeline.service.js';
import { ConversationTurnLock } from './conversation-turn-lock.js';

/** Earlier messages handed to the model with each turn. */
const HISTORY_MESSAGES = 12;

/** A user's conversations, and one chat turn in them: history in, answer saved and streamed out. */
export class ConversationService {
  static create(userId: string, title: string) {
    return ConversationRepository.create(userId, title);
  }

  static async get(id: string, userId: string) {
    const item = await ConversationRepository.findOwned(id, userId);
    if (!item) throw new NotFoundException('Conversation not found');

    return item;
  }

  static async list(userId: string, limit: number, cursor?: string) {
    const rows = await ConversationRepository.list(userId, limit, cursor);
    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;

    return { items, nextCursor: hasMore ? (items.at(-1)?.id ?? null) : null };
  }

  static async archive(id: string, userId: string) {
    if (!(await ConversationRepository.archive(id, userId)).count)
      throw new NotFoundException('Conversation not found');
  }

  static async remove(id: string, userId: string) {
    if (!(await ConversationRepository.softDelete(id, userId)).count)
      throw new NotFoundException('Conversation not found');
  }

  static async *respond(
    userId: string,
    conversationId: string,
    query: string,
  ): AsyncIterable<{ event: string; data: unknown }> {
    const releaseTurn = await ConversationTurnLock.acquire(conversationId);
    try {
      const startedAt = performance.now();
      const conversation = await ConversationRepository.findOwned(conversationId, userId);
      if (!conversation) throw new NotFoundException('Conversation not found');
      if (conversation.status && conversation.status !== 'ACTIVE')
        throw new ConflictException('Conversation is not active');

      yield { event: 'status', data: { stage: 'thinking' } };
      // Messages come newest first; the model gets the most recent ones, oldest first.
      const history = conversation.messages
        .slice(0, HISTORY_MESSAGES)
        .reverse()
        .flatMap(({ role, content }): PromptMessage[] =>
          role === 'USER' || role === 'ASSISTANT'
            ? [{ role: role === 'USER' ? 'user' : 'assistant', content }]
            : [],
        );
      const result = await ChatPipeline.run({ query, history });
      yield {
        event: 'sources',
        data: result.sources.map(({ content: _content, ...source }) => source),
      };

      const latencyMs = Math.round(performance.now() - startedAt);
      const stored = await ConversationRepository.commitTurn(
        conversationId,
        query,
        result.answer,
        {
          model: result.generation
            ? `${result.generation.provider}:${result.generation.model}`
            : null,
          sources: result.sources.map((source) => ({
            id: source.id,
            title: source.title,
            uri: source.sourceUri,
            score: source.score,
          })) as Prisma.InputJsonValue,
          metadata: {
            outcome: result.status,
            latencyMs,
            ...(result.error ? { generationError: result.error } : {}),
            ...(result.generation
              ? {
                  inputTokens: result.generation.inputTokens,
                  outputTokens: result.generation.outputTokens,
                  generationTimeMs: result.generation.generationTimeMs,
                }
              : {}),
            ...result.metadata,
          } as Prisma.InputJsonValue,
        },
      );

      // Feeds the human-readable chat log (logger/chat-request-log-stream.ts).
      logger.info(
        {
          chatConversation: true,
          conversationId,
          userMessage: query,
          assistantMessage: result.answer,
          outcome: result.status,
          latencyMs,
        },
        'Chat conversation completed',
      );
      yield { event: 'token', data: { token: result.answer } };
      yield { event: 'done', data: { messageId: stored.id, latencyMs } };
    } finally {
      await releaseTurn();
    }
  }
}
