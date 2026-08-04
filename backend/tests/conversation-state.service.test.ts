import { describe, expect, it } from 'vitest';
import { ConversationStateService } from '@/services/conversations/conversation-state.service.js';
import type { ConversationState } from '@/interfaces/conversations';
import type { ExecutionResult } from '@/interfaces/execution';
import {
  Intent,
  type QueryAnalysisResult,
  type QueryPlan,
} from '@/interfaces/query-understanding';

const plan = (section: string | null, entity = 'The Matrix'): QueryPlan => ({
  intent: section ? Intent.SECTION_QUERY : Intent.RECOMMENDATION,
  entities: entity ? [entity] : [],
  section,
  filters: {},
  retrievalStrategy: section ? 'SECTION' : 'CATALOG',
  needsClarification: false,
  rewrittenQuery: section ? `${section} of ${entity}` : 'Recommend thoughtful sci-fi',
  executionPlan: {
    operations: entity
      ? [{ type: 'ENTITY_LOOKUP', entity }, { type: 'VECTOR_SEARCH' }]
      : [{ type: 'CATALOG_SCAN' }],
  },
});

const updateAfterResponse = (
  state: ConversationState,
  queryPlan: QueryPlan,
  answer: string,
  result?: ExecutionResult,
): ConversationState =>
  ConversationStateService.updateAfterAssistantResponse(
    ConversationStateService.updateAfterExecution(state, queryPlan, result),
    queryPlan,
    answer,
    result,
  );

