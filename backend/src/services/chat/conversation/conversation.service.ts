import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { redis } from '@/config';
import { ConflictException, NotFoundException } from '@/exceptions';
import type { TurnOutcome } from '@/interfaces/chat';
import type { ConversationContextEntry } from '@/interfaces/conversations';
import { logger } from '@/logger';
import { ConversationRepository } from '@/repositories/conversations';
import { ChatPipeline, type ChatPipelineInput } from '../chat-pipeline.service.js';

const LOCK_TTL_MS = 120_000;
const WAIT_TIMEOUT_MS = 125_000;
const POLL_MS = 50;
const releaseScript = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
end
return 0`;
const renewScript = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("pexpire", KEYS[1], ARGV[2])
end
return 0`;

export type ConversationTurnInput = ChatPipelineInput;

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

  static runTurn(input: ConversationTurnInput): Promise<TurnOutcome> {
    return ChatPipeline.run(input);
  }

  static async *respond(
    userId: string,
    conversationId: string,
    query: string,
  ): AsyncIterable<{ event: string; data: unknown }> {
    const releaseTurn = await ConversationService.acquireTurn(conversationId);
    try {
      const startedAt = performance.now();
      const conversation = await ConversationRepository.findOwned(conversationId, userId);
      if (!conversation) throw new NotFoundException('Conversation not found');
      if (conversation.status && conversation.status !== 'ACTIVE')
        throw new ConflictException('Conversation is not active');
      const messages = conversation.messages;
      const context = messages
        .flatMap(({ role, metadata }) => {
          if (
            role !== 'ASSISTANT' ||
            !metadata ||
            typeof metadata !== 'object' ||
            Array.isArray(metadata)
          )
            return [];
          const { outcome, contextEntry } = metadata as Record<string, unknown>;

          return outcome === 'SUCCESS' &&
            contextEntry &&
            typeof contextEntry === 'object' &&
            Array.isArray((contextEntry as ConversationContextEntry).entities) &&
            Array.isArray((contextEntry as ConversationContextEntry).groups)
            ? [contextEntry as ConversationContextEntry]
            : [];
        })
        .slice(0, 6);

      yield { event: 'status', data: { stage: 'classifying' } };
      const result = await ConversationService.runTurn({
        query,
        context,
        history: [...messages]
          .reverse()
          .slice(-12)
          .map(({ role, content }) => ({
            role: role.toLocaleLowerCase(),
            content,
          })),
      });
      if (result.understanding) yield { event: 'intent', data: result.understanding };
      if (result.execution) yield { event: 'status', data: { stage: 'retrieving' } };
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
            : `turn-outcome:${result.status.toLocaleLowerCase()}`,
          sources: result.sources.map((source) => ({
            id: source.id,
            title: source.title,
            uri: source.sourceUri,
            score: source.score,
          })) as Prisma.InputJsonValue,
          metadata: {
            outcome: result.status,
            latencyMs,
            ...(result.contextEntry ? { contextEntry: result.contextEntry } : {}),
            ...(result.pendingClarification
              ? { pendingClarification: result.pendingClarification }
              : {}),
            ...(result.error ? { generationError: result.error } : {}),
            ...(result.generation
              ? {
                  provider: result.generation.provider,
                  model: result.generation.model,
                  inputTokens: result.generation.inputTokens,
                  outputTokens: result.generation.outputTokens,
                  generationTimeMs: result.generation.generationTimeMs,
                }
              : {}),
            ...(result.understanding ? { queryUnderstanding: result.understanding } : {}),
            ...(result.execution ? result.execution.metadata : {}),
          } as Prisma.InputJsonValue,
        },
      );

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

  private static async acquireTurn(conversationId: string): Promise<() => Promise<void>> {
    if (process.env.NODE_ENV === 'test') return async () => undefined;

    const key = `conversation-turn:${conversationId}`;
    const token = randomUUID();
    const deadline = Date.now() + WAIT_TIMEOUT_MS;

    while (Date.now() < deadline) {
      const acquired = await redis.set(key, token, 'PX', LOCK_TTL_MS, 'NX');
      if (acquired === 'OK') {
        const heartbeat = setInterval(() => {
          void redis
            .eval(renewScript, 1, key, token, String(LOCK_TTL_MS))
            .then((renewed) => {
              if (renewed !== 1)
                logger.error({ conversationId }, 'Conversation turn lock was lost');
            })
            .catch((error: unknown) => {
              logger.error(
                { error, conversationId },
                'Conversation turn lock renewal failed',
              );
            });
        }, LOCK_TTL_MS / 3);

        heartbeat.unref();

        return async () => {
          clearInterval(heartbeat);
          try {
            await redis.eval(releaseScript, 1, key, token);
          } catch (error) {
            logger.warn(
              { error, conversationId },
              'Conversation turn lock release failed',
            );
          }
        };
      }
      await new Promise<void>((resolve) => setTimeout(resolve, POLL_MS));
    }
    throw new Error('Conversation already has an active turn');
  }
}
