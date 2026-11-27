import { describe, expect, it } from 'vitest';
import { Intent } from '@/evaluation/evaluation.types.js';
import {
  BENCHMARK_DATASET_SIZE,
  EvaluationRunner,
  buildBenchmarkDataset,
  defaultQualityThresholds,
  percentile,
  qualityGateFailures,
  scoreEvaluation,
  type EvaluationActual,
} from '@/evaluation';

const actual = (overrides: Partial<EvaluationActual> = {}): EvaluationActual => ({
  capability: 'MOVIE_KNOWLEDGE',
  intent: Intent.SECTION_QUERY,
  entities: ['Interstellar'],
  relationships: [],
  retrievalRoute: ['STRUCTURED'],
  knowledgeDomains: ['BUDGET'],
  answerType: 'FACT',
  constraints: {},
  movies: ['Interstellar'],
  recommendations: [],
  citations: ['chunk-1'],
  supportedCitationIds: ['chunk-1'],
  unsupportedClaims: 0,
  factualClaims: 1,
  memoryEntities: ['Interstellar'],
  resolvedPronouns: [],
  cacheHit: false,
  latencyMs: 10,
  plannerMs: 2,
  retrievalMs: 3,
  composerMs: 1,
  llmMs: 4,
  tokens: 100,
  plannerBypassed: true,
  plannerRetries: 0,
  plannerFallback: false,
  promptSize: 500,
  evidenceCount: 3,
  promptReductionPercent: 50,
  ...overrides,
});

describe('evaluation benchmark dataset', () => {
  it('contains at least 500 golden turns across every required category', () => {
    const dataset = buildBenchmarkDataset();
    const categories = new Set(dataset.map(({ category }) => category));

    expect(BENCHMARK_DATASET_SIZE).toBeGreaterThanOrEqual(500);
    const requiredCategories = [
      'RECOMMENDATION',
      'FOLLOW_UP',
      'PLOT',
      'ENDING',
      'AWARDS',
      'BUDGET',
      'RUNTIME',
      'BOX_OFFICE',
      'SEQUEL',
      'PREQUEL',
      'FRANCHISE',
      'ACTOR',
      'DIRECTOR',
      'COMPARISON',
      'TRIVIA',
      'TIMELINE',
      'AMBIGUOUS',
      'PRONOUN_FOLLOW_UP',
      'MULTI_TURN',
      'CONSTRAINT_RECOMMENDATION',
      'GREETING',
      'SMALL_TALK',
    ] as const;
    expect(requiredCategories.every((category) => categories.has(category))).toBe(true);
    for (const benchmark of dataset)
      for (const turn of benchmark.turns) {
        expect(turn.query.length).toBeGreaterThan(0);
        expect(turn.expected).toEqual(
          expect.objectContaining({
            capability: expect.any(String) as string,
            intent: expect.any(String) as string,
            entities: expect.any(Array) as unknown[],
            relationships: expect.any(Array) as unknown[],
            retrievalRoute: expect.any(Array) as unknown[],
            knowledgeDomains: expect.any(Array) as unknown[],
            movies: expect.any(Array) as unknown[],
            constraints: expect.any(Object) as object,
            answerType: expect.any(String) as string,
          }),
        );
      }
  });
});

describe('automatic quality metrics', () => {
  const budget = buildBenchmarkDataset().find(({ id }) => id === 'budget-0')?.turns[0];
  if (!budget) throw new Error('Missing budget benchmark');

  it('scores correct intent, linking, routing, citations, and constraints', () => {
    const scores = scoreEvaluation(budget, actual());

    expect(scores).toMatchObject({
      intentAccuracy: 1,
      entityLinkingAccuracy: 1,
      knowledgeRoutingAccuracy: 1,
      citationCoverage: 1,
      hallucinationRate: 0,
      constraintSatisfaction: 1,
    });
  });

  it('detects unsupported claims and missing citations', () => {
    const scores = scoreEvaluation(
      budget,
      actual({
        citations: [],
        unsupportedClaims: 1,
        factualClaims: 2,
      }),
    );

    expect(scores.citationCoverage).toBe(0);
    expect(scores.hallucinationRate).toBe(0.5);
  });

  it('calculates stable performance percentiles', () => {
    expect(percentile([1, 2, 3, 4, 100])).toEqual({ p50: 3, p95: 100, p99: 100 });
  });
});

describe('evaluation runner and quality gate', () => {
  const benchmark = buildBenchmarkDataset().find(({ id }) => id === 'budget-0');
  if (!benchmark) throw new Error('Missing budget benchmark');

  it('generates dashboard metrics and stage-specific failure diagnostics', async () => {
    const report = await EvaluationRunner.run([benchmark], {
      evaluate: async () =>
        actual({
          intent: Intent.RECOMMENDATION,
          retrievalRoute: ['VECTOR'],
          knowledgeDomains: ['PLOT'],
        }),
    });

    expect(report.turnCount).toBe(1);
    expect(report.performance.latency).toEqual({ p50: 10, p95: 10, p99: 10 });
    const intentFailure = report.failures.find(
      ({ pipelineStage }) => pipelineStage === 'Query Router / Semantic Intent',
    );
    expect(intentFailure?.suggestedRootCause).toContain('classification');
    expect(
      report.failures.some(({ pipelineStage }) => pipelineStage === 'Knowledge Router'),
    ).toBe(true);
  });

  it('blocks reports below configured thresholds', async () => {
    const report = await EvaluationRunner.run([benchmark], {
      evaluate: async () => actual({ intent: Intent.RECOMMENDATION }),
    });
    const failures = qualityGateFailures(report, {
      ...defaultQualityThresholds,
      intentAccuracy: 1,
    });

    expect(failures).toContain('Intent accuracy 0.000 < 1');
  });
});
