import { and, countDistinct, desc, eq, gt, inArray, notInArray, sql } from 'drizzle-orm';
import { db, prisma } from '@/config';
import { Movie, MovieGenre, MoviePerson } from '@/generated/drizzle/schema.js';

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

/** Cast names kept per movie; the catalog stores no billing order, so this is a size cap only. */
const MAX_CAST = 15;

export class MovieFactsRepository {

  /** Facts for the given movies, in the order the ids were given. */
  static async facts(movieIds: string[]): Promise<MovieFacts[]> {

    if (!movieIds.length) return [];
    const rows = await prisma.movie.findMany({
      where: { id: { in: movieIds } },
      select: {
        id: true,
        title: true,
        wikipediaUrl: true,
        releaseYear: true,
        releaseDate: true,
        runtimeMinutes: true,
        language: true,
        country: true,
        budget: true,
        boxOffice: true,
        genres: { select: { genre: { select: { name: true } } } },
        people: { select: { role: true, person: { select: { name: true } } } },
      },
    });
    const facts = new Map<string, MovieFacts>();
    for (const row of rows) {

      const people = new Map<string, Set<string>>();
      for (const { role, person } of row.people) people.set(role, (people.get(role) ?? new Set()).add(person.name));
      facts.set(row.id, {
        movieId: row.id,
        title: row.title,
        wikipediaUrl: row.wikipediaUrl,
        year: row.releaseYear,
        runtimeMinutes: row.runtimeMinutes,
        genres: row.genres.map(({ genre }) => genre.name),
        directors: [...(people.get('DIRECTOR') ?? [])],
        cast: [...(people.get('ACTOR') ?? [])].slice(0, MAX_CAST),
        writers: [...(people.get('WRITER') ?? [])],
        producers: [...(people.get('PRODUCER') ?? [])],
        composers: [...(people.get('COMPOSER') ?? [])],
        cinematographers: [...(people.get('CINEMATOGRAPHER') ?? [])],
        editors: [...(people.get('EDITOR') ?? [])],
        releaseDate: row.releaseDate?.toISOString().slice(0, 10) ?? null,
        language: row.language,
        country: row.country,
        budget: row.budget === null ? null : Number(row.budget),
        boxOffice: row.boxOffice === null ? null : Number(row.boxOffice),
      });

    }

    return movieIds.flatMap((id) => facts.get(id) ?? []);

  }

  /**
   * Movies related to the given ones: a shared director counts most, then
   * each shared genre. Gives recommendations real catalog candidates to
   * choose from instead of the model's own memory.
   */
  static async related(movieIds: string[], limit: number): Promise<MovieFacts[]> {

    if (!movieIds.length || limit <= 0) return [];
    const genres = countDistinct(MovieGenre.genreId);
    const directors = countDistinct(MoviePerson.personId);
    const seedGenres = db
      .selectDistinct({ id: MovieGenre.genreId })
      .from(MovieGenre)
      .where(inArray(MovieGenre.movieId, movieIds));
    const seedDirectors = db
      .selectDistinct({ id: MoviePerson.personId })
      .from(MoviePerson)
      .where(and(eq(MoviePerson.role, 'DIRECTOR'), inArray(MoviePerson.movieId, movieIds)));
    const ranked = await db
      .select({ id: Movie.id })
      .from(Movie)
      .leftJoin(MovieGenre, and(eq(MovieGenre.movieId, Movie.id), inArray(MovieGenre.genreId, seedGenres)))
      .leftJoin(MoviePerson, and(
        eq(MoviePerson.movieId, Movie.id),
        eq(MoviePerson.role, 'DIRECTOR'),
        inArray(MoviePerson.personId, seedDirectors),
      ))
      .where(notInArray(Movie.id, movieIds))
      .groupBy(Movie.id)
      .having(gt(sql`${genres} + ${directors}`, 0))
      .orderBy(desc(sql`3 * ${directors} + ${genres}`), Movie.title)
      .limit(limit);

    return MovieFactsRepository.facts(ranked.map(({ id }) => id));

  }

}
