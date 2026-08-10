import { describe, expect, it, vi } from 'vitest';
import type { ConversationResolutionResult } from '@/interfaces/conversations';
import { Intent, type QueryAnalysisResult } from '@/interfaces/query-understanding';
import { ConversationStateService } from '@/services/chat/conversation/conversation-state.service.js';
import { TurnOrchestrator } from '@/services/chat/conversation/conversation-pipeline.service.js';
import type { CanonicalQuery } from '@/services/chat/preprocessing';
import { TaskPlanner } from '@/services/chat/query-understanding';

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
      entities: [
        {
          type: 'MOVIE',
          value: 'Interstellar',
          normalizedValue: 'Interstellar',
          confidence: 0.97,
        },
      ],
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
        const count = received.task === 'MOVIE_RECOMMENDATION'
          || received.task === 'MOVIE_COMPARISON' ? 2
          : received.retrievalStrategy === 'NONE' ? 0 : 1;

        return {
          strategy: received.retrievalStrategy,
          chunks: Array.from({ length: count }, (_, index) => ({
            id: `evidence-${index}`,
            movieTitle: 'Grounded Evidence',
            source: 'wikipedia:test',
            score: 0.9,
            text: 'Grounded Evidence is supported.',
          })),
          retrievalTimeMs: 1,
          totalChunks: count,
          confidence: count ? 0.9 : 0,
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
          template:
            received.task === 'GREETING'
              ? ('GREETING' as const)
              : ('RAG_QUESTION' as const),
          systemPrompt: 'System',
          userPrompt: query,
          estimatedTokens: 2,
        };
      });
      const postprocess = vi.fn(
        (_generation, _retrieval, received: QueryAnalysisResult) => {
          seen.push(received);

          return { message: 'Grounded Evidence is supported.', citations: [], sources: [], metadata: {} };
        },
      );

      const result = await TurnOrchestrator.run(
        {
          query,
          history: [],
          state: ConversationStateService.empty(),
        },
        {
          analyze,
          plan,
          retrieve,
          assembleContext,
          assemblePrompt,
          generatePrompt: async () => ({
            response: 'Grounded Evidence is supported.',
            model: 'test',
            provider: 'test',
            inputTokens: 1,
            outputTokens: 1,
            generationTimeMs: 1,
            finishReason: 'stop',
          }),
          postprocess,
        },
      );

      expect(result.status).toBe('SUCCESS');
      expect(analyze).toHaveBeenCalledOnce();
      expect(seen).toHaveLength(5);
      expect(seen.every((received) => received === immutable)).toBe(true);
      expect(Object.isFrozen(immutable)).toBe(true);
      expect(Object.isFrozen(immutable.entities)).toBe(true);
      expect(Object.isFrozen(immutable.constraints)).toBe(true);
    },
  );

  it('resolves follow-up entities once and passes the explicit query to every downstream stage', async () => {
    const analysis: QueryAnalysisResult = Object.freeze({
      intent: Intent.ENTITY_INFO,
      task: 'METADATA_QUERY',
      emotion: 'neutral',
      sentiment: 'NEUTRAL',
      entities: Object.freeze([
        Object.freeze({
          type: 'MOVIE',
          value: 'Interstellar',
          normalizedValue: 'Interstellar',
          confidence: 0.98,
        }),
      ]),
      constraints: Object.freeze({}),
      retrievalStrategy: 'EXACT_ENTITY',
      intentConfidence: 0.95,
      emotionConfidence: 0.9,
      deterministicConfidence: 0.98,
      overallConfidence: 0.95,
      confidence: 0.95,
    });
    const canonicalQueries: CanonicalQuery[] = [];
    const analyze = vi.fn(
      async (canonical: CanonicalQuery, resolution: ConversationResolutionResult) => {
        expect(canonical.originalQuery).toBe('What is the budget of Interstellar?');
        expect(canonical.normalizedQuery).toBe('what is the budget of interstellar?');
        expect(resolution.resolvedEntities.map(({ name }) => name)).toEqual([
          'Interstellar',
        ]);

        return analysis;
      },
    );
    const remember = (canonical: CanonicalQuery) => canonicalQueries.push(canonical);

    const result = await TurnOrchestrator.run(
      {
        query: 'What is the budget of it?',
        history: [],
        state: {
          ...ConversationStateService.empty(),
          activeMovie: 'Interstellar',
          activeMovies: ['Interstellar'],
        },
      },
      {
        analyze,
        plan: (canonical, received) => {
          remember(canonical);

          return TaskPlanner.plan(canonical, received);
        },
        retrieve: async (canonical, received) => {
          remember(canonical);
          expect(received).toBe(analysis);
          expect(received.entities[0]?.normalizedValue).toBe('Interstellar');

          return {
            strategy: received.retrievalStrategy,
            chunks: [{
              id: 'budget-evidence',
              source: 'wikipedia:test',
              score: 0.9,
              text: 'The budget was $165 million.',
            }],
            retrievalTimeMs: 1,
            totalChunks: 1,
            confidence: 0.9,
          };
        },
        assembleContext: async (canonical) => {
          remember(canonical);

          return {
            blocks: [],
            estimatedTokens: 0,
            totalBlocks: 0,
            processingTimeMs: 1,
          };
        },
        assemblePrompt: (canonical) => {
          remember(canonical);

          return {
            template: 'METADATA_QUERY',
            systemPrompt: 'System',
            userPrompt: canonical.normalizedQuery,
            estimatedTokens: 2,
          };
        },
        generatePrompt: async () => ({
          response: 'The budget was $165 million.',
          model: 'test',
          provider: 'test',
          inputTokens: 1,
          outputTokens: 1,
          generationTimeMs: 1,
          finishReason: 'stop',
        }),
        postprocess: () => ({
          message: 'The budget was $165 million.',
          citations: [],
          sources: [],
          metadata: {},
        }),
      },
    );

    expect(result.status).toBe('SUCCESS');
    expect(analyze).toHaveBeenCalledOnce();
    expect(canonicalQueries).toHaveLength(4);
    expect(
      canonicalQueries.every(
        ({ normalizedQuery }) =>
          normalizedQuery === 'what is the budget of interstellar?',
      ),
    ).toBe(true);
    expect(result.plan?.entities).toEqual(['Interstellar']);
    expect(result.stateAfter.previousQueryIntent).toBe(Intent.ENTITY_INFO);
    expect(result.stateAfter.previousTask).toBe('METADATA_QUERY');
  });
});
