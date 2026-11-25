import { afterEach, describe, expect, it, vi } from 'vitest';
import { Intent } from '@/interfaces/query-understanding';
import { ConversationRepository } from '@/repositories/conversations';
import { ConversationService } from '@/services/chat/conversation';
import { LLMGenerationEngine } from '@/services/chat/generation';
import { QueryUnderstandingService } from '@/services/chat/query-understanding';
import { ChatRetrievalService } from '@/services/chat/retrieval';

const collect = async (query: string) => {
  const events: Array<{ event: string; data: unknown }> = [];
  for await (const event of ConversationService.respond(
    'user-id',
    'conversation-id',
    query,
  ))
    events.push(event);

  return events;
};

const arrangeConversation = () => {
  vi.spyOn(ConversationRepository, 'findOwned').mockResolvedValue({
    id: 'conversation-id',
    summary: null,
    messages: [],
  } as never);

  return vi
    .spyOn(ConversationRepository, 'commitTurn')
    .mockResolvedValue({ id: 'message-id' } as never);
};

afterEach(() => vi.restoreAllMocks());

describe('chat intent routing', () => {
  it('uses the single analysis result for greeting execution', async () => {
    const saveState = arrangeConversation();
    const analyze = vi.spyOn(QueryUnderstandingService, 'understand').mockResolvedValue({
      intent: Intent.GENERAL_CHAT,
      task: 'GREETING',
      entities: [],
      filters: {},
    });
    const retrieval = vi.spyOn(ChatRetrievalService, 'retrieve').mockResolvedValue({
      strategy: 'NONE',
      chunks: [],
      retrievalTimeMs: 1,
      totalChunks: 0,
      confidence: 1,
    });
    const generation = vi.spyOn(LLMGenerationEngine, 'generate').mockResolvedValue({
      response: 'Hello!',
      model: 'test',
      provider: 'test',
      inputTokens: 1,
      outputTokens: 1,
      generationTimeMs: 1,
      finishReason: 'stop',
    });

    const events = await collect('Hi');

    expect(analyze).toHaveBeenCalledOnce();
    expect(retrieval).toHaveBeenCalledOnce();
    expect(generation).toHaveBeenCalledOnce();
    expect(retrieval.mock.calls[0]?.[1]).toBe(await analyze.mock.results[0]?.value);
    expect(saveState).toHaveBeenCalledOnce();
    const generationMetadata: unknown = expect.objectContaining({
      provider: 'test',
      model: 'test',
    });
    expect(saveState).toHaveBeenCalledWith(
      'conversation-id',
      'Hi',
      'Hello!',
      expect.objectContaining({
        model: 'test:test',
        metadata: generationMetadata,
      }),
    );
    expect(events.find(({ event }) => event === 'token')?.data).toEqual({
      token: 'Hello!',
    });
  });

  it('passes movie analysis directly to retrieval before generation', async () => {
    arrangeConversation();
    const understanding = Object.freeze({
      intent: Intent.MOVIE_FACT,
      task: 'RAG_QUESTION' as const,
      entities: Object.freeze([]),
      filters: Object.freeze({}),
    });
    vi.spyOn(QueryUnderstandingService, 'understand').mockResolvedValue(understanding);
    const retrieval = vi.spyOn(ChatRetrievalService, 'retrieve').mockResolvedValue({
      strategy: 'HYBRID',
      chunks: [],
      retrievalTimeMs: 1,
      totalChunks: 0,
      confidence: 0,
    });
    const generation = vi.spyOn(LLMGenerationEngine, 'generate').mockResolvedValue({
      response: "I couldn't find enough information in the knowledge base.",
      model: 'test',
      provider: 'test',
      inputTokens: 1,
      outputTokens: 4,
      generationTimeMs: 1,
      finishReason: 'stop',
    });

    const events = await collect('Who directed Arrival?');

    expect(retrieval).toHaveBeenCalledOnce();
    expect(retrieval.mock.calls[0]?.[1]).toBe(understanding);
    expect(generation).not.toHaveBeenCalled();
    expect(events.find(({ event }) => event === 'token')?.data).toEqual({
      token: "I couldn't find enough information in the knowledge base.",
    });
  });

  it('does not generate from weak factual evidence', async () => {
    arrangeConversation();
    vi.spyOn(QueryUnderstandingService, 'understand').mockResolvedValue({
      intent: Intent.MOVIE_FACT,
      task: 'RAG_QUESTION',
      entities: [],
      filters: {},
    });
    vi.spyOn(ChatRetrievalService, 'retrieve').mockResolvedValue({
      strategy: 'HYBRID',
      chunks: [
        {
          id: 'weak',
          source: 'wikipedia:test',
          score: 0.2,
          text: 'A weak lexical coincidence.',
        },
      ],
      retrievalTimeMs: 1,
      totalChunks: 1,
      confidence: 0.2,
    });
    const generation = vi.spyOn(LLMGenerationEngine, 'generate');

    const events = await collect('Who directed Arrival?');

    expect(generation).not.toHaveBeenCalled();
    expect(events.find(({ event }) => event === 'token')?.data).toEqual({
      token: "I couldn't find enough information in the knowledge base.",
    });
  });

  it('does not treat conversation history as evidence for a factual recommendation', async () => {
    arrangeConversation();
    vi.spyOn(ConversationRepository, 'findOwned').mockResolvedValue({
      id: 'conversation-id',
      summary: null,
      messages: [
        {
          role: 'ASSISTANT',
          content: 'Interstellar and Tenet were mentioned previously.',
        },
      ],
    } as never);
    vi.spyOn(QueryUnderstandingService, 'understand').mockResolvedValue({
      intent: Intent.RECOMMENDATION,
      task: 'MOVIE_RECOMMENDATION',
      entities: [],
      filters: { director: 'Christopher Nolan', year: { gt: 2010 } },
    });
    vi.spyOn(ChatRetrievalService, 'retrieve').mockResolvedValue({
      strategy: 'HYBRID',
      chunks: [],
      retrievalTimeMs: 1,
      totalChunks: 0,
      confidence: 0,
    });
    const generation = vi.spyOn(LLMGenerationEngine, 'generate');

    await collect(
      'Recommend movies directed by Christopher Nolan that were released after 2010.',
    );

    expect(generation).not.toHaveBeenCalled();
  });
});
