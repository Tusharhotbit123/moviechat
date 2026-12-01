import { env } from '@/config';
import { logger } from '@/config/logger';

export class PipelineTrace {

  static stage(title: string, icon: string, fields: Record<string, unknown>, startedAt?: number): void {

    if (!env.DEBUG_PIPELINE) return;
    const all = startedAt === undefined ? fields : { ...fields, timeMs: Math.round(performance.now() - startedAt) };
    const lines = Object.entries(all).map(([key, value]) => `  ${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`);
    logger.info({ pipelineTrace: true, stage: title, ...all }, [`${icon} ${title}`, ...lines].join('\n'));

  }

  static failure(error: unknown, startedAt: number): void {

    logger.error({ pipelineTrace: true, error, timeMs: Math.round(performance.now() - startedAt) }, '❌ REQUEST FAILED');

  }

}
