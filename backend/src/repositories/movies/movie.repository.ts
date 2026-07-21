import type { Prisma } from '@prisma/client';
import { prisma } from '@/config';

type MediaType = 'movie' | 'tv';
type MovieRecord = Record<string, unknown>;

export class MovieRepository {
  static async suggestTitle(value: string): Promise<string | null> {
    const rows = await prisma.$queryRaw<Array<{ title: string; score: number }>>`
      SELECT title, similarity(title, ${value})::float AS score
      FROM knowledge_documents
      WHERE status = 'READY'::"DocumentStatus" AND similarity(title, ${value}) > 0.25
      ORDER BY score DESC, updated_at DESC
      LIMIT 1`;

    return rows[0]?.title ?? null;
  }

  static async search(query: string, limit = 20): Promise<MovieRecord[]> {
    const [cached, documents] = await Promise.all([
      prisma.movieCache.findMany({
        where: { title: { contains: query, mode: 'insensitive' } },
        orderBy: { updatedAt: 'desc' },
        take: limit,
      }),
      prisma.knowledgeDocument.findMany({
        where: {
          status: 'READY',
          title: { contains: query, mode: 'insensitive' },
          externalId: { not: null },
        },
        include: { chunks: { orderBy: { chunkIndex: 'asc' }, take: 1 } },
        orderBy: { updatedAt: 'desc' },
        take: limit,
      }),
    ]);
    const found = new Map<string, MovieRecord>();
    for (const item of cached) {
      const data = item.data as MovieRecord;
      found.set(`${item.mediaType}:${item.tmdbId}`, {
        ...data,
        id: item.tmdbId,
        media_type: item.mediaType === 'TV' ? 'tv' : 'movie',
      });
    }

    for (const document of documents) {
      const id = Number(document.externalId);
      if (!Number.isInteger(id)) continue;
      const metadata = document.metadata as MovieRecord;
      const mediaType: MediaType = metadata.mediaType === 'tv' ? 'tv' : 'movie';
      const key = `${mediaType === 'tv' ? 'TV' : 'MOVIE'}:${id}`;
      if (found.has(key)) continue;
      found.set(key, {
        id,
        media_type: mediaType,
        ...(mediaType === 'tv' ? { name: document.title } : { title: document.title }),
        overview: document.chunks[0]?.content ?? '',
        poster_path: metadata.posterPath ?? metadata.poster_path ?? null,
        vote_average: Number(metadata.voteAverage ?? metadata.vote_average ?? 0),
        release_date: metadata.releaseDate ?? metadata.release_date ?? null,
        first_air_date: metadata.first_air_date ?? null,
        source: 'database',
      });
    }

    return [...found.values()].slice(0, limit);
  }

  static async details(id: number, type: MediaType): Promise<MovieRecord | null> {
    const mediaType = type === 'tv' ? 'TV' : 'MOVIE';
    const cached = await prisma.movieCache.findUnique({
      where: { tmdbId_mediaType: { tmdbId: id, mediaType } },
    });
    if (cached) return cached.data as MovieRecord;
    const document = await prisma.knowledgeDocument.findFirst({
      where: {
        status: 'READY',
        externalId: String(id),
        OR: [{ sourceUri: `tmdb:${type}:${id}` }, { sourceType: 'csv' }],
      },
      include: { chunks: { orderBy: { chunkIndex: 'asc' }, take: 1 } },
      orderBy: { updatedAt: 'desc' },
    });
    if (!document) return null;
    const metadata = document.metadata as MovieRecord;

    return {
      id,
      ...(type === 'tv' ? { name: document.title } : { title: document.title }),
      media_type: type,
      overview: document.chunks[0]?.content ?? '',
      poster_path: metadata.posterPath ?? metadata.poster_path ?? null,
      vote_average: Number(metadata.voteAverage ?? metadata.vote_average ?? 0),
      release_date: metadata.releaseDate ?? metadata.release_date ?? null,
      first_air_date: metadata.first_air_date ?? null,
      source: 'database',
    };
  }

  static async cache(items: MovieRecord[], fallbackType?: MediaType) {
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    await Promise.all(
      items.map((item) => {
        const id = Number(item.id);
        const type: MediaType =
          item.media_type === 'tv' ? 'tv' : (fallbackType ?? 'movie');
        const title = String(item.title ?? item.name ?? 'Untitled');

        return prisma.movieCache.upsert({
          where: {
            tmdbId_mediaType: { tmdbId: id, mediaType: type === 'tv' ? 'TV' : 'MOVIE' },
          },
          update: {
            title,
            data: item as Prisma.InputJsonValue,
            fetchedAt: new Date(),
            expiresAt,
          },
          create: {
            tmdbId: id,
            mediaType: type === 'tv' ? 'TV' : 'MOVIE',
            title,
            data: item as Prisma.InputJsonValue,
            expiresAt,
          },
        });
      }),
    );
  }
}
