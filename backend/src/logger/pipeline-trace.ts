import { env } from '@/config/env.js';
import { logger } from './logger.js';
import { getRequestLogContext } from './request-context.js';

const HEAVY_LINE = '='.repeat(80);
const LIGHT_LINE = '─'.repeat(40);
const MAX_PREVIEW_LENGTH = 500;
const MAX_ARRAY_ITEMS = 8;
const MAX_OBJECT_KEYS = 16;
const SENSITIVE_KEY =
  /(?:authorization|api.?key|secret|password|token|embedding|vector|system.?prompt|user.?prompt)/iu;
const RESET = '\u001B[0m';
const STAGE_COLORS: Readonly<Record<string, string>> = Object.freeze({
  'REQUEST START': '\u001B[1;36m',
  PREPROCESS: '\u001B[36m',
  'CONVERSATION RESOLVER': '\u001B[93m',
  'QUERY ANALYSIS': '\u001B[35m',
  'INTENT CLASSIFIER': '\u001B[95m',
  'TASK PLANNER': '\u001B[34m',
  RETRIEVAL: '\u001B[33m',
  CONTEXT: '\u001B[32m',
  PROMPT: '\u001B[94m',
  GENERATION: '\u001B[96m',
  RESPONSE: '\u001B[92m',
  'REQUEST COMPLETE': '\u001B[1;32m',
  'REQUEST FAILED': '\u001B[1;31m',
});

type TraceFields = Readonly<Record<string, unknown>>;

const elapsed = (startedAt: number): number =>
  Math.round((performance.now() - startedAt) * 100) / 100;

const truncateText = (value: string, maximum = MAX_PREVIEW_LENGTH): string =>
  value.length <= maximum ? value : `${value.slice(0, maximum)}… [truncated]`;

const safeValue = (value: unknown, depth = 0): unknown => {
  if (typeof value === 'string') return truncateText(value);
  if (
    value === null ||
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    typeof value === 'undefined'
  )
    return value;
  if (depth >= 3) return '[truncated]';
  if (Array.isArray(value))
    return [
      ...value.slice(0, MAX_ARRAY_ITEMS).map((item) => safeValue(item, depth + 1)),
      ...(value.length > MAX_ARRAY_ITEMS
        ? [`… ${value.length - MAX_ARRAY_ITEMS} more items`]
        : []),
    ];
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>);

    return Object.fromEntries(
      entries
        .slice(0, MAX_OBJECT_KEYS)
        .map(([key, item]) => [
          key,
          SENSITIVE_KEY.test(key) ? '[redacted]' : safeValue(item, depth + 1),
        ]),
    );
  }

  return String(value);
};

const safeFields = (fields: TraceFields): TraceFields => safeValue(fields) as TraceFields;

const displayValue = (value: unknown): string => {
  if (typeof value === 'string') return value;
  if (value === undefined) return 'unavailable';

  return JSON.stringify(value);
};

const message = (
  icon: string,
  title: string,
  fields: TraceFields,
  boundary = LIGHT_LINE,
): string => {
  const output = [
    boundary,
    `${icon} ${title}`,
    boundary,
    ...Object.entries(fields).map(([key, value]) => `  ${key}: ${displayValue(value)}`),
  ].join('\n');

  if (!env.LOG_PRETTY) return output;
  const color = STAGE_COLORS[title] ?? '\u001B[37m';

  return `${color}${output}${RESET}`;
};

export class PipelineTrace {
  static readonly enabled = env.DEBUG_PIPELINE;

  static start(fields: TraceFields): void {
    if (!PipelineTrace.enabled) return;
    const context = getRequestLogContext();
    const safe = safeFields({
      requestId: context?.requestId,
      timestamp: new Date().toISOString(),
      ...fields,
    });
    logger.info(
      { pipelineTrace: true, traceStage: 'REQUEST_START', ...safe },
      message('🎬', 'REQUEST START', safe, HEAVY_LINE),
    );
  }

  static stage(
    title: string,
    icon: string,
    fields: TraceFields,
    startedAt: number,
  ): void {
    if (!PipelineTrace.enabled) return;
    const safe = safeFields({ ...fields, timeMs: elapsed(startedAt) });
    logger.info(
      {
        pipelineTrace: true,
        traceStage: title.replaceAll(' ', '_'),
        ...safe,
      },
      message(icon, title, safe),
    );
  }

  static classifier(
    rankings: readonly Readonly<{ intent: string; confidence: number }>[],
  ): void {
    if (!PipelineTrace.enabled) return;
    const candidates = rankings.map(({ intent, confidence }) => ({
      intent,
      confidence: Math.round(confidence * 10_000) / 10_000,
    }));
    logger.info(
      {
        pipelineTrace: true,
        traceStage: 'INTENT_CLASSIFIER',
        candidateRankings: candidates,
      },
      message('🎯', 'INTENT CLASSIFIER', {
        candidateRankings: candidates.map(
          ({ intent, confidence }) =>
            `${intent.padEnd(24, '.')} ${confidence.toFixed(4)}`,
        ),
      }),
    );
  }

  static failure(stage: string, error: unknown, startedAt: number): void {
    if (!PipelineTrace.enabled) return;
    const safe = safeFields({
      failedStage: stage,
      timeMs: elapsed(startedAt),
      error: error instanceof Error ? error.message : String(error),
    });
    logger.error(
      { pipelineTrace: true, traceStage: 'REQUEST_FAILURE', ...safe },
      message('❌', 'REQUEST FAILED', safe, HEAVY_LINE),
    );
  }

  static complete(response: string, startedAt?: number): void {
    if (!PipelineTrace.enabled) return;
    const context = getRequestLogContext();
    const origin = startedAt ?? context?.requestStartedAt ?? performance.now();
    const safe = safeFields({
      responsePreview: truncateText(response),
      totalRequestTimeMs: elapsed(origin),
    });
    logger.info(
      { pipelineTrace: true, traceStage: 'REQUEST_COMPLETE', ...safe },
      message('✅', 'REQUEST COMPLETE', safe, HEAVY_LINE),
    );
  }
}
