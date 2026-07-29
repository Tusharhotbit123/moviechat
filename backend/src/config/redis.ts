import { Redis } from 'ioredis';
import { env } from '@/config/env.js';
import { logger } from '@/logger';

export const redis = new Redis(env.REDIS_URL, {
  maxRetriesPerRequest: null,
  enableReadyCheck: true,
  lazyConnect: env.NODE_ENV === 'test'
    || process.env.MOVIECHAT_OFFLINE_EVALUATION === '1',
});

redis.on('error', (error) => logger.error({ error }, 'Redis error'));

export const createRedisConnection = (): Redis =>
  new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
    lazyConnect: env.NODE_ENV === 'test'
      || process.env.MOVIECHAT_OFFLINE_EVALUATION === '1',
  });

export const bullConnection = (() => {
  const url = new URL(env.REDIS_URL);

  return {
    host: url.hostname,
    port: Number(url.port || 6379),
    ...(url.username ? { username: decodeURIComponent(url.username) } : {}),
    ...(url.password ? { password: decodeURIComponent(url.password) } : {}),
    ...(url.pathname.length > 1 ? { db: Number(url.pathname.slice(1)) } : {}),
  };
})();
