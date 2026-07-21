import { BadRequestException } from '@/exceptions';
import { queues } from '@/queues';
import { TmdbService } from '@/services/movies';

type MediaType = 'movie' | 'tv';
type SyncInput = { mode?: 'feed' | 'search'; query?: string; pages?: number };
type Candidate = { id: number; mediaType: MediaType };

export class LiveMovieSyncService {
  static async sync(input: SyncInput, progress?: (value: number) => Promise<void>) {
    const pages = Math.min(20, Math.max(1, input.pages ?? 1));
    const candidates =
      input.mode === 'search'
        ? await LiveMovieSyncService.search(input.query, pages)
        : await LiveMovieSyncService.feed(pages);
    let queued = 0;
    let failed = 0;

    for (const [index, candidate] of candidates.entries()) {
      try {
        const detail = await TmdbService.details(candidate.id, candidate.mediaType);
        await queues.knowledgeEtl.add(
          'tmdb-document',
          { type: 'tmdb', input: detail },
          {
            deduplication: {
              id: `tmdb-${candidate.mediaType}-${candidate.id}`,
              ttl: 60 * 60 * 1000,
            },
          },
        );
        queued += 1;
      } catch {
        failed += 1;
      }

      if (progress) await progress(Math.round(((index + 1) / candidates.length) * 100));
    }

    return { discovered: candidates.length, queued, skipped: 0, failed };
  }

  private static async search(query: string | undefined, pages: number) {
    if (!query?.trim())
      throw new BadRequestException('A query is required for live search');

    return LiveMovieSyncService.unique(
      await Promise.all(
        Array.from({ length: pages }, (_, index) =>
          TmdbService.search(query.trim(), index + 1),
        ),
      ),
    );
  }

  private static async feed(pages: number) {
    const requests: Promise<unknown>[] = [TmdbService.trending('day')];
    for (let page = 1; page <= pages; page += 1) {
      requests.push(
        TmdbService.popular('movie', page),
        TmdbService.popular('tv', page),
        TmdbService.topRated('movie', page),
        TmdbService.topRated('tv', page),
        TmdbService.upcoming(page),
      );
    }

    return LiveMovieSyncService.unique(await Promise.all(requests));
  }

  private static unique(responses: unknown[]): Candidate[] {
    const found = new Map<string, Candidate>();
    for (const response of responses) {
      if (!response || typeof response !== 'object') continue;
      const results = (response as Record<string, unknown>).results;
      if (!Array.isArray(results)) continue;

      for (const entry of results) {
        if (!entry || typeof entry !== 'object') continue;
        const item = entry as Record<string, unknown>;
        const id = Number(item.id);
        const mediaType =
          item.media_type === 'tv' || 'first_air_date' in item ? 'tv' : 'movie';
        if (Number.isInteger(id) && item.media_type !== 'person')
          found.set(`${mediaType}:${id}`, { id, mediaType });
      }
    }

    return [...found.values()];
  }
}
