import { describe, expect, it } from 'vitest';
import { INTENT_HYPOTHESES, Intent } from '@/interfaces/query-understanding';
import { QueryPreprocessingService } from '@/services/chat/preprocessing';
import { PromptTemplateRegistry } from '@/services/chat/prompt-assembly';
import { QueryUnderstandingService } from '@/services/chat/query-understanding';
import { ChatRetrievalService } from '@/services/chat/retrieval';

describe('QueryUnderstandingService', () => {
  it('keeps general chat limited to genuine greeting requests', () => {
    expect(
      INTENT_HYPOTHESES.find(({ intent }) => intent === Intent.GENERAL_CHAT)?.hypothesis,
    ).toBe(
      'The user is greeting the assistant, saying hello, or asking how the assistant is doing.',
    );
  });

  it('returns only intent, task, entities, and supported filters', async () => {
    const result = await QueryUnderstandingService.understand(
      QueryPreprocessingService.process(
        'Recommend French science-fiction movies directed by Denis Villeneuve after 2010',
      ),
      { classifyIntent: async () => Intent.RECOMMENDATION },
    );

    expect(Object.keys(result).sort()).toEqual(['entities', 'filters', 'intent', 'task']);
    expect(result).toMatchObject({
      intent: Intent.RECOMMENDATION,
      task: 'MOVIE_RECOMMENDATION',
      filters: {
        genre: ['Science Fiction'],
        language: 'French',
        director: 'Denis Villeneuve',
        year: { gt: 2010 },
      },
    });
  });

  it('merges resolver entities without producing a second query representation', async () => {
    const result = await QueryUnderstandingService.understand(
      QueryPreprocessingService.process('Who directed The Dark Knight?'),
      { classifyIntent: async () => Intent.MOVIE_FACT },
      {
        status: 'RESOLVED',
        rawQuery: 'Who directed it?',
        resolvedQuery: 'Who directed The Dark Knight?',
        resolvedEntities: [
          { type: 'MOVIE', name: 'The Dark Knight', normalizedName: 'The Dark Knight' },
        ],
        conversationReferences: [],
        pendingClarification: null,
      },
    );

    expect(result.entities).toContainEqual({ type: 'MOVIE', name: 'The Dark Knight' });
    expect(result).not.toHaveProperty('retrievalStrategy');
    expect(result).not.toHaveProperty('confidence');
    expect(result).not.toHaveProperty('executionPlan');
  });

  it.each([
    [
      'Tell me about The Dark Knight.',
      Intent.EXPLANATION,
      'RAG_QUESTION',
      'HYBRID',
      'RAG_QUESTION',
    ],
    [
      'Tell me about Christopher Nolan.',
      Intent.MOVIE_FACT,
      'RAG_QUESTION',
      'HYBRID',
      'RAG_QUESTION',
    ],
    [
      'Tell me about Wolverine.',
      Intent.MOVIE_FACT,
      'RAG_QUESTION',
      'HYBRID',
      'RAG_QUESTION',
    ],
    [
      'Compare Inception and Interstellar.',
      Intent.COMPARISON,
      'MOVIE_COMPARISON',
      'HYBRID',
      'MOVIE_COMPARISON',
    ],
    [
      'Recommend Christopher Nolan movies.',
      Intent.RECOMMENDATION,
      'MOVIE_RECOMMENDATION',
      'HYBRID',
      'MOVIE_RECOMMENDATION',
    ],
    ['Hi, how are you?', Intent.GENERAL_CHAT, 'GREETING', 'NONE', 'GREETING'],
  ] as const)(
    'routes %s through query understanding, retrieval, and prompting',
    async (query, intent, task, strategy, template) => {
      const canonical = QueryPreprocessingService.process(query);
      const understanding = await QueryUnderstandingService.understand(canonical, {
        classifyIntent: async () => intent,
      });
      const retrieval = await ChatRetrievalService.retrieve(canonical, understanding, {
        retrievers: [],
      });
      const selected = PromptTemplateRegistry.get(understanding.task).name;

      expect(understanding.task).toBe(task);
      expect(retrieval.strategy).toBe(strategy);
      expect(selected).toBe(template);
    },
  );
});
