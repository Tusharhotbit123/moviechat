import type {
  Evidence,
  EvidenceItem,
  ExecutionResult,
  KnowledgeItem,
  KnowledgeRetrievalPlan,
  KnowledgeRoute,
  KnowledgeSection,
  MovieProfile,
  QueryPlan,
  RetrievedChunk,
} from '@/interfaces';
import { movieProfileSchema } from '@/interfaces';
import { logger } from '@/logger';
import { PostgresCatalogRepository } from '@/repositories/catalog';
import { RetrievalCacheService } from '@/services/cache';
import {
  RecommendationEngine,
  emptyExecutionResult,
} from '@/services/execution';
import { executeVectorRetrieval } from '@/services/execution/executors/vector.executor.js';

const vectorSections: Partial<Record<KnowledgeSection, string[]>> = {
  PLOT: ['Plot'],
  DETAILED_SUMMARY: ['Lead', 'Plot'],
  ENDING: ['Plot', 'Ending'],
  CHARACTERS: ['Plot', 'Cast', 'Characters'],
  PRODUCTION: ['Production'],
  BEHIND_THE_SCENES: ['Production', 'Trivia'],
  CRITICAL_RECEPTION: ['Reception', 'Critical reception'],
  THEMES: ['Themes', 'Analysis'],
  TRIVIA: ['Trivia'],
  QUOTES: ['Quotes'],
  SOUNDTRACK: ['Music', 'Soundtrack'],
  FILMING_LOCATIONS: ['Production', 'Filming'],
  TIMELINE: ['Plot', 'Timeline'],
};

const metadataKeys: Partial<Record<KnowledgeSection, string[]>> = {
  METADATA: [
    'title', 'originalTitle', 'overview', 'releaseDate', 'releaseYear',
    'runtimeMinutes', 'language', 'country', 'certification',
  ],
  BUDGET: ['budget'],
  BOX_OFFICE: ['boxOffice'],
  AWARDS: ['awards'],
  CAST: ['people'],
  CREW: ['people'],
  GENRES: ['genres'],
  RATINGS: ['rating', 'voteAverage', 'popularity'],
  FRANCHISE: ['collection'],
  RELEASE_INFORMATION: ['releaseDate', 'releaseYear', 'country', 'certification'],
};

const sectionImportance: Partial<Record<KnowledgeSection, number>> = {
  METADATA: 0.9,
  BUDGET: 1,
  BOX_OFFICE: 1,
  AWARDS: 1,
  PLOT: 1,
  ENDING: 1,
  TRIVIA: 0.9,
  RECOMMENDATION_GRAPH: 1,
  SIMILAR_MOVIES: 0.95,
};

const normalize = (value: string): string =>
  value.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

const movieTitle = (movie: Record<string, unknown>): string =>
  String(movie.title ?? movie.originalTitle ?? 'Unknown movie');

const movieId = (movie: Record<string, unknown>): string =>
  String(movie.id ?? movie.movieId ?? movieTitle(movie));

const updatedAt = (movie: Record<string, unknown>): string => {
  const value = movie.updatedAt ?? movie.lastUpdated;
  const parsed = typeof value === 'string' || value instanceof Date
    ? new Date(value) : new Date();

  return Number.isNaN(parsed.getTime()) ? new Date().toISOString() : parsed.toISOString();
};

const freshness = (lastUpdated: string): number => {
  const ageDays = Math.max(0, (Date.now() - new Date(lastUpdated).getTime()) / 86_400_000);

  return Math.max(0.5, 1 - ageDays / 3_650);
};

const scoreItem = (
  item: KnowledgeItem,
  route: KnowledgeRoute,
  targetMovieId: string,
  duplicate = false,
): number => {
  const sectionRelevance = route.priority / 100;
  const movieRelevance = item.movieId === targetMovieId ? 1 : 0.6;
  const importance = item.importance ?? sectionImportance[item.section] ?? 0.75;
  const duplicatePenalty = duplicate ? 0.3 : 0;

  return Math.max(0, Math.min(1,
    sectionRelevance * 0.3
    + movieRelevance * 0.25
    + item.confidence * 0.2
    + freshness(item.lastUpdated) * 0.1
    + importance * 0.15
    - duplicatePenalty,
  ));
};

