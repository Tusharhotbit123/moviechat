import type {
  BenchmarkTurn,
  EvaluationActual,
  EvaluationCaseResult,
  EvaluationFailure,
  EvaluationReport,
  MetricScores,
  MovieChatBenchmark,
} from './evaluation.types.js';
import { percentile, scoreEvaluation } from './evaluation-metrics.js';

export interface EvaluationAdapter {
  evaluate(
    benchmark: MovieChatBenchmark,
    turn: BenchmarkTurn,
    turnIndex: number,
    priorTurns: EvaluationActual[],
  ): Promise<EvaluationActual>;
}

const average = (values: number[]): number =>
  values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;

const stageFor = (metric: keyof MetricScores): string => ({
  intentAccuracy: 'Query Router / Semantic Intent',
  entityLinkingAccuracy: 'Entity Linking',
  relationshipAccuracy: 'Relationship Resolution',
  knowledgeRoutingAccuracy: 'Knowledge Router',
  recommendationAccuracy: 'Recommendation Engine',
  citationCoverage: 'Grounding',
  hallucinationRate: 'Answer LLM / Grounding',
  constraintSatisfaction: 'Recommendation Engine',
  conversationMemoryAccuracy: 'Conversation State',
  pronounResolution: 'Context & Entity Resolution',
  contextPreservation: 'Conversation State',
  followUpResolution: 'Context & Entity Resolution',
  preferencePersistence: 'Conversation State',
  precisionAtK: 'Recommendation Ranking',
  recallAtK: 'Recommendation Ranking',
  diversity: 'Recommendation Ranking',
  genreMatch: 'Recommendation Constraints',
  themeMatch: 'Recommendation Constraints',
  runtimeMatch: 'Recommendation Constraints',
  directorSimilarity: 'Recommendation Ranking',
  actorSimilarity: 'Recommendation Ranking',
})[metric];

const rootCauseFor = (metric: keyof MetricScores): string => ({
  intentAccuracy: 'Capability or semantic-intent classification changed.',
  entityLinkingAccuracy: 'Entity extraction, inheritance, or catalog linking changed.',
  relationshipAccuracy: 'Relationship extraction or graph linking changed.',
  knowledgeRoutingAccuracy: 'Answer-type mapping or Knowledge Router domain rules changed.',
  recommendationAccuracy: 'Candidate generation or ranking signals changed.',
  citationCoverage: 'Composer omitted citations or grounding removed valid evidence.',
  hallucinationRate: 'Answer contained claims unsupported by selected evidence.',
  constraintSatisfaction: 'Constraints were lost during intent compilation or ranking.',
  conversationMemoryAccuracy: 'Conversation state did not retain the active entities.',
  pronounResolution: 'CER failed to resolve a conversational reference.',
  contextPreservation: 'A follow-up replaced context that should have been inherited.',
  followUpResolution: 'Follow-up was misclassified as a new or ambiguous request.',
  preferencePersistence: 'Stored answer preferences were reset or not reapplied.',
  precisionAtK: 'Top-ranked recommendation candidates became less relevant.',
  recallAtK: 'Expected recommendation candidates were not generated.',
  diversity: 'Recommendation ranking over-concentrated on similar candidates.',
  genreMatch: 'Genre constraints were not enforced.',
  themeMatch: 'Theme similarity signals were not enforced.',
  runtimeMatch: 'Runtime bounds were not enforced.',
  directorSimilarity: 'Director similarity signals were not retained.',
  actorSimilarity: 'Actor similarity signals were not retained.',
})[metric];

const failuresFor = (
  benchmark: MovieChatBenchmark,
  turn: BenchmarkTurn,
  turnIndex: number,
  actual: EvaluationActual,
  scores: MetricScores,
): EvaluationFailure[] => {
  const relevant: Array<keyof MetricScores> = [
    'intentAccuracy', 'entityLinkingAccuracy', 'relationshipAccuracy',
    'knowledgeRoutingAccuracy', 'constraintSatisfaction',
  ];
  if (turn.expected.answerType === 'RECOMMENDATION')
    relevant.push('recommendationAccuracy', 'genreMatch', 'themeMatch', 'runtimeMatch');
  if (turn.rules.requireGrounding)
    relevant.push('citationCoverage', 'hallucinationRate');
  if (turnIndex > 0 || ['FOLLOW_UP', 'PRONOUN_FOLLOW_UP', 'MULTI_TURN']
    .includes(benchmark.category))
    relevant.push(
      'conversationMemoryAccuracy', 'pronounResolution',
      'contextPreservation', 'followUpResolution', 'preferencePersistence',
    );

  return [...new Set(relevant)].flatMap((metric) => {
    const score = scores[metric];
    const failed = metric === 'hallucinationRate' ? score > 0 : score < 0.999;
    if (!failed) return [];

    return [{
      benchmarkId: benchmark.id,
      turn: turnIndex,
      category: benchmark.category,
      expected: turn.expected,
      actual,
      pipelineStage: stageFor(metric),
      failureReason: `${metric} was ${score.toFixed(3)}.`,
      suggestedRootCause: rootCauseFor(metric),
    }];
  });
};

