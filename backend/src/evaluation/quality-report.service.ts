import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import type { EvaluationReport } from './evaluation.types.js';

export interface QualityThresholds {
  overallScore: number;
  intentAccuracy: number;
  entityAccuracy: number;
  retrievalAccuracy: number;
  groundingAccuracy: number;
  plannerSuccess: number;
  recommendationAccuracy: number;
  conversationAccuracy: number;
  citationCoverage: number;
  maximumHallucinationRate: number;
  maximumP95LatencyMs: number;
}

export const defaultQualityThresholds: QualityThresholds = {
  overallScore: 0.8,
  intentAccuracy: 0.85,
  entityAccuracy: 0.85,
  retrievalAccuracy: 0.8,
  groundingAccuracy: 0.98,
  plannerSuccess: 0.98,
  recommendationAccuracy: 0.75,
  conversationAccuracy: 0.8,
  citationCoverage: 0.95,
  maximumHallucinationRate: 0.02,
  maximumP95LatencyMs: 2_000,
};

export const qualityGateFailures = (
  report: EvaluationReport,
  thresholds: QualityThresholds = defaultQualityThresholds,
): string[] => [
  ...(report.overallScore < thresholds.overallScore
    ? [`Overall score ${report.overallScore.toFixed(3)} < ${thresholds.overallScore}`] : []),
  ...(report.intentAccuracy < thresholds.intentAccuracy
    ? [`Intent accuracy ${report.intentAccuracy.toFixed(3)} < ${thresholds.intentAccuracy}`] : []),
  ...(report.entityExtractionAccuracy < thresholds.entityAccuracy
    ? [`Entity accuracy ${report.entityExtractionAccuracy.toFixed(3)} < ${thresholds.entityAccuracy}`] : []),
  ...(report.retrievalAccuracy < thresholds.retrievalAccuracy
    ? [`Retrieval accuracy ${report.retrievalAccuracy.toFixed(3)} < ${thresholds.retrievalAccuracy}`] : []),
  ...(report.groundingAccuracy < thresholds.groundingAccuracy
    ? [`Grounding accuracy ${report.groundingAccuracy.toFixed(3)} < ${thresholds.groundingAccuracy}`] : []),
  ...(report.plannerSuccessRate < thresholds.plannerSuccess
    ? [`Planner success ${report.plannerSuccessRate.toFixed(3)} < ${thresholds.plannerSuccess}`] : []),
  ...(report.recommendationAccuracy < thresholds.recommendationAccuracy
    ? [`Recommendation accuracy ${report.recommendationAccuracy.toFixed(3)} < ${thresholds.recommendationAccuracy}`] : []),
  ...(report.conversationAccuracy < thresholds.conversationAccuracy
    ? [`Conversation accuracy ${report.conversationAccuracy.toFixed(3)} < ${thresholds.conversationAccuracy}`] : []),
  ...(report.citationCoverage < thresholds.citationCoverage
    ? [`Citation coverage ${report.citationCoverage.toFixed(3)} < ${thresholds.citationCoverage}`] : []),
  ...(report.hallucinationRate > thresholds.maximumHallucinationRate
    ? [`Hallucination rate ${report.hallucinationRate.toFixed(3)} > ${thresholds.maximumHallucinationRate}`] : []),
  ...(report.performance.latency.p95 > thresholds.maximumP95LatencyMs
    ? [`P95 latency ${report.performance.latency.p95.toFixed(1)}ms > ${thresholds.maximumP95LatencyMs}ms`] : []),
];

const percentage = (value: number): string => `${(value * 100).toFixed(1)}%`;

