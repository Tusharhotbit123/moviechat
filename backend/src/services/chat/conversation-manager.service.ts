import { NotFoundException } from '@/exceptions';
import type { Prisma } from '@prisma/client';
import type { ExecutionResult } from '@/interfaces/execution';
import type { RetrievedChunk } from '@/interfaces/rag';
import { logger } from '@/logger';
import { ConversationRepository } from '@/repositories/conversations';
import { ExecutionEngine } from '@/services/execution';
import { Intent, QueryUnderstandingService } from '@/services/query-understanding';
import { LlmChatService } from './llm-chat.service.js';
import { buildGeneralChatPrompt, buildRagPrompt } from './prompt.service.js';
import { GroundedAnswerService, INSUFFICIENT_EVIDENCE_RESPONSE } from './grounded-answer.service.js';
import { ConversationStateService } from '@/services/conversations';

export class ConversationManagerService {


  static async *respond(
    userId: string,
    conversationId: string,
    query: string,
  ): AsyncIterable<{ event: string; data: unknown }> {


    const conversation = await ConversationRepository.findOwned(conversationId, userId);
    if (!conversation) throw new NotFoundException('Conversation not found');
    let conversationState = ConversationStateService.hydrate(await ConversationRepository.getState(conversationId));

    await ConversationRepository.addMessage(conversationId, 'USER', query);
    yield { event: 'status', data: { stage: 'classifying' } };
    const plannerStartedAt = performance.now();
    const plannerConversation = conversation.messages.slice(-12).map(({ role, content }) => ({ role, content }));
    const plan = await QueryUnderstandingService.understand(query, plannerConversation, conversationState);
    const plannerLatencyMs = Math.round(performance.now() - plannerStartedAt);
    yield { event: 'intent', data: plan };
    if (plan.intent === Intent.GENERAL_CHAT || plan.needsClarification) {
      const messages = buildGeneralChatPrompt(
        plan.rewrittenQuery,
        conversation.messages.map((message) => ({
          role: message.role.toLowerCase(),
          content: message.content,
        })),
      );


      let answer = '';
      for await (const token of LlmChatService.stream(messages)) {
        answer += token;
        yield { event: 'token', data: { token } };
      }
      conversationState = ConversationStateService.updateAfterResponse(
        conversationState,
        plan,
        answer,
      );
      await ConversationRepository.saveState(
        conversationId,
        conversationState as unknown as Prisma.InputJsonValue,
      );
      const stored = await ConversationRepository.addMessage(
        conversationId,
        'ASSISTANT',
        answer,
        {
          model: 'configured-provider',
          sources: [],
          metadata: {
            intent: plan.intent,
            queryPlan: plan,
          },
        },
      );
      yield { event: 'done', data: { messageId: stored.id } };

      return;
    }
    yield { event: 'status', data: { stage: 'retrieving' } };
    let sources: RetrievedChunk[] = [];
    let execution: ExecutionResult | null = null;

    try {
      execution = await ExecutionEngine.execute(plan);
      execution.metadata = { ...execution.metadata, plannerLatencyMs };
      sources = execution.context?.documents ?? execution.documents;
    } catch (error) {
      logger.warn({ error, query: query.slice(0, 120) }, 'Dynamic retrieval failed');
      sources = [];
    }

    yield {
      event: 'sources',
      data: sources.map(({ content: _content, ...source }) => source),
    };
    const evidenceConfidence = execution?.evidence?.items[0]?.confidence ?? 0;
    if (!sources.length || evidenceConfidence < 0.12) {
      const answer = INSUFFICIENT_EVIDENCE_RESPONSE;
      yield { event: 'token', data: { token: answer } };
      const stored = await ConversationRepository.addMessage(
        conversationId,
        'ASSISTANT',
        answer,
        { model: 'deterministic-grounding-fallback', sources: [] },
      );
      yield { event: 'done', data: { messageId: stored.id } };

      return;
    }

    
    const structuredBlocks = execution
      ? toStructuredBlocks(execution.structuredData, sources[0]?.title)
      : [];

    if (structuredBlocks.length)
      yield { event: 'structured', data: { blocks: structuredBlocks } };

    const messages = buildRagPrompt(
      plan.rewrittenQuery,
      conversation.messages.map((message) => ({
        role: message.role.toLowerCase(),
        content: message.content,
      })),
      sources,
      conversation.summary,
    );
    let generatedAnswer = '';
    for await (const token of LlmChatService.stream(messages)) {
      generatedAnswer += token;
    }
    const answer = GroundedAnswerService.sanitize(generatedAnswer);
    if (execution) {
      conversationState = ConversationStateService.updateAfterResponse(
        conversationState,
        plan,
        answer,
        execution,
      );
      await ConversationRepository.saveState(conversationId, conversationState as unknown as Prisma.InputJsonValue);
    }
    yield { event: 'token', data: { token: answer } };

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
        ...(execution ? { metadata: { ...execution.metadata, queryPlan: plan } as Prisma.InputJsonValue } : {}),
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
