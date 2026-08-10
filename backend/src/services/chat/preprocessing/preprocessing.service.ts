import { performance } from 'node:perf_hooks';
import { env } from '@/config/env.js';
import { logger } from '@/logger';
import { defaultProcessors } from './processors.js';
import {
  emptyContext,
  type CanonicalQuery,
  type PreprocessingDebugResult,
  type ProcessingContext,
  type QueryProcessor,
} from './types.js';

const configuredProcessors = (): QueryProcessor[] => {
  const disabled = new Set(
    env.PREPROCESSING_DISABLED_PROCESSORS.split(',')
      .map((name) => name.trim())
      .filter(Boolean),
  );

  return defaultProcessors().filter((processor) => !disabled.has(processor.name));
};

const execute = (
  query: string,
  processors: readonly QueryProcessor[],
): { result: CanonicalQuery; executionTimeMs: number } => {
  const startedAt = performance.now();
  let context: ProcessingContext = emptyContext(query);

  for (const processor of processors) {
    const stageStartedAt = performance.now();
    const processed = processor.process(context);
    context = { ...processed, originalQuery: context.originalQuery };
    logger.info(
      {
        processorName: processor.name,
        executionTimeMs: performance.now() - stageStartedAt,
      },
      'Query preprocessing stage completed',
    );
  }

  return { result: context, executionTimeMs: performance.now() - startedAt };
};

export class QueryPreprocessingService {
  static process(
    query: string,
    processors: readonly QueryProcessor[] = configuredProcessors(),
  ): CanonicalQuery {
    return execute(query, processors).result;
  }

  static debug(
    query: string,
    processors: readonly QueryProcessor[] = configuredProcessors(),
  ): PreprocessingDebugResult {
    const { result, executionTimeMs } = execute(query, processors);

    return {
      result,
      processors: processors.map(({ name }) => name),
      stageCount: processors.length,
      executionTimeMs,
    };
  }
}