const dashboard = (report: EvaluationReport, history: EvaluationReport[]): string => `# MovieChat Quality Dashboard

Generated: ${report.generatedAt}

| Metric | Score |
|---|---:|
| Overall score | ${percentage(report.overallScore)} |
| Intent accuracy | ${percentage(report.intentAccuracy)} |
| Retrieval accuracy | ${percentage(report.retrievalAccuracy)} |
| Recommendation accuracy | ${percentage(report.recommendationAccuracy)} |
| Conversation accuracy | ${percentage(report.conversationAccuracy)} |
| Citation coverage | ${percentage(report.citationCoverage)} |
| Grounding accuracy | ${percentage(report.groundingAccuracy)} |
| Hallucination rate | ${percentage(report.hallucinationRate)} |
| Constraint satisfaction | ${percentage(report.constraintSatisfaction)} |
| Cache hit rate | ${percentage(report.cacheHitRate)} |
| Planner bypass rate | ${percentage(report.plannerBypassRate)} |
| Planner success rate | ${percentage(report.plannerSuccessRate)} |
| Planner retry rate | ${percentage(report.plannerRetryRate)} |
| Planner fallback rate | ${percentage(report.plannerFallbackRate)} |
| Entity extraction accuracy | ${percentage(report.entityExtractionAccuracy)} |
| Alias resolution accuracy | ${percentage(report.aliasResolutionAccuracy)} |
| Franchise resolution accuracy | ${percentage(report.franchiseResolutionAccuracy)} |
| Clarification rate | ${percentage(report.clarificationRate)} |
| Prompt token reduction | ${percentage(report.promptTokenReduction / 100)} |
| Average prompt size | ${report.averagePromptSize.toFixed(1)} |
| Average evidence count | ${report.averageEvidenceCount.toFixed(1)} |
| Average latency | ${report.averageLatencyMs.toFixed(1)} ms |
| Average tokens | ${report.averageTokens.toFixed(1)} |

## Performance

| Stage | P50 | P95 | P99 |
|---|---:|---:|---:|
${Object.entries(report.performance).map(([stage, values]) =>
    `| ${stage} | ${values.p50.toFixed(1)} | ${values.p95.toFixed(1)} | ${values.p99.toFixed(1)} |`).join('\n')}

## Failures by category

${Object.entries(report.failuresByCategory).length
    ? Object.entries(report.failuresByCategory)
      .sort((left, right) => right[1] - left[1])
      .map(([category, count]) => `- ${category}: ${count}`).join('\n')
    : 'No failures.'}

## Regression history

| Generated | Overall | Intent | Retrieval | Recommendation | Conversation |
|---|---:|---:|---:|---:|---:|
${history.slice(-20).map((item) =>
    `| ${item.generatedAt} | ${percentage(item.overallScore)} | ${percentage(item.intentAccuracy)} | ${percentage(item.retrievalAccuracy)} | ${percentage(item.recommendationAccuracy)} | ${percentage(item.conversationAccuracy)} |`).join('\n')}
`;

export class QualityReportService {
  static async write(
    report: EvaluationReport,
    outputDirectory = resolve('evaluation-output'),
  ): Promise<void> {
    await mkdir(outputDirectory, { recursive: true });
    const historyPath = resolve(outputDirectory, 'history.json');
    let history: EvaluationReport[] = [];
    try {
      history = JSON.parse(await readFile(historyPath, 'utf8')) as EvaluationReport[];
    } catch {
      history = [];
    }
    history = [...history, report].slice(-100);
    await Promise.all([
      writeFile(resolve(outputDirectory, 'latest.json'), `${JSON.stringify(report, null, 2)}\n`),
      writeFile(resolve(outputDirectory, 'failures.json'), `${JSON.stringify(report.failures, null, 2)}\n`),
      writeFile(historyPath, `${JSON.stringify(history, null, 2)}\n`),
      writeFile(resolve(outputDirectory, 'dashboard.md'), dashboard(report, history)),
    ]);
  }

  static async loadThresholds(path?: string): Promise<QualityThresholds> {
    if (!path) return defaultQualityThresholds;
    const parsed = JSON.parse(await readFile(path, 'utf8')) as Partial<QualityThresholds>;

    return { ...defaultQualityThresholds, ...parsed };
  }
}

export const ensureReportDirectory = async (file: string): Promise<void> => {
  await mkdir(dirname(file), { recursive: true });
};
