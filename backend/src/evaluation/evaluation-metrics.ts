import type {
  BenchmarkTurn,
  EvaluationActual,
  MetricScores,
  Percentiles,
  RecommendationCandidate,
} from './evaluation.types.js';
import { Intent } from '@/interfaces/query-understanding';

const normalized = (value: string): string => value.trim().toLocaleLowerCase();
const setScore = (expected: string[], actual: string[]): number => {
  if (!expected.length) return actual.length ? 0 : 1;
  const expectedSet = new Set(expected.map(normalized));
  const actualSet = new Set(actual.map(normalized));
  const matches = [...expectedSet].filter((item) => actualSet.has(item)).length;
  const precision = actualSet.size ? matches / actualSet.size : 0;
  const recall = matches / expectedSet.size;

  return precision + recall ? (2 * precision * recall) / (precision + recall) : 0;
};

const objectScore = (
  expected: Record<string, unknown>,
  actual: Record<string, unknown>,
): number => {
  const entries = Object.entries(expected);
  if (!entries.length) return 1;

  return (
    entries.filter(
      ([key, value]) => JSON.stringify(actual[key]) === JSON.stringify(value),
    ).length / entries.length
  );
};

const recommendationMatches = (
  candidate: RecommendationCandidate,
  expected: BenchmarkTurn['expected'],
) => {
  const genre = String(expected.constraints.genre ?? '').toLocaleLowerCase();
  const theme = String(expected.constraints.theme ?? '').toLocaleLowerCase();
  const director = String(expected.constraints.director ?? '').toLocaleLowerCase();
  const actor = String(expected.constraints.actor ?? '').toLocaleLowerCase();
  const runtime = expected.constraints.runtime;
  const genreMatch =
    !genre || candidate.genres?.some((item) => normalized(item) === genre);
  const themeMatch =
    !theme || candidate.themes?.some((item) => normalized(item) === theme);
  const directorMatch = !director || normalized(candidate.director ?? '') === director;
  const actorMatch =
    !actor || candidate.actors?.some((item) => normalized(item) === actor);
  const runtimeMatch =
    !runtime ||
    typeof runtime !== 'object' ||
    candidate.runtimeMinutes === undefined ||
    ((!('lte' in runtime) || candidate.runtimeMinutes <= Number(runtime.lte)) &&
      (!('gte' in runtime) || candidate.runtimeMinutes >= Number(runtime.gte)));

  return { genreMatch, themeMatch, directorMatch, actorMatch, runtimeMatch };
};

const average = (values: number[]): number =>
  values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 1;

export const scoreEvaluation = (
  benchmark: BenchmarkTurn,
  actual: EvaluationActual,
): MetricScores => {
  const expectedMovies = benchmark.expected.movies;
  const recommendedMovies = actual.recommendations.map(({ movie }) => movie);
  const k = Math.max(
    expectedMovies.length,
    benchmark.rules.minimumRecommendationMatches ?? 5,
  );
  const topK = recommendedMovies.slice(0, k);
  const matches = actual.recommendations.map((candidate) =>
    recommendationMatches(candidate, benchmark.expected),
  );
  const genres = new Set(
    actual.recommendations.flatMap(({ genres = [] }) => genres.map(normalized)),
  );
  const recommendationExpected = benchmark.expected.answerType === 'RECOMMENDATION';
  const precisionAtK = expectedMovies.length
    ? topK.filter((movie) => expectedMovies.map(normalized).includes(normalized(movie)))
        .length / Math.max(1, topK.length)
    : recommendationExpected
      ? average(matches.map((item) => (Object.values(item).every(Boolean) ? 1 : 0)))
      : 1;
  const recallAtK = expectedMovies.length
    ? topK.filter((movie) => expectedMovies.map(normalized).includes(normalized(movie)))
        .length / expectedMovies.length
    : recommendationExpected
      ? precisionAtK
      : 1;
  const citationCoverage = benchmark.rules.requireGrounding
    ? actual.citations.length
      ? actual.citations.filter((id) => actual.supportedCitationIds.includes(id)).length /
        actual.citations.length
      : actual.factualClaims
        ? 0
        : 1
    : 1;
  const hallucinationRate = actual.factualClaims
    ? actual.unsupportedClaims / actual.factualClaims
    : 0;

  return {
    intentAccuracy: actual.intent === benchmark.expected.intent ? 1 : 0,
    entityLinkingAccuracy: setScore(benchmark.expected.entities, actual.entities),
    relationshipAccuracy: setScore(
      benchmark.expected.relationships,
      actual.relationships,
    ),
    knowledgeRoutingAccuracy:
      (setScore(benchmark.expected.retrievalRoute, actual.retrievalRoute) +
        setScore(benchmark.expected.knowledgeDomains, actual.knowledgeDomains)) /
      2,
    recommendationAccuracy: recommendationExpected ? (precisionAtK + recallAtK) / 2 : 1,
    citationCoverage,
    hallucinationRate,
    constraintSatisfaction: objectScore(
      benchmark.expected.constraints,
      actual.constraints,
    ),
    conversationMemoryAccuracy: setScore(
      benchmark.expected.entities,
      actual.memoryEntities.length ? actual.memoryEntities : actual.entities,
    ),
    pronounResolution: /\b(?:it|its|that|this|they|them)\b/i.test(benchmark.query)
      ? Number(actual.resolvedPronouns.length > 0)
      : 1,
    contextPreservation: benchmark.expected.entities.length
      ? Number(
          benchmark.expected.entities.every((entity) =>
            [...actual.memoryEntities, ...actual.entities]
              .map(normalized)
              .includes(normalized(entity)),
          ),
        )
      : 1,
    followUpResolution: /\b(?:and|what about|its|that|this)\b/i.test(benchmark.query)
      ? Number(actual.intent !== Intent.CLARIFICATION)
      : 1,
    precisionAtK,
    recallAtK,
    diversity:
      actual.recommendations.length > 1
        ? Math.min(1, genres.size / actual.recommendations.length)
        : 1,
    genreMatch: average(matches.map(({ genreMatch }) => Number(genreMatch))),
    themeMatch: average(matches.map(({ themeMatch }) => Number(themeMatch))),
    runtimeMatch: average(matches.map(({ runtimeMatch }) => Number(runtimeMatch))),
    directorSimilarity: average(
      matches.map(({ directorMatch }) => Number(directorMatch)),
    ),
    actorSimilarity: average(matches.map(({ actorMatch }) => Number(actorMatch))),
  };
};

export const percentile = (values: number[]): Percentiles => {
  const sorted = [...values].sort((left, right) => left - right);
  const at = (ratio: number) =>
    sorted[
      Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * ratio) - 1))
    ] ?? 0;

  return { p50: at(0.5), p95: at(0.95), p99: at(0.99) };
};
