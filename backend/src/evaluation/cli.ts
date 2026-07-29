import { resolve } from 'node:path';
import {
  BENCHMARK_DATASET_SIZE,
  buildBenchmarkDataset,
} from './benchmark-dataset.js';
import { DeterministicEvaluationAdapter } from './deterministic-evaluation.adapter.js';
import { EvaluationRunner } from './evaluation-runner.js';
import {
  QualityReportService,
  qualityGateFailures,
} from './quality-report.service.js';

const outputArgument = process.argv.find((argument) => argument.startsWith('--output='));
const thresholdsArgument = process.argv.find((argument) => argument.startsWith('--thresholds='));
const output = resolve(outputArgument?.split('=')[1] ?? 'evaluation-output');
const thresholdsPath = thresholdsArgument?.split('=')[1];
const dataset = buildBenchmarkDataset();
if (BENCHMARK_DATASET_SIZE < 500)
  throw new Error(`Evaluation dataset must contain at least 500 turns; received ${BENCHMARK_DATASET_SIZE}`);
const report = await EvaluationRunner.run(dataset, new DeterministicEvaluationAdapter());
await QualityReportService.write(report, output);
const thresholds = await QualityReportService.loadThresholds(thresholdsPath);
const failures = qualityGateFailures(report, thresholds);
process.stdout.write(`${JSON.stringify({
  benchmarks: report.benchmarkCount,
  turns: report.turnCount,
  overallScore: report.overallScore,
  intentAccuracy: report.intentAccuracy,
  retrievalAccuracy: report.retrievalAccuracy,
  recommendationAccuracy: report.recommendationAccuracy,
  conversationAccuracy: report.conversationAccuracy,
  groundingAccuracy: report.groundingAccuracy,
  plannerBypassRate: report.plannerBypassRate,
  plannerRetryRate: report.plannerRetryRate,
  plannerFallbackRate: report.plannerFallbackRate,
  entityExtractionAccuracy: report.entityExtractionAccuracy,
  aliasResolutionAccuracy: report.aliasResolutionAccuracy,
  franchiseResolutionAccuracy: report.franchiseResolutionAccuracy,
  clarificationRate: report.clarificationRate,
  plannerSuccessRate: report.plannerSuccessRate,
  averageEvidenceCount: report.averageEvidenceCount,
  promptTokenReduction: report.promptTokenReduction,
  p95LatencyMs: report.performance.latency.p95,
  qualityGate: failures.length ? 'FAILED' : 'PASSED',
}, null, 2)}\n`);
if (failures.length) {
  process.stderr.write(`Quality gate failed:\n- ${failures.join('\n- ')}\n`);
}
process.exit(failures.length ? 1 : 0);
