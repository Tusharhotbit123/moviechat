import { prisma } from '@/config';

/** Verified catalog fields for one movie, as sent to the LLM. */
export type MovieFacts = Readonly<{
  movieId: string;
  title: string;
  wikipediaUrl: string;
  year: number | null;
  runtimeMinutes: number | null;
  genres: readonly string[];
  directors: readonly string[];
  cast: readonly string[];
  writers: readonly string[];
  producers: readonly string[];
  composers: readonly string[];
  cinematographers: readonly string[];
  editors: readonly string[];
  releaseDate: string | null;
  language: string | null;
  country: string | null;
  budget: number | null;
  boxOffice: number | null;
}>;

const select = {
  id: true,
  title: true,
  wikipediaUrl: true,
  releaseYear: true,
  runtimeMinutes: true,
  language: true,
  country: true,
  budget: true,
  boxOffice: true,
  genres: { select: { genre: { select: { name: true } } } },
  releaseDate: true,
  people: { select: { role: true, person: { select: { name: true } } } },
} as const;

type Row = Awaited<ReturnType<typeof findRows>>[number];

const findRows = (ids: readonly string[]) =>
  prisma.movie.findMany({ where: { id: { in: [...ids] } }, select });

/** Cast names kept per movie; the catalog stores no billing order, so this is a size cap only. */
const MAX_CAST = 15;

const credits = (row: Row, role: Row['people'][number]['role']): string[] => [
  ...new Set(
    row.people.filter((credit) => credit.role === role).map(({ person }) => person.name),
  ),
];

const toFacts = (row: Row): MovieFacts => ({
  movieId: row.id,
  title: row.title,
  wikipediaUrl: row.wikipediaUrl,
  year: row.releaseYear,
  runtimeMinutes: row.runtimeMinutes,
  genres: row.genres.map(({ genre }) => genre.name),
  directors: credits(row, 'DIRECTOR'),
  cast: credits(row, 'ACTOR').slice(0, MAX_CAST),
  writers: credits(row, 'WRITER'),
  producers: credits(row, 'PRODUCER'),
  composers: credits(row, 'COMPOSER'),
  cinematographers: credits(row, 'CINEMATOGRAPHER'),
  editors: credits(row, 'EDITOR'),
  releaseDate: row.releaseDate ? row.releaseDate.toISOString().slice(0, 10) : null,
  language: row.language,
  country: row.country,
  budget: row.budget === null ? null : Number(row.budget),
  boxOffice: row.boxOffice === null ? null : Number(row.boxOffice),
});

export class MovieFactsRepository {
  /** Facts for the given movies, in the order the ids were given. */
  static async facts(movieIds: readonly string[]): Promise<MovieFacts[]> {
    if (!movieIds.length) return [];
    const rows = new Map((await findRows(movieIds)).map((row) => [row.id, toFacts(row)]));

    return movieIds.flatMap((id) => rows.get(id) ?? []);
  }

  /**
   * Movies related to the given ones: a shared director counts most, then
   * each shared genre. Gives recommendations real catalog candidates to
   * choose from instead of the model's own memory.
   */
  static async related(
    movieIds: readonly string[],
    limit: number,
  ): Promise<MovieFacts[]> {
    if (!movieIds.length || limit <= 0) return [];
    const ranked = await prisma.$queryRaw<{ id: string }[]>`
      WITH seed_genres AS (
        SELECT DISTINCT genre_id FROM movie_genres WHERE movie_id = ANY(${[...movieIds]}::uuid[])
      ), seed_directors AS (
        SELECT DISTINCT person_id FROM movie_people
        WHERE role = 'DIRECTOR' AND movie_id = ANY(${[...movieIds]}::uuid[])
      )
      SELECT m.id
      FROM movies m
      LEFT JOIN movie_genres mg ON mg.movie_id = m.id AND mg.genre_id IN (SELECT genre_id FROM seed_genres)
      LEFT JOIN movie_people mp ON mp.movie_id = m.id AND mp.role = 'DIRECTOR'
        AND mp.person_id IN (SELECT person_id FROM seed_directors)
      WHERE m.id <> ALL(${[...movieIds]}::uuid[])
      GROUP BY m.id
      HAVING COUNT(DISTINCT mg.genre_id) + COUNT(DISTINCT mp.person_id) > 0
      ORDER BY 3 * COUNT(DISTINCT mp.person_id) + COUNT(DISTINCT mg.genre_id) DESC, m.title
      LIMIT ${limit}`;

    return MovieFactsRepository.facts(ranked.map(({ id }) => id));
  }
}
