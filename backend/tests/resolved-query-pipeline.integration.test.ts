import { describe, expect, it, vi } from 'vitest';
import type { ConversationState } from '@/interfaces/conversations';
import type { LLMGateway, LlmChatRequest } from '@/interfaces/llm';
import { Intent, type QueryAnalysisResult } from '@/interfaces/query-understanding';
import { ContextAssemblyEngine } from '@/services/context-assembly';
import { ConversationStateService } from '@/services/conversations/conversation-state.service.js';
import { TurnOrchestrator } from '@/services/conversations/conversation-pipeline.service.js';
import { LLMGenerationEngine } from '@/services/generation';
import type { CanonicalQuery } from '@/services/preprocessing';
import { PromptAssemblyEngine } from '@/services/prompt-assembly';
import { TaskPlanner } from '@/services/query-understanding';

const analysis: QueryAnalysisResult = Object.freeze({
  intent: Intent.MOVIE_FACT,
  task: 'RAG_QUESTION',
  emotion: 'neutral',
  sentiment: 'NEUTRAL',
  entities: Object.freeze([]),
  constraints: Object.freeze({}),
  retrievalStrategy: 'HYBRID',
  intentConfidence: 0.99,
  emotionConfidence: 0.99,
  deterministicConfidence: 0.99,
  overallConfidence: 0.99,
  confidence: 0.99,
});

const cases: ReadonlyArray<{
  rawQuery: string;
  resolvedQuery: string;
  state: Partial<ConversationState>;
}> = [
  {
    rawQuery: 'Who directed it?',
    resolvedQuery: 'Who directed Interstellar?',
    state: { activeMovie: 'Interstellar', activeMovies: ['Interstellar'] },
  },
  {
    rawQuery: 'Who played the main character in that movie?',
    resolvedQuery: 'Who played the main character in Interstellar?',
    state: { activeMovie: 'Interstellar', activeMovies: ['Interstellar'] },
  },
  {
    rawQuery: 'Tell me more about the second one.',
    resolvedQuery: 'Tell me more about Contact.',
    state: {
      activeMovie: 'Contact',
      activeMovies: ['Arrival', 'Contact'],
      comparisonEntities: ['Arrival', 'Contact'],
      lastComparedMovies: ['Arrival', 'Contact'],
    },
  },
  {
    rawQuery: 'Make it darker.',
    resolvedQuery: 'Make it darker.',
    state: {
      activeMovie: 'Alien',
      activeMovies: ['Alien'],
      previousTask: 'MOVIE_RECOMMENDATION',
      previousConstraints: { genre: ['Horror'] },
    },
  },
  {
    rawQuery: 'How does it compare to the first one?',
    resolvedQuery: 'How does Contact compare to Arrival?',
    state: {
      activeMovie: 'Contact',
      activeMovies: ['Arrival', 'Contact'],
      comparisonEntities: ['Arrival', 'Contact'],
      lastComparedMovies: ['Arrival', 'Contact'],
    },
  },
];

describe('resolved canonical query production pipeline', () => {
  it.each(cases)(
    'sends "$resolvedQuery" to the provider for "$rawQuery"',
    async ({ rawQuery, resolvedQuery, state }) => {
      const providerRequests: LlmChatRequest[] = [];
      const chat = vi.fn(async (request: LlmChatRequest) => {
        providerRequests.push(request);
        console.info(
          '[resolved-query-regression] final provider request',
          JSON.stringify(request),
        );

        return 'Grounded response.';
      });
      const provider: LLMGateway = {
        name: 'groq',
        model: 'resolved-query-test',
        initialize: async () => undefined,
        chat,
        stream: async function* () {
          yield 'Grounded response.';
        },
      };
      const downstreamQueries: CanonicalQuery[] = [];
      const remember = (canonical: CanonicalQuery) => {
        downstreamQueries.push(canonical);

        return canonical;
      };

      const result = await TurnOrchestrator.run(
        {
          query: rawQuery,
          history: [],
          state: { ...ConversationStateService.empty(), ...state },
        },
        {
          analyze: async (canonical) => {
            remember(canonical);

            return analysis;
          },
          plan: (canonical, received) =>
            TaskPlanner.plan(remember(canonical), received),
          retrieve: async (canonical, received) => {
            remember(canonical);

            return {
              strategy: received.retrievalStrategy,
              chunks: [],
              retrievalTimeMs: 1,
              totalChunks: 0,
              confidence: 1,
            };
          },
          assembleContext: async (canonical, received, retrieval) =>
            ContextAssemblyEngine.assemble(remember(canonical), received, { retrieval }),
          assemblePrompt: (canonical, received, context) =>
            PromptAssemblyEngine.assemble(remember(canonical), received, context),
          generatePrompt: (prompt) =>
            LLMGenerationEngine.generate(prompt, { providers: [provider] }),
          postprocess: (generation) => ({
            message: generation.response,
            citations: [],
            sources: [],
            metadata: {},
          }),
        },
      );

      expect(result.status).toBe('SUCCESS');
      expect(result.query).toBe(rawQuery);
      expect(downstreamQueries).toHaveLength(5);
      expect(downstreamQueries.every((query) => query === downstreamQueries[0])).toBe(true);
      expect(downstreamQueries[0]).toMatchObject({ originalQuery: resolvedQuery });
      expect(chat).toHaveBeenCalledOnce();
      expect(providerRequests[0]?.messages.at(-1)).toEqual({
        role: 'user',
        content: resolvedQuery,
      });
      if (rawQuery !== resolvedQuery)
        expect(providerRequests[0]?.messages.at(-1)?.content).not.toBe(rawQuery);
    },
  );
});
