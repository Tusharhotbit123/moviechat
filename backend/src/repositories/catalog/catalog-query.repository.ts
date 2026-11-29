import type { Prisma } from '@prisma/client';
import { prisma } from '@/config';
import type { CatalogFilters } from '@/interfaces/catalog';
import type {
  DbOperation,
  DbResult,
  DbRow,
} from '@/services/chat/postprocessing/db-operation.js';
import { whereFor } from './catalog.repository.js';
import { MovieFactsRepository } from './movie-facts.repository.js';
import { MovieMatchRepository } from './movie-match.repository.js';

/** Runs a validated DB operation (see postprocessing/db-operation.ts) on the catalog. */

const select = {
  id: true,
  title: true,
  releaseYear: true,
  runtimeMinutes: true,
  boxOffice: true,
  wikipediaUrl: true,
} as const;

const ORDER: Readonly<
  Record<
    NonNullable<DbOperation['sort']>['field'],
    keyof Prisma.MovieOrderByWithRelationInput
  >
> = {
  year: 'releaseYear',
  runtime: 'runtimeMinutes',
  box_office: 'boxOffice',
  title: 'title',
};

const toRow = (movie: {
  id: string;
  title: string;
  releaseYear: number | null;
  runtimeMinutes: number | null;
  boxOffice: bigint | null;
  wikipediaUrl: string;
}): DbRow => ({
  movieId: movie.id,
  title: movie.title,
  year: movie.releaseYear,
  runtimeMinutes: movie.runtimeMinutes,
  boxOffice: movie.boxOffice === null ? null : Number(movie.boxOffice),
  wikipediaUrl: movie.wikipediaUrl,
});

export class CatalogQueryRepository {
  /** @param movieIds when given, a filter/top/count only looks at these movies (e.g. the two being compared) */
  static async run(
    operation: DbOperation,
    movieIds: readonly string[] = [],
  ): Promise<DbResult> {
    if (operation.op === 'related') {
      const [seed] = await MovieMatchRepository.match(operation.movie ?? '');
      if (!seed) return { rows: [], count: null };
      const related = await MovieFactsRepository.related([seed.movieId], operation.limit);

      return {
        rows: related.map((facts) => ({
          movieId: facts.movieId,
          title: facts.title,
          year: facts.year,
          runtimeMinutes: facts.runtimeMinutes,
          boxOffice: facts.boxOffice,
          wikipediaUrl: facts.wikipediaUrl,
        })),
        count: null,
      };
    }

    const where: Prisma.MovieWhereInput = {
      ...whereFor(operation.where as CatalogFilters),
      ...(operation.exclude.length
        ? { NOT: { title: { in: operation.exclude, mode: 'insensitive' } } }
        : {}),
      ...(movieIds.length ? { id: { in: [...movieIds] } } : {}),
    };
    if (operation.op === 'count')
      return { rows: [], count: await prisma.movie.count({ where }) };

    const sort = operation.sort;
    const movies = await prisma.movie.findMany({
      where: sort ? { ...where, [ORDER[sort.field]]: { not: null } } : where,
      select,
      orderBy: sort
        ? { [ORDER[sort.field]]: sort.direction }
        : [{ releaseYear: 'asc' }, { title: 'asc' }],
      take: operation.limit,
    });

    return { rows: movies.map(toRow), count: null };
  }
}
