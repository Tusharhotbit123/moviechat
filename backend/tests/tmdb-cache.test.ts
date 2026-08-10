import { beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '@/config/env.js';
import { TmdbGateway } from '@/gateways/movies';

const { logger, redis } = vi.hoisted(() => ({
  logger: { info: vi.fn(), warn: vi.fn() },
  redis: { get: vi.fn(), set: vi.fn() },
}));

vi.mock('@/config', () => ({ redis }));
vi.mock('@/logger', () => ({ logger }));

const responseData = { id: 1726, title: 'Iron Man' };
const fetchResponse = (): Response =>
  new Response(JSON.stringify(responseData), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
const languageQuery = new URLSearchParams({
  language: env.ETL_LIVE_SYNC_LANGUAGE,
}).toString();

describe('TmdbGateway cache policy', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockImplementation(async () =>
      fetchResponse()));
    redis.get.mockResolvedValue(null);
    redis.set.mockResolvedValue('OK');
  });

  it('returns a cached response without calling TMDB', async () => {
    redis.get.mockResolvedValue(JSON.stringify(responseData));

    await expect(TmdbGateway.trending('day')).resolves.toEqual(responseData);

    expect(redis.get).toHaveBeenCalledWith(
      `tmdb:/trending/all/day?${languageQuery}`,
    );
    expect(fetch).not.toHaveBeenCalled();
    expect(redis.set).not.toHaveBeenCalled();
  });

  it.each([
    ['details', () => TmdbGateway.details(1726, 'movie'), 21_600],
    ['search', () => TmdbGateway.search('Iron Man', 2), 1800],
    ['trending', () => TmdbGateway.trending('week'), 900],
    ['popular', () => TmdbGateway.popular('movie', 2), 1800],
    ['upcoming', () => TmdbGateway.upcoming(2), 3600],
    ['top rated', () => TmdbGateway.topRated('movie', 2), 3600],
    ['genres', () => TmdbGateway.genres('movie'), 86_400],
    ['recommendations', () => TmdbGateway.recommendations(1726, 'movie'), 3600],
    ['person', () => TmdbGateway.person(500), 86_400],
  ] as const)('preserves the %s TTL', async (_name, request, ttl) => {
    await expect(request()).resolves.toEqual(responseData);

    expect(redis.set).toHaveBeenCalledWith(
      expect.stringMatching(/^tmdb:\//u),
      JSON.stringify(responseData),
      'EX',
      ttl,
    );
  });

  it('treats a Redis read failure as a cache miss', async () => {
    const error = new Error('Redis unavailable');
    redis.get.mockRejectedValue(error);

    await expect(TmdbGateway.trending('day')).resolves.toEqual(responseData);

    expect(fetch).toHaveBeenCalledOnce();
    expect(logger.warn).toHaveBeenCalledWith(
      { error },
      'TMDB cache read failed',
    );
  });

  it('treats malformed cached JSON as a cache miss', async () => {
    redis.get.mockResolvedValue('{not-json');

    await expect(TmdbGateway.trending('day')).resolves.toEqual(responseData);

    expect(fetch).toHaveBeenCalledOnce();
    expect(redis.set).toHaveBeenCalledOnce();
  });

  it('returns successful TMDB data when the cache write fails', async () => {
    const error = new Error('Redis unavailable');
    redis.set.mockRejectedValue(error);

    await expect(TmdbGateway.trending('day')).resolves.toEqual(responseData);

    expect(logger.warn).toHaveBeenCalledWith(
      { error },
      'TMDB cache write failed',
    );
  });
});
