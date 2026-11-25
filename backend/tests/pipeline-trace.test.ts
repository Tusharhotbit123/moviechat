import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Intent, type QueryUnderstanding } from '@/interfaces/query-understanding';
import { PipelineTrace, getRequestLogContext, runWithRequestLogContext } from '@/logger';
import { ContextAssemblyEngine } from '@/services/chat/context-assembly';
import { ConversationService } from '@/services/chat/conversation/conversation.service.js';
import { LLMGenerationEngine } from '@/services/chat/generation';
import { ResponsePostProcessingEngine } from '@/services/chat/postprocessing';
import { PromptAssemblyEngine } from '@/services/chat/prompt-assembly';
import { QueryUnderstandingService } from '@/services/chat/query-understanding';
import { ChatRetrievalService } from '@/services/chat/retrieval';

const understanding: QueryUnderstanding = Object.freeze({
  intent: Intent.GENERAL_CHAT,
  task: 'GREETING',
  entities: Object.freeze([]),
  filters: Object.freeze({}),
});

const input = { query: 'Hi', history: [], context: [] };

const successfulStages = () => {
  vi.spyOn(QueryUnderstandingService, 'understand').mockResolvedValue(understanding);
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
    userPrompt: 'Hi',
    estimatedTokens: 2,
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
  vi.spyOn(ResponsePostProcessingEngine, 'process').mockReturnValue({
    message: 'Hello!',
    citations: [],
    sources: [],
    metadata: {},
  });
};

afterEach(() => vi.restoreAllMocks());

describe('request-scoped pipeline tracing', () => {
  it('keeps concurrent request IDs isolated across asynchronous work', async () => {
    const read = (requestId: string, wait: number) =>
      runWithRequestLogContext(
        { requestId, requestStartedAt: performance.now() },
        async () => {
          await delay(wait);

          return getRequestLogContext()?.requestId;
        },
      );

    await expect(
      Promise.all([read('request-a', 5), read('request-b', 1)]),
    ).resolves.toEqual(['request-a', 'request-b']);
    expect(getRequestLogContext()).toBeUndefined();
  });

  it('records every successful pipeline stage at the existing engine boundaries', async () => {
    successfulStages();
    const stage = vi.spyOn(PipelineTrace, 'stage');
    const result = await ConversationService.runTurn(input);

    expect(result.status).toBe('SUCCESS');
    expect(stage.mock.calls.map(([name]) => name)).toEqual([
      'PREPROCESS',
      'CONVERSATION RESOLVER',
      'QUERY UNDERSTANDING',
      'RETRIEVAL',
      'CONTEXT',
      'PROMPT',
      'GENERATION',
      'RESPONSE',
    ]);
  });

  it('attributes a failure to the stage that stopped the pipeline', async () => {
    vi.spyOn(QueryUnderstandingService, 'understand').mockResolvedValue(understanding);
    vi.spyOn(ChatRetrievalService, 'retrieve').mockRejectedValue(
      new Error('retrieval unavailable'),
    );
    const failure = vi.spyOn(PipelineTrace, 'failure');
    const result = await ConversationService.runTurn(input);

    expect(result.status).toBe('RETRIEVAL_FAILURE');
    expect(failure).toHaveBeenCalledWith(
      'RETRIEVAL',
      expect.objectContaining({ message: 'retrieval unavailable' }),
      expect.any(Number),
    );
  });
});
