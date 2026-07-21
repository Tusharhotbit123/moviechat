import { redis } from '@/config';

export class RedisCacheService {
  static async get<T>(key: string): Promise<T | null> {
    const value = await redis.get(key);

    return value ? (JSON.parse(value) as T) : null;
  }

  static async set<T>(key: string, value: T, ttlSeconds = 300): Promise<void> {
    await redis.set(key, JSON.stringify(value), 'EX', ttlSeconds);
  }

  static async invalidate(key: string): Promise<void> {
    await redis.del(key);
  }

  static async invalidateByPattern(pattern: string): Promise<number> {
    let cursor = '0';
    let deleted = 0;

    do {
      const [next, keys] = await redis.scan(cursor, 'MATCH', pattern, 'COUNT', 100);
      cursor = next;
      if (keys.length) deleted += await redis.del(...keys);
    } while (cursor !== '0');

    return deleted;
  }

  static ttl(key: string): Promise<number> {
    return redis.ttl(key);
  }
}
