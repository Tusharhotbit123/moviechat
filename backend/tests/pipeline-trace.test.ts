import { setTimeout as delay } from 'node:timers/promises';
import { describe, expect, it, vi } from 'vitest';
import { PipelineTrace, getRequestLogContext, runWithRequestLogContext } from '@/logger';
import { Intent, type QueryAnalysisResult } from '@/interfaces/query-understanding';
import { ConversationStateService } from '@/services/chat/conversation/conversation-state.service.js';
import { TurnOrchestrator } from '@/services/chat/conversation/conversation-pipeline.service.js';
import { TaskPlanner } from '@/services/chat/query-understanding';

const analysis: QueryAnalysisResult = Object.freeze({
  intent: Intent.GENERAL_CHAT,
  task: 'GREETING',
  emotion: 'neutral',
  sentiment: 'NEUTRAL',
  entities: Object.freeze([]),
  constraints: Object.freeze({}),
  retrievalStrategy: 'NONE',
  intentConfidence: 0.99,
  emotionConfidence: 0.99,
  deterministicConfidence: 0.99,
  overallConfidence: 0.99,
  confidence: 0.99,
});

const input = {
  query: 'Hi',
  history: [],
  state: ConversationStateService.empty(),
};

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
    const stage = vi.spyOn(PipelineTrace, 'stage');

    const result = await TurnOrchestrator.run(input, {
      analyze: async () => analysis,
      plan: (canonical, result) => TaskPlanner.plan(canonical, result),
      retrieve: async () => ({
        strategy: 'NONE',
        chunks: [],
        retrievalTimeMs: 1,
        totalChunks: 0,
        confidence: 1,
      }),
      assembleContext: async () => ({
        blocks: [],
        estimatedTokens: 0,
        totalBlocks: 0,
        processingTimeMs: 1,
      }),
      assemblePrompt: () => ({
        template: 'GREETING',
        systemPrompt: 'System',
        userPrompt: 'Hi',
        estimatedTokens: 2,
      }),
      generatePrompt: async () => ({
        response: 'Hello!',
        model: 'test-model',
        provider: 'test-provider',
        inputTokens: 2,
        outputTokens: 2,
        generationTimeMs: 1,
        finishReason: 'stop',
      }),
      postprocess: () => ({
        message: 'Hello!',
        citations: [],
        sources: [],
        metadata: {},
      }),
    });

    expect(result.status).toBe('SUCCESS');
    expect(stage.mock.calls.map(([name]) => name)).toEqual([
      'PREPROCESS',
      'CONVERSATION RESOLVER',
      'QUERY ANALYSIS',
      'TASK PLANNER',
      'RETRIEVAL',
      'CONTEXT',
      'PROMPT',
      'GENERATION',
      'RESPONSE',
    ]);
  });

  it('attributes a failure to the stage that stopped the pipeline', async () => {
    const failure = vi.spyOn(PipelineTrace, 'failure');

    const result = await TurnOrchestrator.run(input, {
      analyze: async () => analysis,
      plan: (canonical, result) => TaskPlanner.plan(canonical, result),
      retrieve: async () => {
        throw new Error('retrieval unavailable');
      },
    });

    expect(result.status).toBe('RETRIEVAL_FAILURE');
    expect(failure).toHaveBeenCalledWith(
      'RETRIEVAL',
      expect.objectContaining({ message: 'retrieval unavailable' }),
      expect.any(Number),
    );
  });
});
