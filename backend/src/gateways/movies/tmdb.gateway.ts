import { redis } from '@/config';
import { env } from '@/config/env.js';
import { BadRequestException, InternalServerException } from '@/exceptions';
import { logger } from '@/logger';

type MediaType = 'movie' | 'tv';

export class TmdbGateway {
  private static async getCachedResponse<T>(key: string): Promise<T | null> {
    try {
      const value = await redis.get(key);

      return value === null ? null : JSON.parse(value) as T;
    } catch (error) {
      logger.warn({ error }, 'TMDB cache read failed');

      return null;
    }
  }

  private static async setCachedResponse<T>(
    key: string,
    value: T,
    ttlSeconds: number,
  ): Promise<void> {
    try {
      await redis.set(key, JSON.stringify(value), 'EX', ttlSeconds);
    } catch (error) {
      logger.warn({ error }, 'TMDB cache write failed');
    }
  }

  private static async request(
    path: string,
    params: Record<string, string | number> = {},
    ttl = 3600,
  ): Promise<unknown> {
    if (!env.TMDB_API_TOKEN) {
      throw new InternalServerException('TMDB is not configured');
    }

    const query = new URLSearchParams(
      Object.entries({ language: env.ETL_LIVE_SYNC_LANGUAGE, ...params }).map(
        ([key, value]): [string, string] => [key, String(value)],
      ),
    ).toString();
    const resource = `${path}${query ? `?${query}` : ''}`;
    const cacheKey = `tmdb:${resource}`;
    const cached = await TmdbGateway.getCachedResponse<unknown>(cacheKey);

    if (cached !== null) return cached;

    const started = performance.now();
    const response = await fetch(`${env.TMDB_BASE_URL}${resource}`, {
      headers: {
        Authorization: `Bearer ${env.TMDB_API_TOKEN}`,
        accept: 'application/json',
      },
      signal: AbortSignal.timeout(10_000),
    });

    logger.info(
      {
        path,
        status: response.status,
        latencyMs: Math.round(performance.now() - started),
      },
      'TMDB request',
    );

    if (!response.ok) {
      if (response.status === 404) {
        throw new BadRequestException('TMDB resource not found');
      }

      throw new InternalServerException('TMDB request failed');
    }

    const data: unknown = await response.json();
    await TmdbGateway.setCachedResponse(cacheKey, data, ttl);

    return data;
  }

  static details(id: number, type: MediaType) {
    return TmdbGateway.request(
      `/${type}/${id}`,
      {
        append_to_response:
          'credits,keywords,videos,external_ids,recommendations,release_dates,content_ratings',
      },
      21_600,
    );
  }

  static search(query: string, page: number) {
    return TmdbGateway.request(
      '/search/multi',
      { query, page, include_adult: 'false' },
      1800,
    );
  }

  static trending(window: 'day' | 'week') {
    return TmdbGateway.request(`/trending/all/${window}`, {}, 900);
  }

  static popular(type: MediaType, page: number) {
    return TmdbGateway.request(`/${type}/popular`, { page }, 1800);
  }

  static upcoming(page: number) {
    return TmdbGateway.request('/movie/upcoming', { page }, 3600);
  }

  static topRated(type: MediaType, page: number) {
    return TmdbGateway.request(`/${type}/top_rated`, { page }, 3600);
  }

  static genres(type: MediaType) {
    return TmdbGateway.request(`/genre/${type}/list`, {}, 86_400);
  }

  static recommendations(id: number, type: MediaType) {
    return TmdbGateway.request(`/${type}/${id}/recommendations`, {}, 3600);
  }

  static watchProviders(id: number, type: MediaType) {
    return TmdbGateway.request(`/${type}/${id}/watch/providers`, {}, 21_600);
  }

  static images(id: number, type: MediaType) {
    return TmdbGateway.request(
      `/${type}/${id}/images`,
      { include_image_language: 'en,null' },
      21_600,
    );
  }

  static person(id: number) {
    return TmdbGateway.request(
      `/person/${id}`,
      { append_to_response: 'combined_credits,external_ids' },
      86_400,
    );
  }

  static discover(
    type: MediaType,
    options: { genreId?: number; year?: number; page?: number },
  ) {
    return TmdbGateway.request(
      `/discover/${type}`,
      {
        page: options.page ?? 1,
        ...(options.genreId ? { with_genres: options.genreId } : {}),
        ...(options.year
          ? type === 'movie'
            ? { primary_release_year: options.year }
            : { first_air_date_year: options.year }
          : {}),
        sort_by: 'popularity.desc',
        include_adult: 'false',
      },
      1800,
    );
  }
}
