import { resolve } from 'node:path';
import { EvaluationRunner } from './evaluation-runner.js';
import { loadEvaluationDataset } from './evaluation-dataset.js';
import { formatConsoleReport, writeReports } from './evaluation-reporter.js';
import { productionEvaluationDependencies } from './production-dependencies.js';

const argument = (name: string): string | undefined => {
  const index = process.argv.indexOf(name);

  return index >= 0 ? process.argv[index + 1] : undefined;
};

const datasetPath = resolve(
  argument('--dataset') ?? 'evaluation/conversation-evaluation-200.json',
);
const outputPath = resolve(argument('--output') ?? 'evaluation/reports/latest.json');
const markdownPath = resolve(argument('--markdown') ?? 'evaluation/reports/latest.md');

try {
  const dataset = await loadEvaluationDataset(datasetPath);
  const report = await new EvaluationRunner(productionEvaluationDependencies)
    .run(dataset, datasetPath);
  await writeReports(report, outputPath, markdownPath);
  process.stdout.write(formatConsoleReport(report));
  process.stdout.write(`JSON report: ${outputPath}\n`);
  process.stdout.write(`Markdown report: ${markdownPath}\n`);
  if (report.summary.failed > 0) process.exitCode = 1;
} catch (error) {
  process.stderr.write(`Evaluation failed: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
