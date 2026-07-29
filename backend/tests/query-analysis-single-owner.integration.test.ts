import { describe, expect, it, vi } from 'vitest';
import {
  Intent,
  type QueryAnalysisResult,
} from '@/interfaces/query-understanding';
import { TurnOrchestrator } from '@/services/chat';
import { ConversationStateService } from '@/services/conversations';
import type { CanonicalQuery } from '@/services/preprocessing';
import { TaskPlanner } from '@/services/query-understanding';

const cases: Array<{
  query: string;
  analysis: QueryAnalysisResult;
}> = [
  {
    query: 'Recommend a movie.',
    analysis: {
      intent: Intent.RECOMMENDATION,
      task: 'MOVIE_RECOMMENDATION',
      emotion: 'neutral',
      sentiment: 'NEUTRAL',
      entities: [],
      constraints: {},
      retrievalStrategy: 'HYBRID',
      intentConfidence: 0.94,
      emotionConfidence: 0.94,
      deterministicConfidence: 0.94,
      overallConfidence: 0.94,
      confidence: 0.94,
    },
  },
  {
    query: 'Explain Interstellar.',
    analysis: {
      intent: Intent.EXPLANATION,
      task: 'RAG_QUESTION',
      emotion: 'curiosity',
      sentiment: 'NEUTRAL',
      entities: [{
        type: 'MOVIE',
        value: 'Interstellar',
        normalizedValue: 'Interstellar',
        confidence: 0.97,
      }],
      constraints: {},
      retrievalStrategy: 'HYBRID',
      intentConfidence: 0.95,
      emotionConfidence: 0.95,
      deterministicConfidence: 0.95,
      overallConfidence: 0.95,
      confidence: 0.95,
    },
  },
  {
    query: 'How many movies do you know?',
    analysis: {
      intent: Intent.DISCOVERY,
      task: 'DATABASE_STATISTICS',
      emotion: 'curiosity',
      sentiment: 'NEUTRAL',
      entities: [],
      constraints: {},
      retrievalStrategy: 'KEYWORD',
      intentConfidence: 0.92,
      emotionConfidence: 0.92,
      deterministicConfidence: 0.92,
      overallConfidence: 0.92,
      confidence: 0.92,
    },
  },
  {
    query: 'Hi',
    analysis: {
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
    },
  },
];

describe('Query Analysis single-owner production pipeline', () => {
  it.each(cases)(
    'analyzes "$query" once and passes the same immutable result to every stage',
    async ({ query, analysis }) => {
      const immutable = Object.freeze({
        ...analysis,
        entities: Object.freeze([...analysis.entities]),
        constraints: Object.freeze({ ...analysis.constraints }),
      });
      const analyze = vi.fn(async () => immutable);
      const seen: QueryAnalysisResult[] = [];
      const plan = vi.fn((canonical: CanonicalQuery, received: QueryAnalysisResult) => {
        seen.push(received);

        return TaskPlanner.plan(canonical, received);
      });
      const retrieve = vi.fn(async (_canonical, received: QueryAnalysisResult) => {
        seen.push(received);

        return {
          strategy: received.retrievalStrategy,
          chunks: [],
          retrievalTimeMs: 1,
          totalChunks: 0,
          confidence: 1,
        };
      });
      const assembleContext = vi.fn(async (_canonical, received: QueryAnalysisResult) => {
        seen.push(received);

        return {
          blocks: [],
          estimatedTokens: 0,
          totalBlocks: 0,
          processingTimeMs: 1,
        };
      });
      const assemblePrompt = vi.fn((_canonical, received: QueryAnalysisResult) => {
        seen.push(received);

        return {
          template: received.task === 'GREETING' ? 'GREETING' as const : 'RAG_QUESTION' as const,
          systemPrompt: 'System',
          userPrompt: query,
          estimatedTokens: 2,
        };
      });
      const postprocess = vi.fn((_generation, _retrieval, received: QueryAnalysisResult) => {
        seen.push(received);

        return { message: 'ok', citations: [], sources: [], metadata: {} };
      });

      const result = await TurnOrchestrator.run({
        query,
        history: [],
        state: ConversationStateService.empty(),
      }, {
        analyze,
        plan,
        retrieve,
        assembleContext,
        assemblePrompt,
        generatePrompt: async () => ({
          response: 'ok',
          model: 'test',
          provider: 'test',
          inputTokens: 1,
          outputTokens: 1,
          generationTimeMs: 1,
          finishReason: 'stop',
        }),
        postprocess,
      });

      expect(result.status).toBe('SUCCESS');
      expect(analyze).toHaveBeenCalledOnce();
      expect(seen).toHaveLength(5);
      expect(seen.every((received) => received === immutable)).toBe(true);
      expect(Object.isFrozen(immutable)).toBe(true);
      expect(Object.isFrozen(immutable.entities)).toBe(true);
      expect(Object.isFrozen(immutable.constraints)).toBe(true);
    },
  );
});
