import type { ExecutionResult } from '@/interfaces/execution';
import {
  Intent,
  type QueryPlan,
  type Operation,
} from '@/interfaces/query-understanding';
import { logger } from '@/logger';
import { QueryPlanValidator } from '@/services/query-understanding';
import { ExecutionEngine } from './execution-engine.service.js';

const supportedFilters = new Set([
  'title', 'genre', 'language', 'year', 'runtime', 'director', 'actor',
  'country', 'certification', 'award', 'collection',
]);

export const RECOMMENDATION_RANKING_SIGNALS = [
  'anchorSimilarity',
  'themes',
  'tone',
  'genre',
  'keywords',
  'director',
  'castOverlap',
  'popularity',
  'ratings',
  'userConstraints',
] as const;

const signalWeights: Record<typeof RECOMMENDATION_RANKING_SIGNALS[number], number> = {
  anchorSimilarity: 10,
  themes: 9,
  tone: 8,
  genre: 7,
  keywords: 6,
  director: 5,
  castOverlap: 4,
  popularity: 3,
  ratings: 2,
  userConstraints: 1,
};

const strings = (value: unknown): string[] => {
  if (Array.isArray(value))
    return value.flatMap((item) =>
      typeof item === 'string'
        ? [item]
        : item && typeof item === 'object' && 'name' in item
          ? [String(item.name)] : []);

  return typeof value === 'string' ? [value] : [];
};

const overlap = (left: unknown, right: unknown): number => {
  const leftValues = new Set(strings(left).map((value) => value.toLocaleLowerCase()));
  const rightValues = strings(right).map((value) => value.toLocaleLowerCase());
  if (!leftValues.size || !rightValues.length) return 0;

  return rightValues.filter((value) => leftValues.has(value)).length
    / Math.max(leftValues.size, rightValues.length);
};

const numberScore = (value: unknown, maximum: number): number =>
  typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0, Math.min(1, value / maximum)) : 0;

const candidateScore = (
  candidate: Record<string, unknown>,
  anchor: Record<string, unknown>,
  constraints: QueryPlan['filters'],
): number => {
  const themes = overlap(anchor.themes, candidate.themes);
  const tone = overlap(anchor.tone ?? anchor.moods, candidate.tone ?? candidate.moods);
  const genre = overlap(anchor.genres ?? anchor.genre, candidate.genres ?? candidate.genre);
  const keywords = overlap(anchor.keywords, candidate.keywords);
  const director = overlap(anchor.director ?? anchor.directors, candidate.director ?? candidate.directors);
  const castOverlap = overlap(anchor.cast ?? anchor.people, candidate.cast ?? candidate.people);
  const anchorSimilarity = (
    themes * 0.3
    + tone * 0.25
    + keywords * 0.2
    + director * 0.15
    + castOverlap * 0.1
  );
  const constraintEntries = Object.entries(constraints);
  const userConstraints = constraintEntries.length
    ? constraintEntries.filter(([key, expected]) =>
      overlap(expected, candidate[key]) > 0
      || (typeof expected === 'number' && candidate[key] === expected)).length
      / constraintEntries.length
    : 0;

  return anchorSimilarity * signalWeights.anchorSimilarity
    + themes * signalWeights.themes
    + tone * signalWeights.tone
    + genre * signalWeights.genre
    + keywords * signalWeights.keywords
    + director * signalWeights.director
    + castOverlap * signalWeights.castOverlap
    + numberScore(candidate.popularity, 100) * signalWeights.popularity
    + numberScore(candidate.rating ?? candidate.voteAverage, 10) * signalWeights.ratings
    + userConstraints * signalWeights.userConstraints;
};

export class RecommendationEngine {
  static metadataPlan(plan: QueryPlan): QueryPlan {
    const filters = Object.fromEntries(
      Object.entries(plan.filters).filter(([key]) => supportedFilters.has(key)),
    ) as QueryPlan['filters'];
    const operations: Operation[] = Object.keys(filters).length
      ? [{ type: 'METADATA_FILTER', ...filters }]
      : [{ type: 'CATALOG_SCAN' }];
    operations.push({ type: 'SORT', field: 'popularity', direction: 'desc' });
    const requestedLimit = plan.executionPlan.operations.find(
      (operation): operation is Extract<Operation, { type: 'LIMIT' }> =>
        operation.type === 'LIMIT',
    )?.limit ?? 10;
    operations.push({ type: 'LIMIT', limit: Math.min(requestedLimit, 20) });

    return QueryPlanValidator.validate({
      ...plan,
      intent: [Intent.DISCOVERY, Intent.SIMILAR_MOVIES].includes(plan.intent)
        ? Intent.DISCOVERY : plan.intent,
      entities: [],
      section: null,
      filters,
      retrievalStrategy: 'CATALOG',
      executionPlan: { operations },
    });
  }

  static async execute(plan: QueryPlan): Promise<ExecutionResult> {
    const metadataPlan = RecommendationEngine.metadataPlan(plan);
    logger.info({
      intent: plan.intent,
      filters: metadataPlan.filters,
      executionPlan: metadataPlan.executionPlan,
      maxResults: 20,
    }, 'Recommendation Engine executing metadata-first plan');

    const result = await ExecutionEngine.execute(metadataPlan);
    const movies = Array.isArray(result.structuredData.movies)
      ? result.structuredData.movies.filter(
        (movie): movie is Record<string, unknown> =>
          Boolean(movie) && typeof movie === 'object',
      ) : [];
    const anchor = plan.anchorMovie
      ? plan.linkedEntities?.find(({ id }) => id === plan.anchorMovie?.id)
      : null;
    const rankedMovies = anchor?.metadata && movies.length
      ? [...movies].sort((left, right) =>
        candidateScore(right, anchor.metadata ?? {}, plan.filters)
        - candidateScore(left, anchor.metadata ?? {}, plan.filters))
      : movies;

    return {
      ...result,
      structuredData: {
        ...result.structuredData,
        ...(movies.length ? { movies: rankedMovies } : {}),
      },
      metadata: {
        ...result.metadata,
        recommendationRankingSignals: RECOMMENDATION_RANKING_SIGNALS,
        anchorMovie: plan.anchorMovie ?? null,
      },
    };
  }
}
