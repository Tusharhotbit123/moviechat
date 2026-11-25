import { afterEach, describe, expect, it, vi } from 'vitest';
import { Intent, type QueryUnderstanding } from '@/interfaces/query-understanding';
import { ConversationRepository } from '@/repositories/conversations';
import { ContextAssemblyEngine } from '@/services/chat/context-assembly';
import { ConversationService } from '@/services/chat/conversation';
import { LLMGenerationEngine } from '@/services/chat/generation';
import { ResponsePostProcessingEngine } from '@/services/chat/postprocessing';
import { PromptAssemblyEngine } from '@/services/chat/prompt-assembly';
import { QueryUnderstandingService } from '@/services/chat/query-understanding';
import { ChatRetrievalService } from '@/services/chat/retrieval';

const understanding: QueryUnderstanding = Object.freeze({
  intent: Intent.GENERAL_CHAT,
  task: 'GREETING',
  emotion: 'neutral',
  sentiment: 'NEUTRAL',
  entities: Object.freeze([
    Object.freeze({
      type: 'DIRECTOR',
      name: 'Christopher Nolan',
    }),
  ]),
  filters: Object.freeze({}),
});

const arrangeSuccessfulPipeline = () => {
  const analyze = vi
    .spyOn(QueryUnderstandingService, 'understand')
    .mockResolvedValue(understanding);
  vi.spyOn(ChatRetrievalService, 'retrieve').mockResolvedValue({
    strategy: 'NONE',
    chunks: [],
    retrievalTimeMs: 1,
    totalChunks: 0,
    confidence: 1,
  });
  vi.spyOn(ContextAssemblyEngine, 'assemble').mockResolvedValue({
    blocks: [],
    estimatedTokens: 0,
    totalBlocks: 0,
    processingTimeMs: 1,
  });
  vi.spyOn(PromptAssemblyEngine, 'assemble').mockReturnValue({
    template: 'GREETING',
    systemPrompt: 'System',
    userPrompt: 'Question',
    estimatedTokens: 2,
  });
  vi.spyOn(LLMGenerationEngine, 'generate').mockResolvedValue({
    response: 'Christopher Nolan directed Inception.',
    model: 'test',
    provider: 'test',
    inputTokens: 1,
    outputTokens: 4,
    generationTimeMs: 1,
    finishReason: 'stop',
  });
  vi.spyOn(ResponsePostProcessingEngine, 'process').mockReturnValue({
    message: 'Christopher Nolan directed Inception.',
    citations: [],
    sources: [],
    metadata: {},
  });

  return analyze;
};

const collect = async (query: string) => {
  const events: Array<{ event: string; data: unknown }> = [];
  for await (const event of ConversationService.respond('user', 'conversation', query))
    events.push(event);

  return events;
};

afterEach(() => vi.restoreAllMocks());

describe('ConversationService', () => {
  it('adds compact context only after a successful semantic turn', async () => {
    arrangeSuccessfulPipeline();
    const result = await ConversationService.runTurn({
      query: 'Tell me about Christopher Nolan.',
      history: [],
      context: [],
    });

    expect(result.status).toBe('SUCCESS');
    expect(
      result.contextEntry?.entities.some(
        ({ type, name }) => type === 'DIRECTOR' && name === 'Christopher Nolan',
      ),
    ).toBe(true);
  });

  it('does not add semantic context after generation failure', async () => {
    arrangeSuccessfulPipeline();
    vi.spyOn(LLMGenerationEngine, 'generate').mockRejectedValue(
      new Error('provider failed'),
    );
    const result = await ConversationService.runTurn({
      query: 'Tell me about Christopher Nolan.',
      history: [],
      context: [],
    });

    expect(result.status).toBe('GENERATION_FAILURE');
    expect(result.contextEntry).toBeNull();
  });

  it('stops clarification before analysis and does not add semantic context', async () => {
    const analyze = vi.spyOn(QueryUnderstandingService, 'understand');
    const result = await ConversationService.runTurn({
      query: 'What did he direct?',
      history: [],
      context: [],
    });

    expect(result.status).toBe('NEEDS_CLARIFICATION');
    expect(result.contextEntry).toBeNull();
    expect(result.pendingClarification).not.toBeNull();
    expect(analyze).not.toHaveBeenCalled();
  });

  it('reconstructs context from persisted successful assistant metadata', async () => {
    const analyze = arrangeSuccessfulPipeline();
    vi.spyOn(ConversationRepository, 'findOwned').mockResolvedValue({
      id: 'conversation',
      status: 'ACTIVE',
      messages: [
        {
          role: 'ASSISTANT',
          content: 'Christopher Nolan directed Inception.',
          metadata: {
            outcome: 'SUCCESS',
            contextEntry: {
              entities: [
                { type: 'DIRECTOR', name: 'Christopher Nolan', role: 'director' },
              ],
              groups: [],
              carryover: null,
            },
          },
        },
      ],
    } as never);
    vi.spyOn(ConversationRepository, 'commitTurn').mockResolvedValue({
      id: 'message',
    } as never);

    await collect('What did he direct?');

    expect(analyze.mock.calls[0]?.[0].originalQuery).toBe(
      'What did Christopher Nolan direct?',
    );
  });

  it('commits a successful context entry atomically with the assistant message', async () => {
    arrangeSuccessfulPipeline();
    vi.spyOn(ConversationRepository, 'findOwned').mockResolvedValue({
      id: 'conversation',
      status: 'ACTIVE',
      messages: [],
    } as never);
    const commit = vi
      .spyOn(ConversationRepository, 'commitTurn')
      .mockResolvedValue({ id: 'message' } as never);

    await collect('Tell me about Christopher Nolan.');

    expect(commit).toHaveBeenCalledOnce();
    const call = commit.mock.calls[0]!;
    expect(call.slice(0, 3)).toEqual([
      'conversation',
      'Tell me about Christopher Nolan.',
      'Christopher Nolan directed Inception.',
    ]);
    const metadata = call[3]?.metadata as Record<string, unknown>;
    expect(metadata.contextEntry).toBeDefined();
  });

  it('does not report completion when atomic persistence fails', async () => {
    arrangeSuccessfulPipeline();
    vi.spyOn(ConversationRepository, 'findOwned').mockResolvedValue({
      id: 'conversation',
      status: 'ACTIVE',
      messages: [],
    } as never);
    vi.spyOn(ConversationRepository, 'commitTurn').mockRejectedValue(
      new Error('database unavailable'),
    );

    await expect(collect('Tell me about Christopher Nolan.')).rejects.toThrow(
      'database unavailable',
    );
  });
});
