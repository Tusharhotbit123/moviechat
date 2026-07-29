import { describe, expect, it } from 'vitest';
import { Intent, ContextEntityResolutionEngine } from '@/services/query-understanding';
import { ConversationStateService } from '@/services/conversations';
import type { ConversationState } from '@/interfaces/conversations';

const stateWith = (overrides: Partial<ConversationState>): ConversationState => ({
  ...ConversationStateService.empty(),
  ...overrides,
});

describe('ContextEntityResolutionEngine', () => {
  it('rewrites an omitted movie in a property follow-up', () => {
    const result = ContextEntityResolutionEngine.resolve(
      'Who are the actors?',
      stateWith({ activeMovie: 'Titanic', activeEntities: ['Titanic'] }),
    );

    expect(result).toMatchObject({
      dependency: 'FOLLOW_UP',
      resolvedEntities: ['Titanic'],
      rewrittenQuery: 'Who are the actors in Titanic?',
    });
  });

  it('resolves cast possessives from topic memory', () => {
    const result = ContextEntityResolutionEngine.resolve(
      'What were their names?',
      stateWith({
        activeMovie: 'Titanic',
        activeEntities: ['Titanic'],
        activeTopic: 'CAST',
      }),
    );

    expect(result.rewrittenQuery).toBe("What were the actors' names in Titanic?");
    expect(result.resolvedPronouns.their).toBe('the cast of Titanic');
  });

  it('resolves a comparison follow-up', () => {
    const result = ContextEntityResolutionEngine.resolve(
      'Which one has better visuals?',
      stateWith({
        lastComparedMovies: ['Interstellar', 'The Core'],
        lastComparisonTurn: 2,
        turnIndex: 3,
      }),
    );

    expect(result.dependency).toBe('FOLLOW_UP');
    expect(result.resolvedEntities).toEqual(['Interstellar', 'The Core']);
    expect(result.rewrittenQuery).toContain('Interstellar or The Core');
  });

  it('resolves why from comparison memory', () => {
    const result = ContextEntityResolutionEngine.resolve(
      'Why?',
      stateWith({
        lastComparedMovies: ['Interstellar', 'The Core'],
        lastComparisonTurn: 4,
        turnIndex: 5,
      }),
    );

    expect(result.rewrittenQuery)
      .toBe('Why is Interstellar considered better than The Core?');
  });

  it('expands recommendation memory into an explicit list', () => {
    const result = ContextEntityResolutionEngine.resolve(
      'Which one should I watch first?',
      stateWith({
        lastRecommendation: ['Interstellar', 'Arrival', 'Solaris', 'Contact'],
        lastRecommendationTurn: 3,
        turnIndex: 4,
      }),
    );

    expect(result.resolvedEntities).toEqual([
      'Interstellar', 'Arrival', 'Solaris', 'Contact',
    ]);
    expect(result.rewrittenQuery).toContain(
      'Interstellar, Arrival, Solaris, or Contact',
    );
  });

  it('leaves explicit entity classification to the extraction/compiler stages', () => {
    const result = ContextEntityResolutionEngine.resolve(
      'What about Interstellar?',
      stateWith({
        lastRecommendation: ['Arrival', 'Solaris'],
        lastRecommendationTurn: 2,
        turnIndex: 3,
      }),
    );

    expect(result.dependency).toBe('INDEPENDENT');
    expect(result.resolvedEntities).toEqual([]);
    expect(result.rewrittenQuery).toBe('What about Interstellar?');
  });

  it('expires stale recommendation context', () => {
    const result = ContextEntityResolutionEngine.resolve(
      'Which one should I watch first?',
      stateWith({
        lastRecommendation: ['Arrival', 'Solaris'],
        lastRecommendationTurn: 1,
        turnIndex: 8,
      }),
    );

    expect(result.activeContext.currentRecommendationList).toEqual([]);
    expect(result.dependency).toBe('INDEPENDENT');
  });

  it('asks for clarification when a pronoun has no referent', () => {
    const result = ContextEntityResolutionEngine.resolve(
      'Who directed it?',
      ConversationStateService.empty(),
    );

    expect(result.dependency).toBe('CLARIFICATION');
    expect(result.confidence).toBeLessThan(0.5);
  });

  it.each([
    'LOTR',
    'Harry Potter series',
    'Batman trilogy',
  ])('does not extract or expand the explicit franchise %s', (query) => {
    const result = ContextEntityResolutionEngine.resolve(
      query,
      ConversationStateService.empty(),
    );

    expect(result.activeContext.currentFranchise).toBeNull();
    expect(result.resolvedEntities).toEqual([]);
    expect(result.rewrittenQuery).toBe(query);
  });

  it('does not infer a topic shift from an explicit movie', () => {
    const result = ContextEntityResolutionEngine.resolve(
      'Explain Harry Potter',
      stateWith({ activeMovie: 'Titanic', activeEntities: ['Titanic'] }),
    );

    expect(result.dependency).toBe('INDEPENDENT');
    expect(result.resolvedEntities).toEqual([]);
  });

  it('returns an empty active context for explicit reset', () => {
    const result = ContextEntityResolutionEngine.resolve(
      'Start over',
      stateWith({ activeMovie: 'Titanic', activeEntities: ['Titanic'] }),
    );

    expect(result.activeContext.currentMovie).toBeNull();
    expect(result.resolvedEntities).toEqual([]);
    expect(result.confidence).toBe(1);
  });

  it('retains the previous semantic frame in active context', () => {
    const result = ContextEntityResolutionEngine.resolve(
      'Tell me more',
      stateWith({
        activeMovie: 'Arrival',
        lastQueryPlan: {
          intent: Intent.MOVIE_FACT,
          entities: ['Arrival'],
          section: null,
          filters: {},
          retrievalStrategy: 'HYBRID',
          needsClarification: false,
          rewrittenQuery: 'Explain Arrival',
          executionPlan: {
            operations: [
              { type: 'ENTITY_LOOKUP', entity: 'Arrival' },
              { type: 'VECTOR_SEARCH' },
            ],
          },
        },
      }),
    );

    expect(result.activeContext.previousSemanticFrame).toMatchObject({
      intent: Intent.MOVIE_FACT,
      entities: ['Arrival'],
    });
  });

  const movies = [
    'Titanic', 'Interstellar', 'Arrival', 'Memento',
    'Inception', 'Contact', 'Solaris', 'Gladiator',
  ];
  const followUps = [
    'Who directed it',
    'What is its runtime',
    'Would you recommend it',
    'Tell me more',
    'Who are the actors',
    'What was the budget',
    'How did it end',
    'Where was it filmed',
    'What is the plot',
    'How was it received',
  ];
  const suffixes = ['', '?', '!', '   ?'];
  const cases = movies.flatMap((movie) =>
    followUps.flatMap((followUp) =>
      suffixes.map((suffix) => ({ movie, query: `${followUp}${suffix}` }))));

  it.each(cases)(
    'canonicalizes conversational variant "$query" for $movie',
    ({ movie, query }) => {
      const result = ContextEntityResolutionEngine.resolve(
        query,
        stateWith({ activeMovie: movie, activeEntities: [movie] }),
      );

      expect(result.dependency).toBe('FOLLOW_UP');
      expect(result.resolvedEntities).toContain(movie);
      expect(result.rewrittenQuery).toContain(movie);
      expect(result.confidence).toBeGreaterThan(0.6);
    },
  );
});
