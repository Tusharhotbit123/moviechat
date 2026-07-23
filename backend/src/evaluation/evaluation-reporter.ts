import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { EvaluationCaseResult, EvaluationReport } from './evaluation.types.js';

const metricLines = (report: EvaluationReport): string[] => {
  const { summary } = report;

  return [
    `Total Tests                  ${summary.totalCases}`,
    `Passed                       ${summary.passed}`,
    `Failed                       ${summary.failed}`,
    `Success Rate                 ${summary.successRate.toFixed(2)}%`,
    `Planner Accuracy             ${summary.plannerAccuracy.toFixed(2)}%`,
    `Entity Resolution Accuracy   ${summary.entityResolution.toFixed(2)}%`,
    `Retrieval Accuracy           ${summary.retrievalAccuracy.toFixed(2)}%`,
    `Conversation Memory Accuracy ${summary.conversationMemoryAccuracy.toFixed(2)}%`,
    `Groundedness Accuracy        ${summary.groundednessAccuracy.toFixed(2)}%`,
    `Fallback Rate                ${summary.fallbackRate.toFixed(2)}%`,
    `Average Latency              ${summary.averageLatencyMs.toFixed(2)} ms`,
    `Average Retrieved Chunks     ${summary.averageRetrievedChunks.toFixed(2)}`,
  ];
};

export const formatConsoleReport = (report: EvaluationReport): string => [
  '',
  'MovieChat Evaluation',
  `Dataset: ${report.dataset}`,
  '',
  ...metricLines(report),
  '',
  ...report.summary.failureBreakdownByCategory.map(({ category, failed, total }) =>
    `${category}: ${failed}/${total} failed`),
  '',
].join('\n');

const jsonBlock = (value: unknown): string =>
  `\`\`\`json\n${JSON.stringify(value, null, 2)}\n\`\`\``;

const transcript = (result: EvaluationCaseResult): string =>
  result.conversationTranscript.length
    ? result.conversationTranscript
      .map(({ role, content }) => `**${role === 'user' ? 'User' : 'Assistant'}:** ${content}`)
      .join('\n\n')
    : '_No completed transcript._';

const failedCaseMarkdown = (result: EvaluationCaseResult): string => `### ${result.id}

- Category: \`${result.category}\`
- Root cause: **${result.rootCause ?? 'validation'}**
- Latency: ${result.latencyMs} ms
- Validation notes: ${result.validationNotes.join('; ') || result.error || 'No detail'}

#### Conversation transcript

${transcript(result)}

#### Expected

${jsonBlock(result.expected)}

#### Actual

${jsonBlock(result.actual)}

#### Planner output

${jsonBlock(result.plannerOutput)}

#### Execution plan

${jsonBlock(result.executionPlan)}

#### Retrieved evidence

${jsonBlock(result.retrievedEvidence)}

#### Assistant response

${result.response || '_Empty response_'}
`;

export const formatMarkdownReport = (report: EvaluationReport): string => {
  const { summary } = report;
  const failed = report.cases.filter(({ passed }) => !passed);
  const categoryRows = summary.failureBreakdownByCategory
    .map(({ category, total, failed: count, successRate }) =>
      `| ${category} | ${total} | ${count} | ${successRate.toFixed(2)}% |`)
    .join('\n');

  return `# MovieChat Evaluation Report

- Generated: ${report.generatedAt}
- Dataset: \`${report.dataset}\`

## Summary

| Metric | Result |
| --- | ---: |
${metricLines(report).map((line) => {
    const match = line.match(/^(.+?)\s{2,}(.+)$/);

    return `| ${match?.[1] ?? line} | ${match?.[2] ?? ''} |`;
  }).join('\n')}

## Failure breakdown by category

| Category | Total | Failed | Success rate |
| --- | ---: | ---: | ---: |
${categoryRows}

## Failed tests

${failed.length ? failed.map(failedCaseMarkdown).join('\n---\n\n') : 'All tests passed.'}
`;
};

export const writeReports = async (
  report: EvaluationReport,
  jsonPath: string,
  markdownPath: string,
): Promise<void> => {
  await Promise.all([
    mkdir(dirname(jsonPath), { recursive: true }),
    mkdir(dirname(markdownPath), { recursive: true }),
  ]);
  await Promise.all([
    writeFile(jsonPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8'),
    writeFile(markdownPath, formatMarkdownReport(report), 'utf8'),
  ]);
};

export const writeJsonReport = async (
  report: EvaluationReport,
  outputPath: string,
): Promise<void> => {
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
};
