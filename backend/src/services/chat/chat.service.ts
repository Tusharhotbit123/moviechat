import { NotFoundException } from '@/exceptions';
import type { AdaptiveRetrievalOutcome, RetrievedChunk } from '@/interfaces/rag';
import { logger } from '@/logger';
import { ConversationRepository } from '@/repositories/conversations';
import { AdaptiveRetrievalService } from '@/services/rag';
import { GroqChatService } from './groq-chat.service.js';
import { PromptService } from './prompt.service.js';

export class ChatService {
  static async *respond(
    userId: string,
    conversationId: string,
    query: string,
  ): AsyncIterable<{ event: string; data: unknown }> {
    const conversation = await ConversationRepository.findOwned(conversationId, userId);
    if (!conversation) throw new NotFoundException('Conversation not found');

    await ConversationRepository.addMessage(conversationId, 'USER', query);
    yield { event: 'status', data: { stage: 'retrieving' } };
    let sources: RetrievedChunk[] = [];
    let retrieval: AdaptiveRetrievalOutcome | null = null;

    try {
      retrieval = await AdaptiveRetrievalService.retrieve(query, (stage) => {
        logger.debug({ stage }, 'Adaptive retrieval stage');
      });
      sources = retrieval.chunks;
    } catch (error) {
      logger.warn({ error, query: query.slice(0, 120) }, 'Dynamic retrieval failed');
      sources = [];
    }

    yield {
      event: 'sources',
      data: sources.map(({ content: _content, ...source }) => source),
    };
    const structuredBlocks = retrieval
      ? toStructuredBlocks(retrieval.structuredData, sources[0]?.title)
      : [];
    if (structuredBlocks.length)
      yield { event: 'structured', data: { blocks: structuredBlocks } };
    const messages = PromptService.build(
      query,
      conversation.messages.map((message) => ({
        role: message.role.toLowerCase(),
        content: message.content,
      })),
      sources,
      conversation.summary,
    );
    let answer = '';

    for await (const token of GroqChatService.stream(messages)) {
      answer += token;
      yield { event: 'token', data: { token } };
    }

    const stored = await ConversationRepository.addMessage(
      conversationId,
      'ASSISTANT',
      answer,
      {
        model: 'configured-provider',
        sources: sources.map((source) => ({
          id: source.id,
          title: source.title,
          uri: source.sourceUri,
          score: source.score,
        })),
      },
    );
    yield { event: 'done', data: { messageId: stored.id } };
  }
}

const toStructuredBlocks = (data: Record<string, unknown>, title = 'Movie trailer') => {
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
