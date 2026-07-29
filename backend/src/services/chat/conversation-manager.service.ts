import { NotFoundException } from '@/exceptions';
import type { Prisma } from '@prisma/client';
import { logger } from '@/logger';
import { ConversationRepository } from '@/repositories/conversations';
import { ConversationStateService } from '@/services/conversations';
import { ConversationTurnCoordinator } from '@/services/conversations';
import { TurnOrchestrator } from './turn-orchestrator.service.js';

export class ConversationManagerService {


  static async *respond(
    userId: string,
    conversationId: string,
    query: string,
  ): AsyncIterable<{ event: string; data: unknown }> {
    const releaseTurn = await ConversationTurnCoordinator.acquire(conversationId);
    try {
    const startedAt = performance.now();
    const conversation = await ConversationRepository.findOwned(conversationId, userId);

    if (!conversation) throw new NotFoundException('Conversation not found');
    const stateSnapshot = await ConversationRepository.getStateSnapshot(conversationId);
    const conversationState = ConversationStateService.hydrate(stateSnapshot.data);

    await ConversationRepository.addMessage(conversationId, 'USER', query);
    yield { event: 'status', data: { stage: 'classifying' } };

    const result = await TurnOrchestrator.run({
      query,
      state: conversationState,
      history: [...conversation.messages].reverse().slice(-12).map(({ role, content }) => ({
        role: role.toLowerCase(),
        content,
      })),
      summary: conversation.summary,
    });
    if (result.plan) yield { event: 'intent', data: result.plan };
    if (result.execution) yield { event: 'status', data: { stage: 'retrieving' } };
    yield {
      event: 'sources',
      data: result.sources.map(({ content: _content, ...source }) => source),
    };
    if (result.execution) {
      const blocks = toStructuredBlocks(
        result.execution.structuredData,
        result.sources[0]?.title,
      );
      if (blocks.length) yield { event: 'structured', data: { blocks } };
    }
    yield { event: 'token', data: { token: result.answer } };

    const latencyMs = Math.round(performance.now() - startedAt);
    
    const stored = await ConversationRepository.commitAssistantTurn(
      conversationId,
      stateSnapshot.updatedAt,
      result.stateAfter as unknown as Prisma.InputJsonValue,
      result.answer,
      {
        model: result.status === 'SUCCESS'
          ? 'configured-provider'
          : `turn-outcome:${result.status.toLocaleLowerCase()}`,
        sources: result.sources.map((source) => ({
          id: source.id,
          title: source.title,
          uri: source.sourceUri,
          score: source.score,
        })),
        metadata: {
          outcome: result.status,
          latencyMs,
          ...(result.error ? { generationError: result.error } : {}),
          ...(result.plan ? { queryPlan: result.plan } : {}),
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

    yield { event: 'done', data: { messageId: stored.id, latencyMs } };
    } finally {
      await releaseTurn();
    }
  }
}

const toStructuredBlocks = (
  data: Record<string, unknown>,
  title = 'Movie trailer',
) => {
  const blocks: Array<{ type: string; data: Record<string, unknown> }> = [];

  if (typeof data.trailerId === 'string')
    blocks.push({
      type: 'trailer',
      data: {
        title,
        videoId: data.trailerId,
        url: data.trailerUrl,
        posterUrl: data.posterUrl,
      },
    });


  if (typeof data.posterUrl === 'string' && typeof data.trailerId !== 'string')
    blocks.push({
      type: 'poster',
      data: { title, url: data.posterUrl, alt: `Poster for ${title}` },
    });

  return blocks;
};
