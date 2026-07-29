import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  AnswerType,
  MovieQueryIR,
  QueryPlan,
  RetrievedChunk,
} from '@/interfaces';
import { Intent } from '@/interfaces';
import {
  KnowledgeRetrievalService,
  KnowledgeRouter,
} from '@/services/knowledge';

const ir = (
  property: string | null = null,
  dependency: MovieQueryIR['conversation']['dependency'] = 'INDEPENDENT',
): MovieQueryIR => ({
  task: property ? 'PROPERTY_LOOKUP' : 'SECTION_QUERY',
  primaryEntity: {
    type: 'MOVIE',
    value: 'Interstellar',
    normalizedValue: 'Interstellar',
    confidence: 1,
    resolvedId: 'movie-1',
  },
  secondaryEntities: [],
  property,
  properties: property ? [property] : [],
  section: null,
  constraints: {},
  relationships: [],
  conversation: { dependency, resolvedReferences: [] },
  confidence: 1,
  originalQuery: 'question',
  normalizedQuery: 'question',
  linkedEntities: [],
  anchorMovie: null,
});

const plan = (intent: Intent = Intent.MOVIE_FACT): QueryPlan => ({
  intent,
  entities: ['Interstellar'],
  section: null,
  filters: {},
  retrievalStrategy: 'HYBRID',
  needsClarification: false,
  rewrittenQuery: 'question',
  executionPlan: {
    operations: [
      { type: 'ENTITY_LOOKUP', entity: 'Interstellar' },
      { type: 'VECTOR_SEARCH' },
    ],
  },
});

const sections = (answerType: AnswerType, value = ir()) =>
  KnowledgeRouter.route(answerType, value).routes
    .map(({ section, method }) => `${method}:${section}`);

const movie = {
  id: 'movie-1',
  title: 'Interstellar',
  overview: 'Space exploration drama',
  budget: '165000000',
  boxOffice: '731000000',
  releaseYear: 2014,
  runtimeMinutes: 169,
  collection: 'Interstellar Collection',
  genres: ['Science Fiction', 'Drama'],
  awards: [{ name: 'Academy Awards', category: 'Visual Effects', won: true }],
  people: [
    { name: 'Christopher Nolan', role: 'DIRECTOR' },
    { name: 'Matthew McConaughey', role: 'ACTOR' },
  ],
};

const vectorChunk = (section: string): RetrievedChunk => ({
  id: `chunk-${section}`,
  documentId: 'document-1',
  title: 'Interstellar',
  content: `${section} knowledge`,
  sourceUri: 'https://example.test/interstellar',
  score: 0.9,
  metadata: { movieId: 'movie-1', section },
});

afterEach(() => {
  KnowledgeRetrievalService.reset();
  vi.restoreAllMocks();
});

describe('Knowledge Router 2.0', () => {
  it.each([
    ['BUDGET', 'FACT', ['STRUCTURED:BUDGET']],
    ['AWARDS', 'FACT', ['STRUCTURED:AWARDS']],
    ['CAST', 'CAST', ['STRUCTURED:CAST']],
    ['PRODUCTION', 'FACT', ['VECTOR:PRODUCTION', 'STRUCTURED:CREW']],
    ['FRANCHISE', 'FACT', ['GRAPH:FRANCHISE']],
    ['SEQUELS', 'FACT', ['GRAPH:FRANCHISE']],
    ['PREQUELS', 'FACT', ['GRAPH:FRANCHISE']],
  ] as Array<[string, AnswerType, string[]]>)(
    'routes %s through its domain',
    (property, answerType, expected) => {
      expect(sections(answerType, ir(property))).toEqual(expect.arrayContaining(expected));
    },
  );

  it.each([
    ['PLOT', ['VECTOR:PLOT', 'VECTOR:CHARACTERS', 'VECTOR:TIMELINE']],
    ['TRIVIA', ['VECTOR:TRIVIA', 'VECTOR:PRODUCTION', 'VECTOR:BEHIND_THE_SCENES']],
    ['TIMELINE', ['VECTOR:TIMELINE', 'VECTOR:PLOT']],
    ['COMPARISON', ['STRUCTURED:METADATA', 'VECTOR:THEMES', 'STRUCTURED:GENRES']],
    ['RECOMMENDATION', ['GRAPH:RECOMMENDATION_GRAPH', 'GRAPH:SIMILAR_MOVIES']],
  ] as Array<[AnswerType, string[]]>)(
    'routes %s answers to typed domains',
    (answerType, expected) => {
      expect(sections(answerType)).toEqual(expect.arrayContaining(expected));
    },
  );

  it('marks conversation follow-ups for profile reuse', () => {
    expect(KnowledgeRouter.route('FACT', ir('BUDGET', 'FOLLOW_UP')).reuseProfile)
      .toBe(true);
  });
});