describe('ConversationStateService', () => {
  it('maintains typed semantic memory for future conversation resolution', () => {
    const analysis: QueryAnalysisResult = {
      intent: Intent.SIMILAR_MOVIES,
      task: 'MOVIE_RECOMMENDATION',
      emotion: 'neutral',
      sentiment: 'NEUTRAL',
      entities: [
        {
          type: 'MOVIE',
          value: 'Interstellar',
          normalizedValue: 'Interstellar',
          confidence: 0.98,
        },
      ],
      constraints: {
        recommendationSeedMovie: 'Interstellar',
        genre: ['Science Fiction'],
      },
      retrievalStrategy: 'HYBRID',
      intentConfidence: 0.95,
      emotionConfidence: 0.9,
      deterministicConfidence: 0.98,
      overallConfidence: 0.95,
      confidence: 0.95,
    };
    const queryPlan: QueryPlan = {
      ...plan(null, 'Interstellar'),
      intent: Intent.SIMILAR_MOVIES,
      retrievalStrategy: 'HYBRID',
      filters: {
        recommendationSeedMovie: 'Interstellar',
        genre: ['Science Fiction'],
      },
    };
    const state = ConversationStateService.updateAfterExecution(
      ConversationStateService.empty(),
      queryPlan,
      undefined,
      analysis,
    );

    expect(state).toMatchObject({
      activeMovie: 'Interstellar',
      activeMovies: ['Interstellar'],
      recentlyMentionedEntities: [{ type: 'MOVIE', name: 'Interstellar' }],
      recommendationSeedMovie: 'Interstellar',
      previousQueryIntent: Intent.SIMILAR_MOVIES,
      previousTask: 'MOVIE_RECOMMENDATION',
      previousConstraints: {
        recommendationSeedMovie: 'Interstellar',
        genre: ['Science Fiction'],
      },
    });
  });

  it('tracks the recommended movie mentioned by the assistant', () => {
    const planned = ConversationStateService.updateAfterExecution(
      ConversationStateService.empty(),
      plan(null, ''),
      {
        structuredData: {
          movies: [
            { id: 'matrix', title: 'The Matrix' },
            { id: 'arrival', title: 'Arrival' },
          ],
        },
        documents: [],
        metadata: {},
      },
    );
    const recommendationPlan = plan(null, '');
    const state = updateAfterResponse(
      planned,
      recommendationPlan,
      'I recommend The Matrix.',
      {
        structuredData: {
          movies: [
            { id: 'matrix', title: 'The Matrix' },
            { id: 'arrival', title: 'Arrival' },
          ],
        },
        documents: [],
        metadata: {},
      },
    );

    expect(state).toMatchObject({
      activeMovie: 'The Matrix',
      activeTopic: 'GENERAL',
      lastRecommendation: ['The Matrix'],
      lastAssistantMovies: ['The Matrix'],
      lastQueryPlan: recommendationPlan,
    });
    expect(state.activeEntities[0]).toBe('The Matrix');
  });

  it('activates a recommendation selected from vector evidence', () => {
    const state = updateAfterResponse(
      ConversationStateService.empty(),
      plan(null, ''),
      'For a thoughtful sci-fi film, I recommend The Matrix.',
      {
        structuredData: {},
        documents: [
          {
            id: 'chunk',
            documentId: 'document',
            title: 'The Matrix (film)',
            content: 'Evidence',
            sourceUri: 'wikipedia:test',
            score: 0.8,
            metadata: { movieId: 'matrix' },
          },
        ],
        metadata: {},
      },
    );

    expect(state.activeMovie).toBe('The Matrix');
    expect(state.lastRecommendation).toEqual(['The Matrix']);
    expect(state.lastAssistantMovies).toEqual(['The Matrix']);
    expect(state.activeEntities[0]).toBe('The Matrix');
  });

  it('persists grounded recommendations without a structured generation payload', () => {
    const state = updateAfterResponse(
      ConversationStateService.empty(),
      plan(null, ''),
      'Arrival is the strongest choice, with Contact as another option.',
      {
        structuredData: {},
        documents: [
          {
            id: 'arrival-chunk',
            documentId: 'arrival-document',
            title: 'Arrival',
            content: 'Evidence',
            sourceUri: 'wikipedia:arrival',
            score: 0.9,
            metadata: { movieId: 'arrival', movieTitle: 'Arrival' },
          },
          {
            id: 'contact-chunk',
            documentId: 'contact-document',
            title: 'Contact',
            content: 'Evidence',
            sourceUri: 'wikipedia:contact',
            score: 0.8,
            metadata: { movieId: 'contact', movieTitle: 'Contact' },
          },
        ],
        metadata: {},
      },
    );

    expect(state.activeMovie).toBe('Arrival');
    expect(state.lastRecommendation).toEqual(['Arrival', 'Contact']);
    expect(state.lastAssistantMovies).toEqual(['Arrival', 'Contact']);
    expect(state.lastRecommendationTurn).toBe(1);
  });

  it('does not store the similarity seed as one of its own recommendations', () => {
    const queryPlan: QueryPlan = {
      ...plan(null, 'Interstellar'),
      intent: Intent.SIMILAR_MOVIES,
      rewrittenQuery: 'movies similar to Interstellar',
    };
    const before = {
      ...ConversationStateService.empty(),
      activeMovie: 'Interstellar',
      activeMovies: ['Interstellar'],
      recommendationSeedMovie: 'Interstellar',
    };
    const state = updateAfterResponse(
      before,
      queryPlan,
      'Since you liked Interstellar, Arrival is the strongest recommendation.',
      {
        structuredData: {},
        documents: [
          {
            id: 'seed',
            documentId: 'seed-document',
            title: 'Interstellar',
            content: 'Evidence',
            sourceUri: 'wikipedia:seed',
            score: 0.9,
            metadata: { movieId: 'seed', movieTitle: 'Interstellar' },
          },
          {
            id: 'arrival',
            documentId: 'arrival-document',
            title: 'Arrival',
            content: 'Evidence',
            sourceUri: 'wikipedia:arrival',
            score: 0.8,
            metadata: { movieId: 'arrival', movieTitle: 'Arrival' },
          },
        ],
        metadata: {},
      },
    );

    expect(state.activeMovie).toBe('Arrival');
    expect(state.lastRecommendation).toEqual(['Arrival']);
  });

  it('uses the first ordered recommendation as the singular active reference', () => {
    const state = updateAfterResponse(
      ConversationStateService.empty(),
      plan(null, ''),
      'I recommend Arrival first, with Contact as another option.',
      {
        structuredData: {
          movies: [
            { id: 'arrival', title: 'Arrival' },
            { id: 'contact', title: 'Contact' },
          ],
        },
        documents: [],
        metadata: {},
      },
    );

    expect(state.activeMovie).toBe('Arrival');
    expect(state.lastRecommendation).toEqual(['Arrival', 'Contact']);
    expect(state.lastAssistantMovies).toEqual(['Arrival', 'Contact']);
  });

  it('uses actual evidence sections after a successful follow-up response', () => {
    const endingPlan = plan('ending');
    const state = updateAfterResponse(
      ConversationStateService.empty(),
      endingPlan,
      'The ending is deliberately bittersweet.',
      {
        structuredData: { movies: [{ id: 'matrix', title: 'The Matrix' }] },
        documents: [],
        metadata: {},
        evidence: {
          structuredData: {},
          confidence: 0.8,
          metadata: {},
          items: [
            {
              source: 'wikipedia',
              movieId: 'matrix',
              section: 'PLOT',
              score: 0.8,
              confidence: 0.8,
              text: 'Ending evidence',
              metadata: {},
              provenance: {
                title: 'The Matrix',
                wikipediaUrl: 'wikipedia:test',
                chunkId: 'chunk',
                documentId: 'document',
                retrievalScore: 0.8,
              },
            },
          ],
        },
      },
    );

    expect(state).toMatchObject({
      activeMovie: 'The Matrix',
      activeTopic: 'ENDING',
      lastEvidenceSections: ['PLOT'],
    });
  });

  it('tracks compared movies without incorrectly choosing one as active', () => {
    const comparisonPlan: QueryPlan = {
      ...plan(null, ''),
      intent: Intent.COMPARISON,
      entities: ['Arrival', 'Contact'],
      retrievalStrategy: 'COMPARISON',
      rewrittenQuery: 'Compare Arrival and Contact',
      executionPlan: {
        operations: [
          { type: 'ENTITY_LOOKUP', entity: 'Arrival' },
          { type: 'ENTITY_LOOKUP', entity: 'Contact' },
        ],
      },
    };
    const state = updateAfterResponse(
      ConversationStateService.empty(),
      comparisonPlan,
      'Arrival is more introspective than Contact.',
      {
        structuredData: {
          movies: [
            { id: 'arrival', title: 'Arrival' },
            { id: 'contact', title: 'Contact' },
          ],
        },
        documents: [],
        metadata: {},
      },
    );

    expect(state.activeMovie).toBeNull();
    expect(state.lastComparedMovies).toEqual(['Arrival', 'Contact']);
    expect(state.activeEntities).toEqual(expect.arrayContaining(['Arrival', 'Contact']));
  });

  it('clears comparison memory after an unrelated explicit topic switch', () => {
    const comparisonPlan: QueryPlan = {
      ...plan(null, ''),
      intent: Intent.COMPARISON,
      entities: ['Arrival', 'Contact'],
      retrievalStrategy: 'COMPARISON',
      rewrittenQuery: 'Compare Arrival and Contact',
    };
    const compared = updateAfterResponse(
      ConversationStateService.empty(),
      comparisonPlan,
      'Arrival differs from Contact.',
      {
        structuredData: {
          movies: [
            { id: 'arrival', title: 'Arrival' },
            { id: 'contact', title: 'Contact' },
          ],
        },
        documents: [],
        metadata: {},
      },
    );
    const switched = updateAfterResponse(
      compared,
      plan('plot', 'Interstellar'),
      'Interstellar follows a space mission.',
    );

    expect(switched.lastComparedMovies).toEqual([]);
    expect(switched.comparisonEntities).toEqual([]);
    expect(switched.activeMovie).toBe('Interstellar');
  });

  it('changes topics based on the structured planner section while preserving the movie', () => {
    const ending = updateAfterResponse(
      ConversationStateService.empty(),
      plan('ending'),
      'Ending answer',
    );
    const music = updateAfterResponse(ending, plan('music'), 'Music answer');

    expect(music).toMatchObject({
      activeMovie: 'The Matrix',
      activeTopic: 'MUSIC',
      lastEvidenceSections: ['MUSIC'],
    });
  });

  it('infers the production topic from the canonical plan query', () => {
    const queryPlan: QueryPlan = {
      ...plan(null, 'Interstellar'),
      intent: Intent.MOVIE_FACT,
      rewrittenQuery: 'who directed interstellar',
      retrievalStrategy: 'HYBRID',
    };
    const state = ConversationStateService.updateAfterExecution(
      ConversationStateService.empty(),
      queryPlan,
    );

    expect(state.activeTopic).toBe('DIRECTOR');
  });

  it('clears stale active subjects when the user explicitly switches to a director', () => {
    const previous = {
      ...ConversationStateService.empty(),
      activeMovie: 'Interstellar',
      activeMovies: ['Interstellar'],
      activeFranchise: 'Dune',
      activeFranchises: ['Dune'],
      activePeople: ['Matthew McConaughey'],
    };
    const directorPlan: QueryPlan = {
      ...plan(null, ''),
      intent: Intent.RECOMMENDATION,
      filters: { director: 'Christopher Nolan' },
      rewrittenQuery: 'recommend Christopher Nolan movies',
    };
    const state = ConversationStateService.updateAfterExecution(previous, directorPlan);

    expect(state.activeMovie).toBeNull();
    expect(state.activeMovies).toEqual([]);
    expect(state.activeFranchise).toBeNull();
    expect(state.activeFranchises).toEqual([]);
    expect(state.activePeople).toEqual(['Christopher Nolan']);
    expect(state.recentlyMentionedEntities).toEqual([
      { type: 'DIRECTOR', name: 'Christopher Nolan' },
    ]);
  });

  it('records a director only when the grounded answer and evidence both name them', () => {
    const queryPlan: QueryPlan = {
      ...plan(null, 'Interstellar'),
      intent: Intent.MOVIE_FACT,
      rewrittenQuery: 'who directed Interstellar',
    };
    const result: ExecutionResult = {
      structuredData: {},
      documents: [
        {
          id: 'director-chunk',
          documentId: 'interstellar-document',
          title: 'Interstellar',
          content: 'Christopher Nolan directed the film.',
          sourceUri: 'wikipedia:interstellar',
          score: 0.9,
          metadata: {
            movieId: 'interstellar',
            movieTitle: 'Interstellar',
            infobox: { director: 'Christopher Nolan' },
          },
        },
      ],
      metadata: {},
    };
    const state = updateAfterResponse(
      ConversationStateService.empty(),
      queryPlan,
      'Christopher Nolan directed Interstellar.',
      result,
    );

    expect(state.activePeople).toEqual(['Christopher Nolan']);
    expect(state.recentlyMentionedEntities).toContainEqual({
      type: 'DIRECTOR',
      name: 'Christopher Nolan',
    });
  });

  it('resets the active topic for general conversation without losing the movie', () => {
    const previous = {
      ...ConversationStateService.empty(),
      activeMovie: 'Interstellar',
      activeMovies: ['Interstellar'],
      activeTopic: 'ENDING' as const,
    };
    const generalPlan: QueryPlan = {
      ...plan(null, ''),
      intent: Intent.GENERAL_CHAT,
      entities: [],
      filters: {},
      retrievalStrategy: 'NONE',
      rewrittenQuery: 'tell me a joke',
      executionPlan: { operations: [] },
    };
    const state = ConversationStateService.updateAfterExecution(previous, generalPlan);

    expect(state.activeTopic).toBe('GENERAL');
    expect(state.activeMovie).toBe('Interstellar');
  });

  it.each([
    ['ending', 'ENDING', ['PLOT', 'THEMES']],
    ['characters', 'CHARACTERS', ['CAST', 'PLOT']],
    ['director', 'DIRECTOR', ['SUMMARY']],
    ['soundtrack', 'MUSIC', ['MUSIC']],
    ['quality', 'MOVIE_QUALITY', ['RECEPTION', 'LEGACY']],
  ] as const)('maps %s to its minimum evidence sections', (section, topic, evidence) => {
    const state = ConversationStateService.updateAfterExecution(
      ConversationStateService.empty(),
      plan(section),
    );

    expect(state.activeMovie).toBe('The Matrix');
    expect(state.activeTopic).toBe(topic);
    expect(state.lastEvidenceSections).toEqual(evidence);
  });

  it('preserves ENDING when a planner resolves a vague evaluation to the active topic', () => {
    const ending = ConversationStateService.updateAfterExecution(
      ConversationStateService.empty(),
      plan('ending'),
    );
    const followUp = ConversationStateService.updateAfterExecution(
      ending,
      plan('ending'),
    );

    expect(followUp).toMatchObject({
      activeMovie: 'The Matrix',
      activeTopic: 'ENDING',
      lastEvidenceSections: ['PLOT', 'THEMES'],
    });
  });

  it('hydrates legacy recommendation state without discarding conversation context', () => {
    const state = ConversationStateService.hydrate({
      activeEntities: ['Interstellar'],
      activeMovie: 'Interstellar',
      activeTopic: 'THEMES',
      lastEvidenceSections: ['THEMES'],
      lastRecommendation: null,
      lastQueryPlan: null,
    });

    expect(state).toMatchObject({
      activeMovie: 'Interstellar',
      lastRecommendation: [],
      lastAssistantMovies: [],
      lastComparedMovies: [],
    });
  });

  it('preserves valid persisted fields when one state field is malformed', () => {
    const state = ConversationStateService.hydrate({
      activeMovie: 'Interstellar',
      activeMovies: ['Interstellar'],
      activeTopic: 'THEMES',
      turnIndex: 'invalid',
    });

    expect(state.activeMovie).toBe('Interstellar');
    expect(state.activeMovies).toEqual(['Interstellar']);
    expect(state.activeTopic).toBe('THEMES');
    expect(state.turnIndex).toBe(0);
  });

  it('expires a recommendation after unrelated turns and clears the latest assistant list', () => {
    const recommendation = updateAfterResponse(
      ConversationStateService.empty(),
      plan(null, ''),
      'I recommend The Matrix.',
      {
        structuredData: { movies: [{ id: 'matrix', title: 'The Matrix' }] },
        documents: [],
        metadata: {},
      },
    );
    const unrelated = updateAfterResponse(
      recommendation,
      plan('themes', 'Arrival'),
      'Its themes concern communication.',
      {
        structuredData: { movies: [{ id: 'arrival', title: 'Arrival' }] },
        documents: [],
        metadata: {},
      },
    );

    expect(unrelated.lastRecommendation).toEqual([]);
    expect(unrelated.lastRecommendationTurn).toBeNull();
    expect(unrelated.lastAssistantMovies).toEqual([]);
  });
});
