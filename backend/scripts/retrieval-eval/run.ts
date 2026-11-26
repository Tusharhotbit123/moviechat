/**
 * Retrieval benchmark against the real database and local models.
 *
 * Runs the same query path as ChatPipeline (preprocess → analyze → resolve →
 * understand → retrieve) and scores where the expected movie first appears.
 *
 *   pnpm eval:retrieval [--label=baseline] [--verbose]
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { prisma } from '../../src/config/database.js';
import { redis } from '../../src/config/redis.js';
import { ConversationContextService } from '../../src/services/chat/conversation/conversation-context.service.js';
import { QueryPreprocessingService } from '../../src/services/chat/preprocessing/index.js';
import { EntityLinker } from '../../src/services/chat/query-understanding/entity-linker.service.js';
import { QueryUnderstandingService } from '../../src/services/chat/query-understanding/index.js';
import { ChatRetrievalService } from '../../src/services/chat/retrieval/index.js';

type Case = Readonly<{ kind: string; query: string; expectedTitles: readonly string[] }>;
type Result = Readonly<{
  kind: string;
  query: string;
  rank: number | null;
  chunks: number;
  latencyMs: number;
  /** Per-stage timings: analysis (linking + intent model) and retrieval. */
  understandMs?: number;
  retrieveMs?: number;
  intent: string;
  strategy: string;
  entities: string[];
  filters: unknown;
  top: string[];
  /** Movie and section of the first chunk, to judge which part of a page was chosen. */
  topChunk?: string | undefined;
  error?: string;
}>;

const here = path.dirname(fileURLToPath(import.meta.url));
const argument = (name: string): string | undefined =>
  process.argv.find((value) => value.startsWith(`--${name}=`))?.split('=')[1];
const label = argument('label') ?? 'run';
const verbose = process.argv.includes('--verbose');

const normalizeTitle = (value: string): string =>
  value
    .replace(/\s+\((?:\d{4}\s+)?film\)$/iu, '')
    .trim()
    .toLocaleLowerCase();

const percentile = (values: number[], p: number): number => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);

  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]!;
};

const summarize = (results: readonly Result[]) => {
  const count = results.length || 1;
  const hit = (k: number) =>
    results.filter(({ rank }) => rank !== null && rank <= k).length / count;
  const round = (value: number) => Math.round(value * 1000) / 1000;

  return {
    cases: results.length,
    recallAt1: round(hit(1)),
    recallAt3: round(hit(3)),
    recallAt5: round(hit(5)),
    recallAtAll: round(hit(Number.POSITIVE_INFINITY)),
    mrr: round(results.reduce((sum, { rank }) => sum + (rank ? 1 / rank : 0), 0) / count),
    zeroResultRate: round(results.filter(({ chunks }) => chunks === 0).length / count),
    p50Ms: Math.round(
      percentile(
        results.map(({ latencyMs }) => latencyMs),
        50,
      ),
    ),
    p95Ms: Math.round(
      percentile(
        results.map(({ latencyMs }) => latencyMs),
        95,
      ),
    ),
  };
};

const runCase = async ({ kind, query, expectedTitles }: Case): Promise<Result> => {
  const startedAt = performance.now();
  const expected = new Set(expectedTitles.map(normalizeTitle));
  try {
    const raw = QueryPreprocessingService.process(query);
    const nlp = await EntityLinker.analyze(raw.originalQuery);
    const resolution = ConversationContextService.resolve(raw, nlp, []);
    const canonical =
      resolution.resolvedQuery === raw.originalQuery
        ? raw
        : QueryPreprocessingService.process(resolution.resolvedQuery);
    const understanding = await QueryUnderstandingService.understand(
      canonical,
      undefined,
      resolution,
      canonical === raw ? nlp : await EntityLinker.analyze(canonical.originalQuery),
    );
    const understoodAt = performance.now();
    const retrieval = await ChatRetrievalService.retrieve(canonical, understanding);
    const retrievedAt = performance.now();
    const titles = [
      ...new Set(
        retrieval.chunks.map((chunk) => normalizeTitle(chunk.movieTitle ?? chunk.source)),
      ),
    ];
    const index = titles.findIndex((title) => expected.has(title));

    return {
      kind,
      query,
      rank: index >= 0 ? index + 1 : null,
      chunks: retrieval.chunks.length,
      latencyMs: performance.now() - startedAt,
      understandMs: Math.round(understoodAt - startedAt),
      retrieveMs: Math.round(retrievedAt - understoodAt),
      intent: understanding.intent,
      strategy: retrieval.strategy,
      entities: understanding.entities.map(({ type, name }) => `${type}:${name}`),
      filters: understanding.filters,
      top: titles.slice(0, 5),
      topChunk: retrieval.chunks[0]
        ? `${retrieval.chunks[0].movieTitle ?? '?'} — ${retrieval.chunks[0].section ?? '?'}`
        : undefined,
    };
  } catch (error) {
    return {
      kind,
      query,
      rank: null,
      chunks: 0,
      latencyMs: performance.now() - startedAt,
      intent: 'ERROR',
      strategy: 'ERROR',
      entities: [],
      filters: {},
      top: [],
      error: error instanceof Error ? error.message : String(error),
    };
  }
};

const main = async (): Promise<void> => {
  const cases = JSON.parse(
    await readFile(path.join(here, 'cases.json'), 'utf8'),
  ) as Case[];
  await runCase(cases[0]!); // warm up models and connections

  const results: Result[] = [];
  for (const testCase of cases) results.push(await runCase(testCase));

  const kinds = [...new Set(results.map(({ kind }) => kind))];
  const report = {
    label,
    createdAt: new Date().toISOString(),
    overall: summarize(results),
    byKind: Object.fromEntries(
      kinds.map((kind) => [
        kind,
        summarize(results.filter((result) => result.kind === kind)),
      ]),
    ),
    results,
  };

  const outputDirectory = path.resolve(here, '../../evaluation-output');
  await mkdir(outputDirectory, { recursive: true });
  const outputFile = path.join(outputDirectory, `retrieval-${label}.json`);
  await writeFile(outputFile, `${JSON.stringify(report, null, 2)}\n`);

  console.log(
    `\nRetrieval eval "${label}" → ${path.relative(process.cwd(), outputFile)}\n`,
  );
  console.table({ overall: report.overall, ...report.byKind });
  const misses = results.filter(({ rank }) => rank === null || rank > 3);
  if (misses.length) {
    console.log('\nMisses (rank > 3):');
    for (const miss of misses)
      console.log(
        `  [${miss.kind}] ${miss.query}\n    rank=${miss.rank ?? '-'} strategy=${miss.strategy} chunks=${miss.chunks}` +
          ` entities=${JSON.stringify(miss.entities)} filters=${JSON.stringify(miss.filters)}` +
          `${miss.error ? ` error=${miss.error}` : ''}${verbose ? `\n    top=${JSON.stringify(miss.top)}` : ''}`,
      );
  }
};

main()
  .catch((error: unknown) => {
    console.error(
      error instanceof Error ? (error.stack ?? error.message) : String(error),
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
    redis.disconnect();
  });
