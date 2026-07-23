import type {
  EntityResolutionCandidate,
  EntityResolutionRecord,
  EntityResolutionRepository,
  EntityResolutionResult,
  EntityResolutionStrategy,
} from '@/interfaces/entity-resolution';
import { logger } from '@/logger';
import { PostgresEntityResolutionRepository } from '@/repositories/catalog';

const CONFIDENCE_THRESHOLD = 0.78;
const MIN_TOKEN_CONFIDENCE = 0.68;
const MAX_CANDIDATES = 10;

const normalize = (value: string): string =>
  value.normalize('NFKD').toLowerCase().replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ');

const tokens = (value: string): string[] => normalize(value).split(' ').filter(Boolean);
const acronym = (value: string): string => tokens(value).filter((token) => !['a', 'an', 'and', 'of', 'the'].includes(token)).map((token) => token[0]).join('');

const orderedCoverage = (query: string[], candidate: string[]): number => {
  let cursor = 0;
  for (const token of query) {
    const index = candidate.indexOf(token, cursor);
    if (index < 0) return 0;
    cursor = index + 1;
  }

  return query.length / Math.max(query.length, candidate.length);
};

const scoreValue = (entity: string, value: string, alias: boolean): { confidence: number; strategy: EntityResolutionStrategy } | null => {
  const query = normalize(entity);
  const target = normalize(value);
  if (!query || !target) return null;
  if (entity === value && !alias) return { confidence: 1, strategy: 'EXACT_TITLE' };
  if (entity.toLocaleLowerCase() === value.toLocaleLowerCase() && !alias)
    return { confidence: 0.99, strategy: 'CASE_INSENSITIVE_TITLE' };
  if (query === target)
    return {
      confidence: alias ? 0.98 : 0.97,
      strategy: alias ? 'EXACT_ALIAS' : 'PUNCTUATION_INSENSITIVE_TITLE',
    };
  if (target.startsWith(`${query} `)) {
    const coverage = tokens(query).length / tokens(target).length;

    return { confidence: Math.min(0.95, 0.88 + coverage * 0.07), strategy: 'PREFIX_MATCH' };
  }
  if (query === acronym(target) || target === acronym(query))
    return { confidence: 0.9, strategy: 'EXACT_ALIAS' };

  const queryTokens = tokens(query);
  const targetTokens = tokens(target);
  const intersection = queryTokens.filter((token) => targetTokens.includes(token)).length;
  const coverage = intersection / queryTokens.length;
  const order = orderedCoverage(queryTokens, targetTokens);
  if (coverage < 0.6 || intersection === 0) return null;
  const confidence = Math.min(0.87, 0.55 + coverage * 0.2 + order * 0.12);

  return confidence >= MIN_TOKEN_CONFIDENCE ? { confidence, strategy: 'TOKEN_SIMILARITY' } : null;
};

const strategyPriority: Record<EntityResolutionStrategy, number> = {
  EXACT_TITLE: 0,
  CASE_INSENSITIVE_TITLE: 1,
  EXACT_ALIAS: 2,
  PUNCTUATION_INSENSITIVE_TITLE: 3,
  PREFIX_MATCH: 4,
  TOKEN_SIMILARITY: 5,
  FUZZY_TITLE: 6,
};

const rank = (entity: string, records: EntityResolutionRecord[]): EntityResolutionCandidate[] =>
  records.flatMap(({ movie, aliases }) => {
    const title = String(movie.title ?? '');
    const values = [{ value: title, alias: false }, ...aliases.map((value) => ({ value, alias: true }))];
    const matches = values.flatMap(({ value, alias }) => {
      const score = scoreValue(entity, value, alias);

      return score ? [{ movie, movieId: String(movie.id), title, matchedValue: value, ...score }] : [];
    }).sort((left, right) =>
      strategyPriority[left.strategy] - strategyPriority[right.strategy]
      || right.confidence - left.confidence);

    return matches.slice(0, 1);
  }).sort((left, right) =>
    strategyPriority[left.strategy] - strategyPriority[right.strategy]
    || right.confidence - left.confidence
    || left.title.localeCompare(right.title));

const rankFuzzy = (records: EntityResolutionRecord[]): EntityResolutionCandidate[] =>
  records
    .filter(({ fuzzyScore }) => typeof fuzzyScore === 'number')
    .map(({ movie, fuzzyScore }) => ({
      movie,
      movieId: String(movie.id),
      title: String(movie.title ?? ''),
      matchedValue: String(movie.title ?? ''),
      confidence: Math.min(0.86, Math.max(0, fuzzyScore ?? 0)),
      strategy: 'FUZZY_TITLE' as const,
    }))
    .filter(({ confidence }) => confidence >= CONFIDENCE_THRESHOLD)
    .sort((left, right) => right.confidence - left.confidence || left.title.localeCompare(right.title));

export class EntityResolverService {
  static async resolve(entity: string, repository: EntityResolutionRepository = PostgresEntityResolutionRepository): Promise<EntityResolutionResult> {
    const startedAt = performance.now();
    const normalizedEntity = normalize(entity);
    const structuredCandidates = rank(entity.trim(), await repository.findCandidates(entity.trim()));
    const bestPriority = structuredCandidates[0] ? strategyPriority[structuredCandidates[0].strategy] : null;
    let candidates = bestPriority === null
      ? []
      : structuredCandidates.filter(({ strategy }) => strategyPriority[strategy] === bestPriority);
    let fuzzyAttempted = false;
    if (!candidates.length && repository.fuzzyTitleCandidates) {
      fuzzyAttempted = true;
      candidates = rankFuzzy(await repository.fuzzyTitleCandidates(entity.trim()));
    }
    candidates = candidates
      .filter(({ confidence }) => confidence >= CONFIDENCE_THRESHOLD)
      .slice(0, MAX_CANDIDATES);

    const top = candidates[0];
    const needsClarification = candidates.length > 1;
    const logData = {
      entity,
      normalizedEntity,
      confidenceThreshold: CONFIDENCE_THRESHOLD,
      fuzzyAttempted,
      strategy: top?.strategy ?? null,
      candidateCount: candidates.length,
      candidates: candidates.map(({ movie: _movie, ...candidate }) => candidate),
      chosenMovieId: needsClarification ? null : top?.movieId ?? null,
      chosenTitle: needsClarification ? null : top?.title ?? null,
      needsClarification,
      latencyMs: Math.round(performance.now() - startedAt),
    };
    if (!top) {
      logger.info(logData, 'Movie entity could not be resolved');

      return { resolved: false, needsClarification: false, confidence: 0, strategy: null, candidates: [] };
    }

    if (needsClarification) {
      logger.info(logData, 'Movie entity resolution requires clarification');

      return { resolved: false, needsClarification: true, confidence: top.confidence, strategy: top.strategy, candidates };
    }

    logger.info(logData, 'Movie entity resolved');

    return { resolved: true, needsClarification: false, movieId: top.movieId, title: top.title, confidence: top.confidence, strategy: top.strategy, candidates, movie: top.movie };
  }
}

export const entityResolutionInternals = { normalize, scoreValue, rank };
