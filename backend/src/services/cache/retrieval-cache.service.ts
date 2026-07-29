import { createHash } from 'node:crypto';
import { env, prisma } from '@/config';
import { logger } from '@/logger';
import { RedisCacheService } from './redis-cache.service.js';

const digest = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const PIPELINE_CACHE_VERSION = 'unambiguous-catalog-scope-v7';

export class RetrievalCacheService {
  static async version(): Promise<string> {
    if (env.NODE_ENV === 'test') return 'test';
    const aggregate = await prisma.knowledgeDocument.aggregate({ _max: { updatedAt: true }, _count: true });

    return `${aggregate._count}:${aggregate._max.updatedAt?.getTime() ?? 0}`;
  }

  static async get<T>(namespace: 'plan' | 'catalog' | 'vector' | 'execution' | 'knowledge-profile' | 'recommendation-graph' | 'metadata' | 'awards', input: unknown): Promise<T | null> {
    if (env.NODE_ENV === 'test') return null;
    try {
      return await RedisCacheService.get<T>(`retrieval:${PIPELINE_CACHE_VERSION}:${await RetrievalCacheService.version()}:${namespace}:${digest(input)}`);
    } catch (error) {
      logger.warn({ error, namespace }, 'Retrieval cache read failed');

      return null;
    }
  }

  static async set<T>(namespace: 'plan' | 'catalog' | 'vector' | 'execution' | 'knowledge-profile' | 'recommendation-graph' | 'metadata' | 'awards', input: unknown, value: T): Promise<void> {
    if (env.NODE_ENV === 'test') return;
    try {
      await RedisCacheService.set(`retrieval:${PIPELINE_CACHE_VERSION}:${await RetrievalCacheService.version()}:${namespace}:${digest(input)}`, value, 300);
    } catch (error) {
      logger.warn({ error, namespace }, 'Retrieval cache write failed');
    }
  }
}
