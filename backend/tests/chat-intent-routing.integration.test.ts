import { afterEach, describe, expect, it, vi } from 'vitest';
import { Intent } from '@/interfaces/query-understanding';
import { ConversationRepository } from '@/repositories/conversations';
import { ConversationService } from '@/services/conversations';
import { LLMGenerationEngine } from '@/services/generation';
import { QueryAnalysisEngine } from '@/services/query-understanding';
import { RetrievalEngine } from '@/services/retrieval-engine';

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
  vi.spyOn(ConversationRepository, 'getStateSnapshot').mockResolvedValue({
    data: null,
    updatedAt: null,
  });

  return vi
    .spyOn(ConversationRepository, 'commitTurn')
    .mockResolvedValue({ id: 'message-id' } as never);
};

afterEach(() => vi.restoreAllMocks());

describe('chat intent routing', () => {
  it('uses the single analysis result for greeting execution', async () => {
    const saveState = arrangeConversation();
    const analyze = vi.spyOn(QueryAnalysisEngine, 'analyze').mockResolvedValue({
      intent: Intent.GENERAL_CHAT,
      task: 'GREETING',
      emotion: 'neutral',
      sentiment: 'NEUTRAL',
      entities: [],
      constraints: {},
      retrievalStrategy: 'NONE',
      intentConfidence: 0.99,
      emotionConfidence: 0.99,
      deterministicConfidence: 0.99,
      overallConfidence: 0.99,
      confidence: 0.99,
    });
    const retrieval = vi.spyOn(RetrievalEngine, 'retrieve').mockResolvedValue({
      strategy: 'NONE',
      chunks: [],
      retrievalTimeMs: 1,
      totalChunks: 0,
      confidence: 1,
    });
    vi.spyOn(LLMGenerationEngine, 'generate').mockResolvedValue({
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
    expect(retrieval.mock.calls[0]?.[1]).toBe(await analyze.mock.results[0]?.value);
    expect(saveState).toHaveBeenCalledOnce();
    const generationMetadata: unknown = expect.objectContaining({
      provider: 'test',
      model: 'test',
    });
    expect(saveState).toHaveBeenCalledWith(
      'conversation-id',
      null,
      expect.any(Object),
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
    const analysis = Object.freeze({
      intent: Intent.MOVIE_FACT,
      task: 'RAG_QUESTION' as const,
      emotion: 'neutral',
      sentiment: 'NEUTRAL' as const,
      entities: Object.freeze([]),
      constraints: Object.freeze({}),
      retrievalStrategy: 'HYBRID' as const,
      intentConfidence: 0.95,
      emotionConfidence: 0.95,
      deterministicConfidence: 0.95,
      overallConfidence: 0.95,
      confidence: 0.95,
    });
    vi.spyOn(QueryAnalysisEngine, 'analyze').mockResolvedValue(analysis);
    const retrieval = vi.spyOn(RetrievalEngine, 'retrieve').mockResolvedValue({
      strategy: 'HYBRID',
      chunks: [],
      retrievalTimeMs: 1,
      totalChunks: 0,
      confidence: 0,
    });
    vi.spyOn(LLMGenerationEngine, 'generate').mockResolvedValue({
      response: "I couldn't find enough information in the knowledge base.",
      model: 'test',
      provider: 'test',
      inputTokens: 1,
      outputTokens: 4,
      generationTimeMs: 1,
      finishReason: 'stop',
    });

    await collect('Who directed Arrival?');

    expect(retrieval).toHaveBeenCalledOnce();
    expect(retrieval.mock.calls[0]?.[1]).toBe(analysis);
  });
});
