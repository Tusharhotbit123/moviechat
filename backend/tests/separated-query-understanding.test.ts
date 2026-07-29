import { describe, expect, it } from 'vitest';
import type { ActiveContext, ContextResolution } from '@/interfaces/query-understanding';
import {
  EntityExtractionEngine,
  MovieQueryIRCompiler,
  SemanticIntentEngine,
} from '@/services/query-understanding';

const emptyContext: ActiveContext = {
  currentMovie: null,
  currentMovies: [],
  currentFranchise: null,
  currentPeople: [],
  currentRecommendationList: [],
  currentComparison: [],
  currentGenre: null,
  currentTopic: 'GENERAL_CHAT',
  previousSemanticFrame: null,
};

const contextResolution = (
  query: string,
  overrides: Partial<ContextResolution> = {},
): ContextResolution => ({
  originalQuery: query,
  dependency: 'INDEPENDENT',
  resolvedEntities: [],
  resolvedPronouns: {},
  activeContext: emptyContext,
  rewrittenQuery: query,
  confidence: 0.96,
  ...overrides,
});

describe('separated query-understanding stages', () => {
  it('extracts only the movie entity and never the surrounding fact request', () => {
    const originalQuery = 'What were the budget and awards of Titanic?';
    const result = EntityExtractionEngine.extract({
      originalQuery,
      resolvedQuery: originalQuery,
      resolvedContextEntities: [],
      conversationContext: emptyContext,
    });

    expect(result.entities).toEqual([
      expect.objectContaining({
        type: 'MOVIE',
        value: 'Titanic',
        normalizedValue: 'Titanic',
      }),
    ]);
    expect(originalQuery).toBe('What were the budget and awards of Titanic?');
  });

  it.each([
    ['Suggest a comedy.', 'GENRE', 'Comedy'],
    ['Recommend something with a happy ending.', null, null],
    ['I want a feel-good movie.', null, null],
    ['Recommend movies like Interstellar.', 'MOVIE', 'Interstellar'],
    ['Best Nolan movies.', 'DIRECTOR', 'Christopher Nolan'],
    ['Suggest a thriller under two hours.', 'GENRE', 'Thriller'],
  ])('keeps recommendation preferences out of entities: %s', (
    query,
    expectedType,
    expectedValue,
  ) => {
    const result = EntityExtractionEngine.extract({
      originalQuery: query,
      resolvedQuery: query,
      resolvedContextEntities: [],
      conversationContext: emptyContext,
    });

    if (!expectedType) expect(result.entities).toEqual([]);
    else expect(result.entities).toContainEqual(expect.objectContaining({
      type: expectedType,
      normalizedValue: expectedValue,
    }));
  });

  it('classifies a multi-property request without emitting entities or retrieval', () => {
    const semantic = SemanticIntentEngine.understand({
      originalQuery: 'What were the budget and awards of Titanic?',
      resolvedQuery: 'What were the budget and awards of Titanic?',
      conversationContext: emptyContext,
      extractedEntities: [{
        type: 'MOVIE',
        value: 'Titanic',
        normalizedValue: 'Titanic',
        confidence: 0.99,
      }],
    });

    expect(semantic).toEqual(expect.objectContaining({
      task: 'FACT_COLLECTION',
      properties: ['BUDGET', 'AWARDS'],
      section: null,
    }));
    expect(semantic).not.toHaveProperty('entities');
    expect(semantic).not.toHaveProperty('retrievalStrategy');
  });

  it.each([
    ['Give me a detailed summary of Titanic', 'SUMMARY'],
    ['Tell me facts about Titanic', 'FACT_COLLECTION'],
    ['Suggest a thriller under two hours', 'RECOMMENDATION'],
  ] as const)('classifies semantic task %s', (query, expectedTask) => {
    const semantic = SemanticIntentEngine.understand({
      originalQuery: query,
      resolvedQuery: query,
      conversationContext: emptyContext,
      extractedEntities: [],
    });

    expect(semantic.task).toBe(expectedTask);
  });

  it('compiles structured stage outputs without reinterpreting the query', () => {
    const query = 'opaque input that contains no compiler-readable semantics';
    const ir = MovieQueryIRCompiler.compile({
      originalQuery: query,
      resolvedQuery: query,
      contextResolution: contextResolution(query),
      extractedEntities: [{
        type: 'MOVIE',
        value: 'Titanic',
        normalizedValue: 'Titanic',
        confidence: 0.99,
      }],
      semanticIntent: {
        task: 'FACT_COLLECTION',
        properties: ['BUDGET', 'AWARDS'],
        section: null,
        constraints: {},
        relationships: [],
        confidence: 0.98,
      },
    });

    expect(ir).toMatchObject({
      task: 'MOVIE_FACT',
      normalizedQuery: query,
      properties: ['BUDGET', 'AWARDS'],
      section: null,
      primaryEntity: { normalizedValue: 'Titanic' },
    });
  });

  it('assigns topic shifts only after explicit entities have been extracted', () => {
    const query = 'Explain Interstellar';
    const ir = MovieQueryIRCompiler.compile({
      originalQuery: query,
      resolvedQuery: query,
      contextResolution: contextResolution(query, {
        activeContext: { ...emptyContext, currentMovie: 'Arrival' },
      }),
      extractedEntities: [{
        type: 'MOVIE',
        value: 'Interstellar',
        normalizedValue: 'Interstellar',
        confidence: 0.99,
      }],
      semanticIntent: {
        task: 'EXPLANATION',
        properties: [],
        section: null,
        constraints: {},
        relationships: [],
        confidence: 0.98,
      },
    });

    expect(ir.conversation.dependency).toBe('TOPIC_SHIFT');
  });
});
