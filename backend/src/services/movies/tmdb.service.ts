import { TmdbGateway } from '@/gateways/movies';
import { MovieRepository } from '@/repositories/movies';

type MediaType = 'movie' | 'tv';

export class TmdbService {
  static async details(id: number, type: MediaType = 'movie'): Promise<unknown> {
    const local = await MovieRepository.details(id, type);
    if (local) return local;
    const remote = await TmdbGateway.details(id, type);
    await MovieRepository.cache([remote as Record<string, unknown>], type);

    return remote;
  }

  static async search(query: string, page = 1): Promise<unknown> {
    const normalized = query.trim();
    const local = await MovieRepository.search(normalized);
    if (local.length)
      return { page: 1, results: local, total_pages: 1, total_results: local.length };
    const remote = (await TmdbGateway.search(normalized, page)) as {
      results?: Record<string, unknown>[];
    };
    if (remote.results?.length) await MovieRepository.cache(remote.results);

    return remote;
  }

  static trending(window: 'day' | 'week' = 'day'): Promise<unknown> {
    return TmdbGateway.trending(window);
  }

  static popular(type: MediaType = 'movie', page = 1): Promise<unknown> {
    return TmdbGateway.popular(type, page);
  }

  static upcoming(page = 1): Promise<unknown> {
    return TmdbGateway.upcoming(page);
  }

  static topRated(type: MediaType = 'movie', page = 1): Promise<unknown> {
    return TmdbGateway.topRated(type, page);
  }

  static genres(type: MediaType = 'movie'): Promise<unknown> {
    return TmdbGateway.genres(type);
  }

  static recommendations(id: number, type: MediaType = 'movie'): Promise<unknown> {
    return TmdbGateway.recommendations(id, type);
  }

  static person(id: number): Promise<unknown> {
    return TmdbGateway.person(id);
  }
}
