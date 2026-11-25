import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ConversationContextEntry } from '@/interfaces/conversations';
import { Intent, type QueryUnderstanding } from '@/interfaces/query-understanding';
import { ContextAssemblyEngine } from '@/services/chat/context-assembly';
import { ConversationService } from '@/services/chat/conversation';
import { LLMGenerationEngine } from '@/services/chat/generation';
import { ResponsePostProcessingEngine } from '@/services/chat/postprocessing';
import { PromptAssemblyEngine } from '@/services/chat/prompt-assembly';
import { QueryUnderstandingService } from '@/services/chat/query-understanding';
import { ChatRetrievalService } from '@/services/chat/retrieval';

const understanding: QueryUnderstanding = Object.freeze({
  intent: Intent.MOVIE_FACT,
  task: 'RAG_QUESTION',
  entities: Object.freeze([]),
  filters: Object.freeze({}),
});

const entry = (values: Partial<ConversationContextEntry>): ConversationContextEntry => ({
  entities: [],
  groups: [],
  carryover: null,
  ...values,
});

const cases: ReadonlyArray<{
  rawQuery: string;
  resolvedQuery: string;
  context: readonly ConversationContextEntry[];
}> = [
  {
    rawQuery: 'Who directed it?',
    resolvedQuery: 'Who directed Interstellar?',
    context: [
      entry({ entities: [{ type: 'MOVIE', name: 'Interstellar', role: 'subject' }] }),
    ],
  },
  {
    rawQuery: 'Who played the main character in that movie?',
    resolvedQuery: 'Who played the main character in Interstellar?',
    context: [
      entry({ entities: [{ type: 'MOVIE', name: 'Interstellar', role: 'subject' }] }),
    ],
  },
  {
    rawQuery: 'Tell me more about the second one.',
    resolvedQuery: 'Tell me more about Contact.',
    context: [
      entry({
        groups: [{ type: 'MOVIE', kind: 'comparison', members: ['Arrival', 'Contact'] }],
      }),
    ],
  },
];

afterEach(() => vi.restoreAllMocks());

describe('resolved canonical query production pipeline', () => {
  it.each(cases)(
    'sends "$resolvedQuery" through every downstream stage for "$rawQuery"',
    async ({ rawQuery, resolvedQuery, context }) => {
      const seen: string[] = [];
      vi.spyOn(QueryUnderstandingService, 'understand').mockImplementation(
        async (canonical) => {
          seen.push(canonical.originalQuery);

          return understanding;
        },
      );
      vi.spyOn(ChatRetrievalService, 'retrieve').mockImplementation(async (canonical) => {
        seen.push(canonical.originalQuery);

        return {
          strategy: 'HYBRID',
          chunks: [
            {
              id: 'evidence',
              source: 'wikipedia:test',
              score: 0.9,
              text: 'The supplied evidence supports this answer.',
            },
          ],
          retrievalTimeMs: 1,
          totalChunks: 1,
          confidence: 0.9,
        };
      });
      vi.spyOn(ContextAssemblyEngine, 'assemble').mockImplementation(
        async (canonical) => {
          seen.push(canonical.originalQuery);

          return {
            blocks: [
              {
                type: 'retrieval',
                source: 'wikipedia:test',
                priority: 90,
                content: 'The supplied evidence supports this answer.',
                evidenceId: 'evidence',
              },
            ],
            estimatedTokens: 10,
            totalBlocks: 1,
            processingTimeMs: 1,
          };
        },
      );
      vi.spyOn(PromptAssemblyEngine, 'assemble').mockImplementation((canonical) => {
        seen.push(canonical.originalQuery);

        return {
          template: 'RAG_QUESTION',
          systemPrompt: 'System',
          userPrompt: canonical.originalQuery,
          estimatedTokens: 2,
          evidenceIds: ['evidence'],
        };
      });
      const generate = vi.spyOn(LLMGenerationEngine, 'generate').mockResolvedValue({
        response: 'The supplied evidence supports this answer.',
        model: 'test',
        provider: 'test',
        inputTokens: 1,
        outputTokens: 5,
        generationTimeMs: 1,
        finishReason: 'stop',
      });
      vi.spyOn(ResponsePostProcessingEngine, 'process').mockReturnValue({
        message: 'The supplied evidence supports this answer.',
        citations: [],
        sources: [],
        metadata: {},
      });

      const result = await ConversationService.runTurn({
        query: rawQuery,
        history: [],
        context,
      });

      expect(result.status).toBe('SUCCESS');
      expect(seen).toEqual([resolvedQuery, resolvedQuery, resolvedQuery, resolvedQuery]);
      expect(generate.mock.calls[0]?.[0].userPrompt).toBe(resolvedQuery);
    },
  );
});