export class EvaluationRunner {
  static async run(
    benchmarks: MovieChatBenchmark[],
    adapter: EvaluationAdapter,
  ): Promise<EvaluationReport> {
    const results: EvaluationCaseResult[] = [];
    for (const benchmark of benchmarks) {
      const priorTurns: EvaluationActual[] = [];
      for (const [turnIndex, turn] of benchmark.turns.entries()) {
        const actual = await adapter.evaluate(benchmark, turn, turnIndex, priorTurns);
        priorTurns.push(actual);
        const scores = scoreEvaluation(turn, actual);
        const failures = failuresFor(
          benchmark,
          turn,
          turnIndex,
          actual,
          scores,
        );
        const performanceFailure = (
          actual.latencyMs > (turn.rules.maximumLatencyMs ?? Number.POSITIVE_INFINITY)
          || actual.tokens > (turn.rules.maximumTokens ?? Number.POSITIVE_INFINITY)
        );
        results.push({
          benchmarkId: benchmark.id,
          turn: turnIndex,
          category: benchmark.category,
          scores,
          passed: !failures.length && !performanceFailure,
          failures,
          performance: {
            latencyMs: actual.latencyMs,
            plannerMs: actual.plannerMs,
            retrievalMs: actual.retrievalMs,
            composerMs: actual.composerMs,
            llmMs: actual.llmMs,
            tokens: actual.tokens,
          },
          cacheHit: actual.cacheHit,
          telemetry: {
            plannerBypassed: actual.plannerBypassed,
            plannerRetries: actual.plannerRetries,
            plannerFallback: actual.plannerFallback,
            promptSize: actual.promptSize,
            evidenceCount: actual.evidenceCount,
            promptReductionPercent: actual.promptReductionPercent,
          },
        });
      }
    }
    const failures = results.flatMap(({ failures: items }) => items);
    const metric = (key: keyof MetricScores) =>
      average(results.map(({ scores }) => scores[key]));
    const conversation = [
      'conversationMemoryAccuracy', 'pronounResolution', 'contextPreservation',
      'followUpResolution', 'preferencePersistence',
    ] satisfies Array<keyof MetricScores>;
    const qualityMetrics = [
      metric('intentAccuracy'),
      metric('entityLinkingAccuracy'),
      metric('relationshipAccuracy'),
      metric('knowledgeRoutingAccuracy'),
      metric('recommendationAccuracy'),
      metric('citationCoverage'),
      1 - metric('hallucinationRate'),
      metric('constraintSatisfaction'),
      ...conversation.map(metric),
    ];
    const values = (key: keyof EvaluationCaseResult['performance']) =>
      results.map(({ performance }) => performance[key]);
    const failuresByCategory = failures.reduce<Record<string, number>>(
      (counts, failure) => ({
        ...counts,
        [failure.category]: (counts[failure.category] ?? 0) + 1,
      }),
      {},
    );
    const hardeningResults = results.filter(({ category }) =>
      ['ALIAS_VARIATION', 'MISSPELLING', 'FRANCHISE_WORDING', 'ABBREVIATION']
        .includes(category));
    const franchiseResults = results.filter(({ category }) =>
      ['FRANCHISE_WORDING', 'FRANCHISE'].includes(category));
    const hardeningMetric = (
      selected: EvaluationCaseResult[],
      key: keyof MetricScores,
    ) => selected.length
      ? average(selected.map(({ scores }) => scores[key])) : 1;

    return {
      schemaVersion: 1,
      generatedAt: new Date().toISOString(),
      benchmarkCount: benchmarks.length,
      turnCount: results.length,
      overallScore: average(qualityMetrics),
      intentAccuracy: metric('intentAccuracy'),
      retrievalAccuracy: metric('knowledgeRoutingAccuracy'),
      recommendationAccuracy: metric('recommendationAccuracy'),
      conversationAccuracy: average(conversation.map(metric)),
      citationCoverage: metric('citationCoverage'),
      groundingAccuracy: 1 - metric('hallucinationRate'),
      hallucinationRate: metric('hallucinationRate'),
      constraintSatisfaction: metric('constraintSatisfaction'),
      averageLatencyMs: average(values('latencyMs')),
      averageTokens: average(values('tokens')),
      cacheHitRate: average(results.map(({ cacheHit }) => Number(cacheHit))),
      plannerBypassRate: average(results.map(({ telemetry }) =>
        Number(telemetry.plannerBypassed))),
      plannerSuccessRate: 1 - average(results.map(({ failures: items }) =>
        Number(items.some(({ pipelineStage }) => pipelineStage.includes('Planner'))))),
      plannerRetryRate: average(results.map(({ telemetry }) =>
        Number(telemetry.plannerRetries > 0))),
      plannerFallbackRate: average(results.map(({ telemetry }) =>
        Number(telemetry.plannerFallback))),
      averagePromptSize: average(results.map(({ telemetry }) =>
        telemetry.promptSize)),
      averageEvidenceCount: average(results.map(({ telemetry }) =>
        telemetry.evidenceCount)),
      entityExtractionAccuracy: metric('entityLinkingAccuracy'),
      aliasResolutionAccuracy: hardeningMetric(
        hardeningResults,
        'entityLinkingAccuracy',
      ),
      franchiseResolutionAccuracy: hardeningMetric(
        franchiseResults,
        'entityLinkingAccuracy',
      ),
      clarificationRate: (() => {
        const ambiguous = results.filter(({ category }) => category === 'AMBIGUOUS');

        return ambiguous.length
          ? average(ambiguous.map(({ scores }) => Number(scores.intentAccuracy === 1)))
          : 0;
      })(),
      promptTokenReduction: average(results.map(({ telemetry }) =>
        telemetry.promptReductionPercent)),
      performance: {
        latency: percentile(values('latencyMs')),
        retrieval: percentile(values('retrievalMs')),
        planner: percentile(values('plannerMs')),
        composer: percentile(values('composerMs')),
        llm: percentile(values('llmMs')),
      },
      failuresByCategory,
      failures,
      results,
    };
  }
}
