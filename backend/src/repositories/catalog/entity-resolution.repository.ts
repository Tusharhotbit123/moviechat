import { prisma } from '@/config';
import type { EntityResolutionRepository } from '@/interfaces/entity-resolution';
import { MovieRepository } from '@/repositories/movies';
import { serializeCatalogMovie } from './catalog.repository.js';

const include = {
  genres: { include: { genre: true } },
  people: { include: { person: true } },
  awards: { include: { award: true } },
  aliases: true,
} as const;

const ENTITY_STOP_WORDS = new Set(['a', 'an', 'and', 'of', 'the']);

export const PostgresEntityResolutionRepository: EntityResolutionRepository = {
  findCandidates: async (entity) => {
    const tokens = entity
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim()
      .split(/\s+/)
      .filter(
        (token) => token.length > 1 && !ENTITY_STOP_WORDS.has(token),
      );
    const tokenConditions = tokens.slice(0, 6).flatMap((token) => [
      { title: { contains: token, mode: 'insensitive' as const } },
      { originalTitle: { contains: token, mode: 'insensitive' as const } },
      { aliases: { some: { alias: { contains: token, mode: 'insensitive' as const } } } },
    ]);
    const movies = await prisma.movie.findMany({
      where: {
        OR: [
          { title: { equals: entity, mode: 'insensitive' } },
          { originalTitle: { equals: entity, mode: 'insensitive' } },
          { aliases: { some: { alias: { equals: entity, mode: 'insensitive' } } } },
          { title: { startsWith: entity, mode: 'insensitive' } },
          { originalTitle: { startsWith: entity, mode: 'insensitive' } },
          { aliases: { some: { alias: { startsWith: entity, mode: 'insensitive' } } } },
          ...tokenConditions,
        ],
      },
      include,
      take: 50,
    });

    return movies.map((movie) => ({
      movie: serializeCatalogMovie(movie),
      aliases: [movie.originalTitle, ...movie.aliases.map(({ alias }) => alias)].filter(
        (alias): alias is string => Boolean(alias),
      ),
    }));
  },
  // This is deliberately bounded by pg_trgm similarity, query length, a hard
  // result limit, and a second confidence threshold in EntityResolverService.
  fuzzyTitleCandidates: async (entity) => {
    if (entity.trim().length < 4) return [];
    const suggestions = await MovieRepository.suggestTitles(entity, 0.78, 10);
    if (!suggestions.length) return [];
    const movies = await prisma.movie.findMany({
      where: { title: { in: suggestions.map(({ title }) => title), mode: 'insensitive' } },
      include,
    });
    const scores = new Map(suggestions.map(({ title, score }) => [title.toLocaleLowerCase(), score]));

    return movies.map((movie) => ({
      movie: serializeCatalogMovie(movie),
      aliases: [movie.originalTitle, ...movie.aliases.map(({ alias }) => alias)].filter(
        (alias): alias is string => Boolean(alias),
      ),
      fuzzyScore: scores.get(movie.title.toLocaleLowerCase()) ?? 0,
    }));
  },
};
