import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PipelineTrace, getRequestLogContext, runWithRequestLogContext } from '@/logger';
import { ConversationService } from '@/services/chat/conversation/conversation.service.js';
import { LLMGenerationEngine } from '@/services/chat/generation';
import { RetrievalService } from '@/services/chat/retrieval/retrieval.service.js';

const input = { query: 'Hi', history: [] };

const generation = {
  response: 'Hello! Ask me anything about movies.',
  model: 'test',
  provider: 'test',
  inputTokens: 1,
  outputTokens: 1,
  generationTimeMs: 1,
  finishReason: 'stop' as const,
};

const noEvidence = () =>
  vi.spyOn(RetrievalService, 'retrieve').mockResolvedValue({
    chunks: [],
    matched: [],
    topSimilarity: 0.2,
    relevant: false,
    candidates: 0,
  });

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

  it('records every pipeline stage in order', async () => {
    noEvidence();
    vi.spyOn(LLMGenerationEngine, 'generate').mockResolvedValue(generation);
    const stage = vi.spyOn(PipelineTrace, 'stage');
    const result = await ConversationService.runTurn(input);

    expect(result.status).toBe('SUCCESS');
    expect(result.answer).toBe('Hello! Ask me anything about movies.');
    expect(stage.mock.calls.map(([name]) => name)).toEqual([
      'PREPROCESS',
      'RETRIEVAL',
      'PROMPT',
      'GENERATION',
      'GROUNDING',
      'RESPONSE',
    ]);
  });

  it('attributes a generation failure to the pipeline and returns the failure reply', async () => {
    noEvidence();
    vi.spyOn(LLMGenerationEngine, 'generate').mockRejectedValue(
      new Error('provider unavailable'),
    );
    const failure = vi.spyOn(PipelineTrace, 'failure');
    const result = await ConversationService.runTurn(input);

    expect(result.status).toBe('GENERATION_FAILURE');
    expect(failure).toHaveBeenCalledWith(
      'CONTEXT_PROMPT_GENERATION_OR_RESPONSE',
      expect.objectContaining({ message: 'provider unavailable' }),
      expect.any(Number),
    );
  });
});
