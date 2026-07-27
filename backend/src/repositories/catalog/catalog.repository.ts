import type { Prisma } from '@prisma/client';
import { prisma } from '@/config';
import type {
  CatalogFilters,
  CatalogGroupField,
  CatalogMovie,
  CatalogRepository as CatalogRepositoryContract,
  CatalogSortDirection,
  CatalogSortField,
} from '@/interfaces/catalog';

const include = {
  genres: { include: { genre: true } },
  people: { include: { person: true } },
  awards: { include: { award: true } },
} satisfies Prisma.MovieInclude;

type MovieRow = Prisma.MovieGetPayload<{ include: typeof include }>;

export const serializeCatalogMovie = (movie: MovieRow): CatalogMovie => ({
  id: movie.id,
  title: movie.title,
  originalTitle: movie.originalTitle,
  overview: movie.overview,
  releaseDate: movie.releaseDate?.toISOString() ?? null,
  releaseYear: movie.releaseYear,
  runtimeMinutes: movie.runtimeMinutes,
  language: movie.language,
  country: movie.country,
  certification: movie.certification,
  collection: movie.collection,
  budget: movie.budget?.toString() ?? null,
  boxOffice: movie.boxOffice?.toString() ?? null,
  wikipediaUrl: movie.wikipediaUrl,
  genres: movie.genres.map(({ genre }) => genre.name),
  people: movie.people.map(({ person, role }) => ({ name: person.name, role })),
  awards: movie.awards.map(({ award, category, won }) => ({ name: award.name, category, won })),
});

const textFilter = (value: string | string[]): Prisma.StringFilter =>
  Array.isArray(value) ? { in: value, mode: 'insensitive' } : { contains: value, mode: 'insensitive' };

const numberFilter = (value: number | { gt?: number | undefined; gte?: number | undefined; lt?: number | undefined; lte?: number | undefined }): Prisma.IntNullableFilter => {
  if (typeof value === 'number') return { equals: value };

  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined));
};

const whereFor = (filters: CatalogFilters = {}): Prisma.MovieWhereInput => {
  const where: Prisma.MovieWhereInput = {};
  if (filters.title !== undefined) where.title = textFilter(filters.title);
  if (filters.year !== undefined) where.releaseYear = numberFilter(filters.year);
  if (filters.runtime !== undefined) where.runtimeMinutes = numberFilter(filters.runtime);
  if (filters.language !== undefined) where.language = textFilter(filters.language);
  if (filters.country !== undefined) where.country = textFilter(filters.country);
  if (filters.certification !== undefined) where.certification = textFilter(filters.certification);
  if (filters.collection !== undefined) where.collection = textFilter(filters.collection);
  if (filters.genre !== undefined) where.genres = { some: { genre: { name: textFilter(filters.genre) } } };
  if (filters.director !== undefined) where.people = { some: { role: 'DIRECTOR', person: { name: textFilter(filters.director) } } };
  if (filters.actor !== undefined) {
    const actor = { people: { some: { role: 'ACTOR' as const, person: { name: textFilter(filters.actor) } } } };
    where.AND = [...(Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : []), actor];
  }

  if (filters.award !== undefined) {
    const award = { awards: { some: { award: { name: textFilter(filters.award) } } } };
    where.AND = [...(Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : []), award];
  }

  return where;
};

const rows = async (where: Prisma.MovieWhereInput = {}, orderBy?: Prisma.MovieOrderByWithRelationInput, take?: number): Promise<MovieRow[]> => {
  const options: Prisma.MovieFindManyArgs = { where, include };
  if (orderBy) options.orderBy = orderBy;
  if (take !== undefined) options.take = take;

  return prisma.movie.findMany(options) as Promise<MovieRow[]>;
};

const orderField = (field: CatalogSortField): keyof Prisma.MovieOrderByWithRelationInput => {
  if (field === 'release_date') return 'releaseDate';
  if (field === 'runtime') return 'runtimeMinutes';

  return field === 'title' ? 'title' : 'title';
};

export const PostgresCatalogRepository: CatalogRepositoryContract = {
  findMovie: async (entity) => {
    const movie = await prisma.movie.findFirst({ where: { title: { equals: entity, mode: 'insensitive' } }, include });

    return movie ? serializeCatalogMovie(movie) : null;
  },
  findMovies: async (entities) => (await rows({ title: { in: entities, mode: 'insensitive' } })).map(serializeCatalogMovie),
  countMovies: (filters = {}) => prisma.movie.count({ where: whereFor(filters) }),
  filterMovies: async (filters) => (await rows(whereFor(filters))).map(serializeCatalogMovie),
  listMovies: async () => (await rows({}, { title: 'asc' })).map(serializeCatalogMovie),
  groupMovies: async (field: CatalogGroupField, filters = {}) => {
    const movies = (await rows(whereFor(filters))).map(serializeCatalogMovie);

    return movies.reduce<Record<string, CatalogMovie[]>>((groups, movie) => {
      const values = field === 'genre' ? movie.genres as string[]
        : field === 'director' ? (movie.people as Array<{ name: string; role: string }>).filter(({ role }) => role === 'DIRECTOR').map(({ name }) => name)
          : [field === 'decade' ? `${Math.floor(Number(movie.releaseYear) / 10) * 10}s` : String(movie[field] ?? 'unknown')];
      for (const key of values.length ? values : ['unknown']) (groups[key] ??= []).push(movie);

      return groups;
    }, {});
  },
  sortMovies: async (field: CatalogSortField, direction: CatalogSortDirection, movieIds) =>
    (await rows(movieIds ? { id: { in: movieIds } } : {}, { [orderField(field)]: direction })).map(serializeCatalogMovie),
  limitMovies: async (limit, movieIds) =>
    (await rows(movieIds ? { id: { in: movieIds } } : {}, { title: 'asc' }, limit)).map(serializeCatalogMovie),
};

export const catalogMovieTitle = (movie: CatalogMovie): string => String(movie.title ?? 'Untitled');
