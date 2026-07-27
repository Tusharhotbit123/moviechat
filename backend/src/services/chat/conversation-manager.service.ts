import { NotFoundException } from '@/exceptions';
import type { Prisma } from '@prisma/client';
import { ConversationRepository } from '@/repositories/conversations';
import { ConversationStateService } from '@/services/conversations';
import { TurnOrchestrator } from './turn-orchestrator.service.js';

export class ConversationManagerService {


  static async *respond(
    userId: string,
    conversationId: string,
    query: string,
  ): AsyncIterable<{ event: string; data: unknown }> {
    const startedAt = performance.now();
    const conversation = await ConversationRepository.findOwned(conversationId, userId);

    if (!conversation) throw new NotFoundException('Conversation not found');
    const conversationState = ConversationStateService.hydrate(
      await ConversationRepository.getState(conversationId),
    );

    await ConversationRepository.addMessage(conversationId, 'USER', query);
    yield { event: 'status', data: { stage: 'classifying' } };

    const result = await TurnOrchestrator.run({
      query,
      state: conversationState,
      history: conversation.messages.slice(-12).map(({ role, content }) => ({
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

    await ConversationRepository.saveState(
      conversationId,
      result.stateAfter as unknown as Prisma.InputJsonValue,
    );
    const latencyMs = Math.round(performance.now() - startedAt);
    
    const stored = await ConversationRepository.addMessage(
      conversationId,
      'ASSISTANT',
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
          ...(result.plan ? { queryPlan: result.plan } : {}),
          ...(result.execution ? result.execution.metadata : {}),
        } as Prisma.InputJsonValue,
      },
    );

    yield { event: 'done', data: { messageId: stored.id, latencyMs } };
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
