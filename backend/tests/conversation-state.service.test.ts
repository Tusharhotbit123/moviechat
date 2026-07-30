import { describe, expect, it } from 'vitest';
import { ConversationStateService } from '@/services/conversations';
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
    const planned = ConversationStateService.updateAfterPlan(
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
    const state = ConversationStateService.updateAfterResponse(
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
      {
        answer: 'I recommend The Matrix.',
        mentionedMovieIds: ['matrix'],
        recommendedMovieIds: ['matrix'],
        citations: [],
        confidence: 1,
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
    const state = ConversationStateService.updateAfterResponse(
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
      {
        answer: 'For a thoughtful sci-fi film, I recommend The Matrix.',
        mentionedMovieIds: ['matrix'],
        recommendedMovieIds: ['matrix'],
        citations: ['chunk'],
        confidence: 1,
      },
    );

    expect(state.activeMovie).toBe('The Matrix');
    expect(state.lastRecommendation).toEqual(['The Matrix']);
    expect(state.lastAssistantMovies).toEqual(['The Matrix']);
    expect(state.activeEntities[0]).toBe('The Matrix');
  });

  it('uses the first ordered recommendation as the singular active reference', () => {
    const state = ConversationStateService.updateAfterResponse(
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
      {
        answer: 'I recommend Arrival first, with Contact as another option.',
        mentionedMovieIds: ['arrival', 'contact'],
        recommendedMovieIds: ['arrival', 'contact'],
        citations: [],
        confidence: 1,
      },
    );

    expect(state.activeMovie).toBe('Arrival');
    expect(state.lastRecommendation).toEqual(['Arrival', 'Contact']);
    expect(state.lastAssistantMovies).toEqual(['Arrival', 'Contact']);
  });

  it('uses actual evidence sections after a successful follow-up response', () => {
    const endingPlan = plan('ending');
    const state = ConversationStateService.updateAfterResponse(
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
    const state = ConversationStateService.updateAfterResponse(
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

  it('changes topics based on the structured planner section while preserving the movie', () => {
    const ending = ConversationStateService.updateAfterResponse(
      ConversationStateService.empty(),
      plan('ending'),
      'Ending answer',
    );
    const music = ConversationStateService.updateAfterResponse(
      ending,
      plan('music'),
      'Music answer',
    );

    expect(music).toMatchObject({
      activeMovie: 'The Matrix',
      activeTopic: 'MUSIC',
      lastEvidenceSections: ['MUSIC'],
    });
  });

  it.each([
    ['ending', 'ENDING', ['PLOT', 'THEMES']],
    ['characters', 'CHARACTERS', ['CAST', 'PLOT']],
    ['director', 'DIRECTOR', ['SUMMARY']],
    ['soundtrack', 'MUSIC', ['MUSIC']],
    ['quality', 'MOVIE_QUALITY', ['RECEPTION', 'LEGACY']],
  ] as const)('maps %s to its minimum evidence sections', (section, topic, evidence) => {
    const state = ConversationStateService.updateAfterPlan(
      ConversationStateService.empty(),
      plan(section),
    );

    expect(state.activeMovie).toBe('The Matrix');
    expect(state.activeTopic).toBe(topic);
    expect(state.lastEvidenceSections).toEqual(evidence);
  });

  it('preserves ENDING when a planner resolves a vague evaluation to the active topic', () => {
    const ending = ConversationStateService.updateAfterPlan(
      ConversationStateService.empty(),
      plan('ending'),
    );
    const followUp = ConversationStateService.updateAfterPlan(ending, plan('ending'));

    expect(followUp).toMatchObject({
      activeMovie: 'The Matrix',
      activeTopic: 'ENDING',
      lastEvidenceSections: ['PLOT', 'THEMES'],
    });
  });

  it('summarizes state for planner consumption', () => {
    const summary = ConversationStateService.summarize(
      ConversationStateService.updateAfterPlan(
        ConversationStateService.empty(),
        plan('ending'),
      ),
    );

    expect(summary).toContain('"activeMovie":"The Matrix"');
    expect(summary).toContain('"activeTopic":"ENDING"');
    expect(summary).toContain('"lastEvidenceSections":["PLOT","THEMES"]');
    expect(summary).toContain('"lastRecommendation":[]');
    expect(summary).toContain('"lastAssistantMovies":[]');
    expect(summary).toContain('"lastComparedMovies":[]');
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

  it('expires a recommendation after unrelated turns and clears the latest assistant list', () => {
    const recommendation = ConversationStateService.updateAfterResponse(
      ConversationStateService.empty(),
      plan(null, ''),
      'I recommend The Matrix.',
      {
        structuredData: { movies: [{ id: 'matrix', title: 'The Matrix' }] },
        documents: [],
        metadata: {},
      },
    );
    const unrelated = ConversationStateService.updateAfterResponse(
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

  it('preserves ambiguous entity candidates as pending clarification', () => {
    const state = ConversationStateService.updateAfterEntityFailure(
      ConversationStateService.empty(),
      plan('plot', 'Batman'),
      {
        structuredData: {
          entityResolutions: [
            {
              requestedEntity: 'Batman',
              resolved: false,
              needsClarification: true,
              candidates: [
                {
                  movieId: 'begins',
                  title: 'Batman Begins',
                  confidence: 0.91,
                  strategy: 'PREFIX_MATCH',
                },
              ],
            },
          ],
        },
        documents: [],
        metadata: { entityResolutionStatus: 'NEEDS_CLARIFICATION' },
      },
    );

    expect(state.pendingClarification).toEqual({
      entity: 'Batman',
      candidates: [
        {
          movieId: 'begins',
          title: 'Batman Begins',
          confidence: 0.91,
          strategy: 'PREFIX_MATCH',
        },
      ],
    });
  });
});