const structuredItems = (
  movie: Record<string, unknown>,
  route: KnowledgeRoute,
): KnowledgeItem[] => {
  const id = movieId(movie);
  const lastUpdated = updatedAt(movie);
  const keys = metadataKeys[route.section] ?? [];
  const selected = Object.fromEntries(keys
    .filter((key) => movie[key] !== null && movie[key] !== undefined)
    .map((key) => [key, movie[key]]));
  if (!Object.keys(selected).length) return [];
  let content: string;
  if (route.section === 'CAST' || route.section === 'CREW') {
    const wantedRole = route.section === 'CAST' ? 'ACTOR' : null;
    const people = Array.isArray(movie.people)
      ? movie.people.filter((person) =>
        !wantedRole || (person as Record<string, unknown>).role === wantedRole)
      : [];
    if (!people.length) return [];
    content = JSON.stringify({ people });
  } else {
    content = JSON.stringify(selected);
  }

  return [{
    movieId: id,
    section: route.section,
    content,
    confidence: 1,
    source: String(movie.wikipediaUrl ?? 'movie-catalog'),
    lastUpdated,
    importance: sectionImportance[route.section] ?? 0.85,
  }];
};

const itemFromChunk = (
  chunk: RetrievedChunk,
  route: KnowledgeRoute,
  fallbackMovieId: string,
): KnowledgeItem => {
  const metadata = chunk.metadata && typeof chunk.metadata === 'object'
    ? chunk.metadata as Record<string, unknown> : {};

  return {
    movieId: String(metadata.movieId ?? fallbackMovieId),
    section: route.section,
    content: chunk.content,
    confidence: Math.max(0, Math.min(1, chunk.score)),
    source: chunk.sourceUri,
    lastUpdated: typeof metadata.lastUpdated === 'string'
      ? new Date(metadata.lastUpdated).toISOString()
      : new Date().toISOString(),
    importance: sectionImportance[route.section] ?? 0.75,
  };
};

const evidenceFrom = (
  item: KnowledgeItem,
  title: string,
  index: number,
): EvidenceItem => ({
  source: item.source,
  movieId: item.movieId,
  section: item.section,
  score: item.score ?? item.confidence,
  confidence: item.confidence,
  text: item.content,
  metadata: { knowledgeSection: item.section, lastUpdated: item.lastUpdated },
  provenance: {
    title,
    wikipediaUrl: item.source,
    chunkId: `knowledge:${item.movieId}:${item.section}:${index}`,
    documentId: `profile:${item.movieId}`,
    retrievalScore: item.score ?? item.confidence,
  },
});

const chunkFrom = (item: KnowledgeItem, title: string, index: number): RetrievedChunk => ({
  id: `knowledge:${item.movieId}:${item.section}:${index}`,
  documentId: `profile:${item.movieId}`,
  title,
  content: item.content,
  sourceUri: item.source,
  score: item.score ?? item.confidence,
  metadata: {
    movieId: item.movieId,
    section: item.section,
    confidence: item.confidence,
    lastUpdated: item.lastUpdated,
    knowledgeDomain: true,
  },
});

export interface KnowledgeRetrievalDependencies {
  findMovie(entity: string): Promise<Record<string, unknown> | null>;
  vector(
    plan: QueryPlan,
    movieIds: string[],
    sections: string[],
  ): Promise<{ chunks: RetrievedChunk[] }>;
  recommendations(plan: QueryPlan): Promise<ExecutionResult>;
}

const dependencies: KnowledgeRetrievalDependencies = {
  findMovie: (entity) => PostgresCatalogRepository.findMovie(entity),
  vector: async (plan, movieIds, sections) =>
    executeVectorRetrieval(plan, undefined, movieIds, sections),
  recommendations: (plan) => RecommendationEngine.execute(plan),
};

export class KnowledgeRetrievalService {
  private static profiles = new Map<string, MovieProfile>();
  private static deps = dependencies;

  static useDependencies(value: Partial<KnowledgeRetrievalDependencies>): void {
    KnowledgeRetrievalService.deps = { ...dependencies, ...value };
  }

  static reset(): void {
    KnowledgeRetrievalService.profiles.clear();
    KnowledgeRetrievalService.deps = dependencies;
  }