describe('Knowledge Retrieval 2.0', () => {
  const arrange = () => {
    const findMovie = vi.fn().mockResolvedValue(movie);
    const vector = vi.fn(async (
      _plan: QueryPlan,
      _ids: string[],
      requestedSections: string[],
    ) => ({ chunks: [vectorChunk(requestedSections[0] ?? 'Unknown')] }));
    const recommendations = vi.fn().mockResolvedValue({
      structuredData: {
        movies: [
          movie,
          { ...movie, id: 'movie-2', title: 'Interstellar 2' },
        ],
      },
      documents: [],
      metadata: {},
    });
    KnowledgeRetrievalService.useDependencies({
      findMovie,
      vector,
      recommendations,
    });

    return { findMovie, vector, recommendations };
  };

  it.each([
    ['BUDGET', 'BUDGET'],
    ['AWARDS', 'AWARDS'],
  ])('uses structured metadata for %s without generic vector search', async (
    property,
    expectedSection,
  ) => {
    const { vector } = arrange();
    const result = await KnowledgeRetrievalService.retrieve(
      KnowledgeRouter.route('FACT', ir(property)),
      plan(),
    );

    expect(vector).not.toHaveBeenCalled();
    expect(result.evidence?.items.some(({ section }) => section === expectedSection))
      .toBe(true);
    expect(result.metadata.metadataHits).toBe(1);
  });

  it('uses only structured cast data for cast lookup', async () => {
    const { vector } = arrange();
    const result = await KnowledgeRetrievalService.retrieve(
      KnowledgeRouter.route('CAST', ir('CAST')),
      plan(),
    );

    expect(result.evidence?.items.some(({ section }) => section === 'CAST')).toBe(true);
    expect(vector).not.toHaveBeenCalled();
  });

  it.each([
    ['PLOT', 'PLOT'],
    ['TRIVIA', 'TRIVIA'],
    ['TIMELINE', 'TIMELINE'],
  ] as Array<[AnswerType, string]>)(
    'uses section-scoped vector retrieval for %s',
    async (answerType, expectedSection) => {
      const { vector } = arrange();
      const result = await KnowledgeRetrievalService.retrieve(
        KnowledgeRouter.route(answerType, ir()),
        plan(),
      );

      expect(vector).toHaveBeenCalled();
      expect(vector.mock.calls.flatMap((call) => call[2]).length).toBeGreaterThan(0);
      expect(result.evidence?.items.some(({ section }) => section === expectedSection))
        .toBe(true);
      expect(result.metadata.vectorHits).toBeGreaterThan(0);
    },
  );

  it('builds a requested-section movie profile without unrelated domains', async () => {
    arrange();
    const result = await KnowledgeRetrievalService.retrieve(
      KnowledgeRouter.route('FACT_COLLECTION', ir('BUDGET')),
      plan(),
    );
    const profiles = result.structuredData.movieProfiles as Array<Record<string, unknown>>;

    expect(profiles).toHaveLength(1);
    expect(profiles[0]?.movieId).toBe('movie-1');
    expect(profiles[0]?.title).toBe('Interstellar');
    const metadata = profiles[0]?.metadata as Record<string, unknown>;
    const profileSections = profiles[0]?.sections as Record<string, unknown[]>;
    expect(metadata.budget).toBe('165000000');
    expect(profileSections.BUDGET?.length).toBeGreaterThan(0);
    expect(profileSections.AWARDS).toBeUndefined();
    expect(profileSections.BOX_OFFICE).toBeUndefined();
  });

  it('retrieves sequels, prequels, and franchise peers from the graph route', async () => {
    const { recommendations } = arrange();
    const result = await KnowledgeRetrievalService.retrieve(
      KnowledgeRouter.route('FACT', ir('SEQUELS')),
      plan(),
    );

    expect(recommendations).toHaveBeenCalledOnce();
    expect(result.evidence?.items[0]).toMatchObject({
      section: 'FRANCHISE',
      source: 'catalog-relationship-graph',
    });
    expect(result.metadata.graphHits).toBe(1);
  });

  it('uses the recommendation graph without searching all chunks', async () => {
    const { recommendations, vector } = arrange();
    const recommendationIr = {
      ...ir(),
      task: 'RECOMMENDATION' as const,
      primaryEntity: null,
    };
    const recommendationPlan = {
      ...plan(Intent.RECOMMENDATION),
      entities: [],
      executionPlan: { operations: [{ type: 'VECTOR_SEARCH' as const }] },
    };
    const result = await KnowledgeRetrievalService.retrieve(
      KnowledgeRouter.route('RECOMMENDATION', recommendationIr),
      recommendationPlan,
    );

    expect(recommendations).toHaveBeenCalledOnce();
    expect(vector).not.toHaveBeenCalled();
    expect(result.metadata.graphHits).toBe(2);
  });

  it('reuses loaded profile sections during a conversation follow-up', async () => {
    const { vector } = arrange();
    await KnowledgeRetrievalService.retrieve(
      KnowledgeRouter.route('PLOT', ir()),
      plan(),
    );
    const second = await KnowledgeRetrievalService.retrieve(
      KnowledgeRouter.route('PLOT', ir(null, 'FOLLOW_UP')),
      plan(),
    );

    expect(vector).toHaveBeenCalledTimes(3);
    expect(second.metadata.cacheHits).toBeGreaterThan(0);
  });

  it('scores, deduplicates, and caps evidence by quality', async () => {
    arrange();
    const result = await KnowledgeRetrievalService.retrieve(
      KnowledgeRouter.route('PLOT', ir()),
      plan(),
    );
    const scores = result.evidence?.items.map(({ score }) => score) ?? [];

    expect(scores).toEqual([...scores].sort((left, right) => right - left));
    expect(result.evidence?.items.length).toBeLessThanOrEqual(24);
    expect(result.metadata.evidenceScore).toBeGreaterThan(0);
  });
});
