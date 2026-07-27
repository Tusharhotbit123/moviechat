import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConversationRepository } from '@/repositories/conversations';
import { ChatService } from '@/services/chat';
import { LlmChatService } from '@/services/chat';
import { ExecutionEngine } from '@/services/execution';
import { Intent, QueryPlannerService } from '@/services/query-understanding';

const planAs = (intent: Intent) =>
  vi.spyOn(QueryPlannerService, 'plan').mockResolvedValue({
    intent,
    entities: [],
    section: null,
    filters: {},
    retrievalStrategy: intent === Intent.GENERAL_CHAT ? 'NONE' : 'HYBRID',
    needsClarification: false,
    rewrittenQuery: 'planned query',
    executionPlan: {
      operations: intent === Intent.GENERAL_CHAT ? [] : [{ type: 'VECTOR_SEARCH' }],
    },
  });

const collect = async (query: string) => {
  const events: Array<{ event: string; data: unknown }> = [];
  for await (const event of ChatService.respond('user-id', 'conversation-id', query))
    events.push(event);

  return events;
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('chat intent routing', () => {
  const arrangeConversation = () => {
    vi.spyOn(ConversationRepository, 'findOwned').mockResolvedValue({
      id: 'conversation-id',
      summary: null,
      messages: [],
    } as never);
    vi.spyOn(ConversationRepository, 'addMessage').mockResolvedValue({ id: 'message-id' } as never);
    vi.spyOn(ConversationRepository, 'getStateSnapshot').mockResolvedValue({
      data: null,
      updatedAt: null,
    });

    return vi.spyOn(ConversationRepository, 'commitAssistantTurn')
      .mockResolvedValue({ id: 'message-id' } as never);
  };

  it('bypasses retrieval for greetings and uses the general prompt branch', async () => {
    const saveState = arrangeConversation();
    const retrieval = vi.spyOn(ExecutionEngine, 'executeGraph');
    vi.spyOn(LlmChatService, 'structured').mockImplementation(async (messages) => {
      expect(messages[0]?.content).toContain('Respond warmly and briefly');

      return '{"answer":"Hello!","mentionedMovieIds":[],"recommendedMovieIds":[],"citations":[],"confidence":1}';
    });

    const events = await collect('Hi, how are you?');

    expect(retrieval).not.toHaveBeenCalled();
    expect(saveState).toHaveBeenCalledOnce();
    const savedState = saveState.mock.calls[0]?.[2] as Record<string, unknown>;
    const lastQueryPlan = savedState.lastQueryPlan as Record<string, unknown>;
    expect(savedState).toMatchObject({
      activeEntities: [],
      activeMovie: null,
      activeTopic: 'GENERAL',
      lastEvidenceSections: [],
      lastRecommendation: [],
      lastAssistantMovies: [],
      lastComparedMovies: [],
    });
    expect(lastQueryPlan.intent).toBe(Intent.GENERAL_CHAT);
    expect(events.map(({ event }) => event)).toContain('intent');
    expect(events.find(({ event }) => event === 'token')?.data).toEqual({ token: 'Hello!' });
  });

  it('invokes retrieval before grounded generation for movie questions', async () => {
    arrangeConversation();
    planAs(Intent.MOVIE_FACT);
    const retrieval = vi.spyOn(ExecutionEngine, 'executeGraph').mockResolvedValue({
      documents: [],
      structuredData: {},
      metadata: {},
    });
    const generation = vi.spyOn(LlmChatService, 'structured');

    const events = await collect('Who directed Arrival?');

    expect(retrieval).toHaveBeenCalledOnce();
    expect(generation).not.toHaveBeenCalled();
    expect(events.find(({ event }) => event === 'token')?.data).toEqual({
      token: "I couldn't find enough information in the knowledge base.",
    });
  });
});