  static async retrieve(
    retrievalPlan: KnowledgeRetrievalPlan,
    queryPlan: QueryPlan,
  ): Promise<ExecutionResult> {
    const startedAt = performance.now();
    const ir = retrievalPlan.movieQueryIr;
    const entityNames = [
      ir.primaryEntity?.value,
      ...ir.secondaryEntities.map(({ value }) => value),
      ...queryPlan.entities,
    ].filter((value): value is string => Boolean(value));
    const uniqueNames = [...new Set(entityNames)];
    const metadataHits: Record<string, unknown>[] = [];
    let cacheHits = 0;
    let vectorHits = 0;
    let graphHits = 0;

    if (!uniqueNames.length && retrievalPlan.routes.some(({ method }) => method === 'GRAPH')) {
      const recommendation = await KnowledgeRetrievalService.recommendations(
        queryPlan,
        { routes: retrievalPlan.routes, constraints: queryPlan.filters },
      );
      graphHits = Array.isArray(recommendation.structuredData.movies)
        ? recommendation.structuredData.movies.length : 0;

      return {
        ...recommendation,
        metadata: {
          ...recommendation.metadata,
          knowledgeRoute: retrievalPlan.routes,
          sectionsQueried: retrievalPlan.routes.map(({ section }) => section),
          metadataHits: 0,
          vectorHits: 0,
          graphHits,
          cacheHits: 0,
          retrievalLatencyMs: Math.round(performance.now() - startedAt),
        },
      };
    }

    const movies = (await Promise.all(uniqueNames.map((name) =>
      KnowledgeRetrievalService.deps.findMovie(name))))
      .filter((movie): movie is Record<string, unknown> => Boolean(movie));
    metadataHits.push(...movies);
    const profiles: MovieProfile[] = [];
    for (const movie of movies) {
      const id = movieId(movie);
      const cacheKey = { movieId: id };
      const memory = KnowledgeRetrievalService.profiles.get(id);
      const remote = memory ?? await RetrievalCacheService.get<MovieProfile>(
        'knowledge-profile',
        cacheKey,
      );
      let profile: MovieProfile = remote ?? movieProfileSchema.parse({
        movieId: id,
        title: movieTitle(movie),
        movie,
        metadata: movie,
        sections: {},
        recommendations: [],
        loadedSections: [],
        lastUpdated: updatedAt(movie),
      });
      if (remote) cacheHits += 1;
      const newItems: Array<{ item: KnowledgeItem; route: KnowledgeRoute }> = [];
      for (const route of retrievalPlan.routes) {
        if (profile.loadedSections.includes(route.section)) {
          cacheHits += 1;
          continue;
        }

        if (route.method === 'STRUCTURED') {
          for (const item of structuredItems(movie, route)) newItems.push({ item, route });
        } else if (route.method === 'VECTOR') {
          const outcome = await KnowledgeRetrievalService.deps.vector(
            queryPlan,
            [id],
            vectorSections[route.section] ?? [route.section],
          );
          vectorHits += outcome.chunks.length;
          for (const chunk of outcome.chunks)
            newItems.push({ item: itemFromChunk(chunk, route, id), route });
        } else {
          const graph = await KnowledgeRetrievalService.graphItems(movie, route, queryPlan);
          graphHits += graph.length;
          for (const item of graph) newItems.push({ item, route });
        }
        profile.loadedSections = [...new Set([...profile.loadedSections, route.section])];
      }
      const known = new Set(Object.values(profile.sections).flat()
        .map(({ content }) => normalize(content)));
      for (const entry of newItems) {
        const key = normalize(entry.item.content);
        const duplicate = known.has(key);
        entry.item.score = scoreItem(entry.item, entry.route, id, duplicate);
        if (duplicate || entry.item.score < 0.35) continue;
        known.add(key);
        (profile.sections[entry.item.section] ??= []).push(entry.item);
      }
      for (const section of Object.keys(profile.sections))
        profile.sections[section] = profile.sections[section]
          ?.sort((left, right) => (right.score ?? 0) - (left.score ?? 0))
          .slice(0, 8) ?? [];
      profile = movieProfileSchema.parse({
        ...profile,
        movie,
        metadata: movie,
        lastUpdated: new Date().toISOString(),
      });
      KnowledgeRetrievalService.profiles.set(id, profile);
      await RetrievalCacheService.set('knowledge-profile', cacheKey, profile);
      profiles.push(profile);
    }

    const ranked = profiles.flatMap((profile) =>
      retrievalPlan.routes.flatMap(({ section }) => profile.sections[section] ?? []))
      .sort((left, right) => (right.score ?? 0) - (left.score ?? 0))
      .slice(0, 24);
    const titleById = new Map(profiles.map(({ movieId: id, title }) => [id, title]));
    const evidenceItems = ranked.map((item, index) =>
      evidenceFrom(item, titleById.get(item.movieId) ?? 'Movie', index));
    const evidence: Evidence = {
      items: evidenceItems,
      structuredData: { movieProfiles: profiles },
      confidence: evidenceItems.length
        ? evidenceItems.reduce((sum, item) => sum + item.confidence, 0) / evidenceItems.length
        : 0,
      metadata: { inputItems: ranked.length, domainAware: true },
    };
    const documents = ranked.map((item, index) =>
      chunkFrom(item, titleById.get(item.movieId) ?? 'Movie', index));
    const result = {
      ...emptyExecutionResult(),
      structuredData: { movies, movieProfiles: profiles },
      documents,
      evidence,
      metadata: {
        knowledgeRoute: retrievalPlan.routes,
        sectionsQueried: retrievalPlan.routes.map(({ section }) => section),
        metadataHits: metadataHits.length,
        vectorHits,
        graphHits,
        cacheHits,
        retrievalLatencyMs: Math.round(performance.now() - startedAt),
        evidenceScore: evidence.confidence,
        retrievalPrecision: ranked.length
          ? ranked.filter(({ section }) =>
            retrievalPlan.routes.some((route) => route.section === section)).length
            / ranked.length
          : 1,
      },
    };
    logger.info(result.metadata, 'Domain-aware knowledge retrieval completed');

    return result;
  }

