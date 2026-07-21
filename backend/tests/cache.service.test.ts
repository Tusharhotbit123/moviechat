import { describe, expect, it, vi } from 'vitest';
import { RedisCacheService } from '@/services/cache';

const { redis } = vi.hoisted(() => ({ redis: { set: vi.fn() } }));

vi.mock('@/config', () => ({ redis }));

describe('RedisCacheService', () => {
  it('serializes cached values with a TTL', async () => {
    redis.set.mockResolvedValue('OK');
    await RedisCacheService.set('movie:1', { title: 'Heat' }, 60);
    expect(redis.set).toHaveBeenCalledWith('movie:1', '{"title":"Heat"}', 'EX', 60);
  });
});