  private static async graphItems(
    movie: Record<string, unknown>,
    route: KnowledgeRoute,
    plan: QueryPlan,
  ): Promise<KnowledgeItem[]> {
    const id = movieId(movie);
    const lastUpdated = updatedAt(movie);
    if (route.section === 'FRANCHISE') {
      const collection = movie.collection;
      if (!collection) return [];
      const recommendation = await KnowledgeRetrievalService.recommendations({
        ...plan,
        entities: [],
        filters: { ...plan.filters, collection: String(collection) },
      }, { movieId: id, collection });
      const related = Array.isArray(recommendation.structuredData.movies)
        ? recommendation.structuredData.movies : [];

      return [{
        movieId: id,
        section: route.section,
        content: JSON.stringify({
          franchise: collection,
          relatedMovies: related.filter((item) =>
            movieId(item as Record<string, unknown>) !== id),
        }),
        confidence: 0.95,
        source: 'catalog-relationship-graph',
        lastUpdated,
        importance: 1,
      }];
    }

    if (route.section === 'CAST' || route.section === 'CREW') {
      const role = route.section === 'CAST' ? 'ACTOR' : 'DIRECTOR';
      const people = Array.isArray(movie.people)
        ? movie.people.filter((person) =>
          (person as Record<string, unknown>).role === role)
        : [];
      const filmographies = await Promise.all(people.slice(0, 8).map(async (person) => {
        const name = String((person as Record<string, unknown>).name ?? '');
        const recommendation = await KnowledgeRetrievalService.recommendations({
          ...plan,
          entities: [],
          filters: {
            ...plan.filters,
            ...(role === 'ACTOR' ? { actor: name } : { director: name }),
          },
        }, { movieId: id, role, person: name });

        return {
          person: name,
          movies: Array.isArray(recommendation.structuredData.movies)
            ? recommendation.structuredData.movies : [],
        };
      }));

      return filmographies.length ? [{
        movieId: id,
        section: route.section,
        content: JSON.stringify({ relationship: `${role.toLowerCase()}_filmography`, filmographies }),
        confidence: 0.9,
        source: 'catalog-relationship-graph',
        lastUpdated,
        importance: 0.85,
      }] : [];
    }
    const recommendation = await KnowledgeRetrievalService.recommendations(
      plan,
      { movieId: id, section: route.section, constraints: plan.filters },
    );
    const related = Array.isArray(recommendation.structuredData.movies)
      ? recommendation.structuredData.movies : [];

    return related.length ? [{
      movieId: id,
      section: route.section,
      content: JSON.stringify({ relatedMovies: related }),
      confidence: 0.85,
      source: 'recommendation-graph',
      lastUpdated,
      importance: 1,
    }] : [];
  }

  private static async recommendations(
    plan: QueryPlan,
    cacheInput: unknown,
  ): Promise<ExecutionResult> {
    const cached = await RetrievalCacheService.get<ExecutionResult>(
      'recommendation-graph',
      cacheInput,
    );
    if (cached) return {
      ...cached,
      metadata: { ...cached.metadata, recommendationGraphCacheHit: true },
    };
    const result = await KnowledgeRetrievalService.deps.recommendations(plan);
    await RetrievalCacheService.set('recommendation-graph', cacheInput, result);

    return result;
  }
}
