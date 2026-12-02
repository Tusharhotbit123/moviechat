import { and, asc, count, desc, eq, gt, gte, ilike, inArray, isNotNull, lt, lte, notInArray, or, type SQL, sql } from 'drizzle-orm';
import { db } from '@/config';
import { Genre, KnowledgeChunk, KnowledgeDocument, Movie, MovieAlias, MovieGenre, MoviePerson, Person } from '@drizzle/schema.js';
import { MovieChunkRepository } from '@/repositories/movieChunks';
import type { DbOperation, DbResult } from '@/services/chat/5Postprocessing/index.js';

export type MovieMatch = Readonly<{ movieId: string; title: string; year: number | null; typo: boolean }>;

type Request =
  | { kind: 'match'; text: string; year?: number | null }
  | { kind: 'query'; operation: DbOperation; movieIds?: string[] }
  | { kind: 'node'; id: string; depth: number; section?: string };
type Results = {
  match: MovieMatch[];
  query: DbResult;
  node: GraphNode | null;
};

type Link = { id: string; name: string };
type Lists = 'genres' | 'directors' | 'cast' | 'writers' | 'producers' | 'composers' | 'cinematographers' | 'editors' | 'related';

/** A catalog node (movie, person or genre) read to some depth; relations are links to other nodes. */
export type GraphNode = Link
  & Partial<Record<Lists, Link[]>>
  & Partial<Record<'year' | 'runtimeMinutes' | 'budget' | 'boxOffice', number | null>>
  & Partial<Record<'releaseDate' | 'language' | 'country' | 'wikipediaUrl', string | null>>
  & Record<string, unknown>;
type Candidate = { movie: Omit<MovieMatch, 'typo'> & { key: string }; name: string; form: string[] };

export class MovieMetadataRepository {

  private static cache: { candidates: Candidate[]; people: Set<string>; loadedAt: number } | null = null;

  static lookup<K extends Request['kind']>(request: Extract<Request, { kind: K }>): Promise<Results[K]>;

  static async lookup(req: Request): Promise<Results[keyof Results]> {

    switch (req.kind) {
      case 'match': {

        const { text, year } = req; // request object
        const titleLookup = year !== undefined;

        const roman: Record<string, string> = { ii: '2', iii: '3', iv: '4', v: '5', vi: '6' };
        const articles = new Set(['the', 'a', 'an']);
        const cues = new Set(['movie', 'film']);

        if (!MovieMetadataRepository.cache || Date.now() - MovieMetadataRepository.cache.loadedAt > 5 * 60_000) {

          const [movies, persons] = await Promise.all([
            db
              .select({
                id: Movie.id,
                title: Movie.title,
                originalTitle: Movie.originalTitle,
                releaseYear: Movie.releaseYear,
                aliases: sql<string[]>`coalesce(array_agg(${MovieAlias.alias}) filter (where ${MovieAlias.alias} is not null), '{}')`,
              })
              .from(Movie)
              .leftJoin(MovieAlias, eq(MovieAlias.movieId, Movie.id))
              .groupBy(Movie.id),
            db.select({ name: Person.name }).from(Person),
          ]);
          const texts = [
            ...movies.flatMap((movie) => [movie.title, movie.originalTitle ?? '', ...movie.aliases]),
            ...persons.map(({ name }) => name),
          ];
          const tokens = new Map(texts.map((text) => [
            text,
            text
              .normalize('NFKD')
              .replace(/\p{M}/gu, '')
              .toLocaleLowerCase()
              .split(/[^\p{L}\p{N}]+/u)
              .filter(Boolean)
              .map((token) => roman[token] ?? token),
          ]));
          const candidates = movies.flatMap((row) => {

            const movie = { movieId: row.id, title: row.title, year: row.releaseYear, key: tokens.get(row.title)!.join(' ') };
            const names = [...new Set([row.title, row.originalTitle ?? '', ...row.aliases].filter(Boolean))];

            return names.flatMap((name) => {

              const full = tokens.get(name)!;

              return (articles.has(full[0] ?? '') && full.length > 1 ? [full, full.slice(1)] : [full]).map((form) => ({ movie, name, form }));

            });

          });
          candidates.sort((left, right) => right.form.length - left.form.length);
          const people = new Set(persons.flatMap(({ name }) => tokens.get(name)!).filter((word) => word.length >= 5));
          MovieMetadataRepository.cache = { candidates, people, loadedAt: Date.now() };

        }

        const { candidates, people } = MovieMetadataRepository.cache;
        const words = text
          .normalize('NFKD')
          .replace(/\p{M}/gu, '')
          .toLocaleLowerCase()
          .split(/[^\p{L}\p{N}]+/u)
          .filter(Boolean)
          .map((token) => roman[token] ?? token);
        const years = new Set(titleLookup ? (year ? [year] : []) : (text.match(/\b(?:19|20)\d{2}\b/gu) ?? []).map(Number));
        let found: { movie: Candidate['movie']; at: number; typo: boolean; typed: string | undefined }[] = [];

        for (const allowTypo of [false, true]) {

          const taken = new Set<number>();
          for (const { movie, name, form } of candidates)
            for (let at = 0; at + form.length <= words.length; at++) {

              const span = form.map((_, offset) => at + offset);
              if (span.some((index) => taken.has(index))) continue;

              let typos = 0;
              let typed: string | undefined;
              let same = true;
              for (let i = 0; i < form.length && same; i++) {

                const [w, t] = [words[at + i]!, form[i]!];
                if (w === t) continue;
                const maxEdits = Math.min(w.length, t.length) >= 8 ? 2 : 1;
                if (!allowTypo || people.has(w) || w.length < 5 || t.length < 5) {

                  same = false;
                  continue;

                }

                const d = Array.from({ length: w.length + 1 }, (_, x) =>
                  Array.from({ length: t.length + 1 }, (__, y) => (x === 0 ? y : y === 0 ? x : 0)));
                for (let x = 1; x <= w.length; x++)
                  for (let y = 1; y <= t.length; y++) {

                    const cost = w[x - 1] === t[y - 1] ? 0 : 1;
                    d[x]![y] = Math.min(d[x - 1]![y]! + 1, d[x]![y - 1]! + 1, d[x - 1]![y - 1]! + cost);
                    if (x > 1 && y > 1 && w[x - 1] === t[y - 2] && w[x - 2] === t[y - 1])
                      d[x]![y] = Math.min(d[x]![y]!, d[x - 2]![y - 2]! + 1);

                  }

                if (d[w.length]![t.length]! > maxEdits) same = false;
                else {

                  typos++;
                  typed = w;

                }

              }

              if (!same || typos > 1) continue;

              if (!titleLookup && form.length === 1 && (form[0]!.length <= 4 || /^\d+$/u.test(form[0]!))) {

                const before = words[at - 1] ?? '';
                const escaped = name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
                const cued
                  = cues.has(before)
                    || (articles.has(before) && cues.has(words[at - 2] ?? ''))
                    || (!/^\d+$/u.test(name)
                      && [...text.matchAll(new RegExp(`\\b${escaped}\\b`, 'gu'))].some((hit) => {

                        const lead = text.slice(0, hit.index).trimEnd();

                        return lead !== '' && !/[.!?]$/u.test(lead);

                      }));
                if (!cued) continue;

              }

              found.push({ movie, at, typo: allowTypo, typed });
              if (!candidates.some((other) => other.movie !== movie && other.form.join(' ') === form.join(' ')))
                span.forEach((index) => taken.add(index));
              break;

            }

          if (found.length) break;

        }

        // A typo match only stands when the typed word isn't a real word in the indexed text:
        // "lonely robot" must not become the movie "Robots", but "interstelar" may become "Interstellar".
        const typedWords = [...new Set(found.flatMap(({ typed }) => (typed ? [typed] : [])))];
        if (typedWords.length) {

          const known = await db.execute<{ word: string }>(sql`
            select word from unnest(array[${sql.join(typedWords.map((word) => sql`${word}`), sql`, `)}]::text[]) as word
            where exists (
              select 1 from ${KnowledgeChunk} where ${KnowledgeChunk.searchVector} @@ plainto_tsquery('english', word)
            )`);
          const knownWords = new Set(known.rows.map(({ word }) => word));
          found = found.filter(({ typed }) => !typed || !knownWords.has(typed));

        }

        const groups = new Map<string, typeof found>();
        for (const item of found) groups.set(item.movie.key, [...(groups.get(item.movie.key) ?? []), item]);
        found = [...groups.values()].flatMap((group) => {

          const dated = group.filter(({ movie }) => movie.year !== null && years.has(movie.year));

          return group.length > 1 && dated.length ? dated : group;

        });

        return [...new Map(found.map((item) => [item.movie.movieId, item])).values()]
          .sort((left, right) => left.at - right.at)
          .slice(0, 3)
          .map(({ movie, typo }) => ({ movieId: movie.movieId, title: movie.title, year: movie.year, typo }));

      }

      case 'node': {

        const [type, key = ''] = req.id.split(':');
        const depth = Math.max(0, req.depth);
        if (type === 'movie') {

          const [movie] = await db.select().from(Movie).where(eq(Movie.id, key));
          if (!movie) return null;
          const node: GraphNode = { id: req.id, name: movie.title, year: movie.releaseYear };
          if (depth < 1) return node;
          const [genres, credits] = await Promise.all([
            db
              .select({ id: Genre.id, name: Genre.name })
              .from(MovieGenre)
              .innerJoin(Genre, eq(Genre.id, MovieGenre.genreId))
              .where(eq(MovieGenre.movieId, key))
              .orderBy(MovieGenre.genreId),
            db
              .select({ id: Person.id, name: Person.name, role: MoviePerson.role })
              .from(MoviePerson)
              .innerJoin(Person, eq(Person.id, MoviePerson.personId))
              .where(eq(MoviePerson.movieId, key)),
          ]);
          const crew: Record<string, { id: string; name: string }[]> = {};
          for (const { id, name, role } of credits) (crew[role] ??= []).push({ id: `person:${id}`, name });
          Object.assign(node, {
            runtimeMinutes: movie.runtimeMinutes,
            genres: genres.map(({ id, name }) => ({ id: `genre:${id}`, name })),
            directors: crew.DIRECTOR ?? [],
            cast: (crew.ACTOR ?? []).slice(0, depth < 2 ? 5 : 15),
          });
          if (depth < 2) return node;
          const related = (await db.execute(sql`
            with seed_genres as (select genre_id from movie_genres where movie_id = ${key}),
            credits as (
              select mp.movie_id, mp.role, regexp_replace(pe.name, '^[*[:space:]]+', '') as name
              from movie_people mp join people pe on pe.id = mp.person_id where mp.role in ('DIRECTOR', 'ACTOR')
            ),
            seed_people as (select name, role from credits where movie_id = ${key}),
            scored as (
              select m.id, m.title, m.release_year,
                (select count(*) from credits c join seed_people s using (name, role)
                  where c.movie_id = m.id and c.role = 'DIRECTOR') as directors,
                (select count(*) from credits c join seed_people s using (name, role)
                  where c.movie_id = m.id and c.role = 'ACTOR') as actors,
                (select count(*) from movie_genres g join seed_genres using (genre_id) where g.movie_id = m.id) as shared_genres,
                (select count(*) from movie_genres g where g.movie_id = m.id) as genres
              from movies m where m.id <> ${key}
            )
            select id, title as name from scored
            where directors + actors + shared_genres > 0
            order by 3 * directors + 2 * least(actors, 3)
              + shared_genres::float / nullif(genres + (select count(*) from seed_genres) - shared_genres, 0) desc nulls last,
              abs(coalesce(release_year, 0) - ${movie.releaseYear ?? 0}),
              title
            limit 10`)).rows as { id: string; name: string }[];
          Object.assign(node, {
            writers: crew.WRITER ?? [],
            producers: crew.PRODUCER ?? [],
            composers: crew.COMPOSER ?? [],
            cinematographers: crew.CINEMATOGRAPHER ?? [],
            editors: crew.EDITOR ?? [],
            releaseDate: movie.releaseDate?.toISOString().slice(0, 10) ?? null,
            language: movie.language,
            country: movie.country,
            budget: movie.budget === null ? null : Number(movie.budget),
            boxOffice: movie.boxOffice === null ? null : Number(movie.boxOffice),
            wikipediaUrl: movie.wikipediaUrl,
            related: related.map(({ id, name }) => ({ id: `movie:${id}`, name })),
          });
          if (depth < 3) return node;
          const sections = await db
            .select({ section: sql<string>`${KnowledgeChunk.metadata}->>'section'` })
            .from(KnowledgeChunk)
            .innerJoin(KnowledgeDocument, eq(KnowledgeDocument.id, KnowledgeChunk.documentId))
            .where(eq(KnowledgeDocument.movieId, key))
            .groupBy(sql`${KnowledgeChunk.metadata}->>'section'`)
            .orderBy(sql`min(${KnowledgeChunk.chunkIndex})`);
          node.outline = sections.map(({ section }) => section);
          if (depth < 4) return node;
          const wanted = req.section ? [req.section, req.section.charAt(0).toUpperCase() + req.section.slice(1).toLowerCase()] : ['Lead'];
          node.text = (await MovieChunkRepository.listByMovie(key, 12, wanted)).map(({ content }) => content).join('\n\n');

          return node;

        }

        if (type === 'person') {

          const [person] = await db.select().from(Person).where(eq(Person.id, key));
          if (!person) return null;
          const node: GraphNode = { id: req.id, name: person.name };
          if (depth < 1) return node;
          const films = await db
            .select({ id: Movie.id, title: Movie.title, year: Movie.releaseYear, role: MoviePerson.role })
            .from(MoviePerson)
            .innerJoin(Movie, eq(Movie.id, MoviePerson.movieId))
            .where(eq(MoviePerson.personId, key))
            .orderBy(asc(Movie.releaseYear), asc(Movie.title));
          node.roles = Object.fromEntries([...new Set(films.map(({ role }) => role))]
            .map((role) => [role, films.filter((film) => film.role === role).length]));
          if (depth < 2) return node;
          node.films = films.map(({ id, title, year, role }) => ({ id: `movie:${id}`, name: title, year, role }));

          return node;

        }

        if (type === 'genre') {

          const [genre] = await db.select().from(Genre).where(eq(Genre.id, key));
          if (!genre) return null;
          const node: GraphNode = { id: req.id, name: genre.name };
          if (depth < 1) return node;
          const movies = await db
            .select({ id: Movie.id, title: Movie.title, year: Movie.releaseYear })
            .from(MovieGenre)
            .innerJoin(Movie, eq(Movie.id, MovieGenre.movieId))
            .where(eq(MovieGenre.genreId, key))
            .orderBy(asc(Movie.releaseYear), asc(Movie.title));
          node.movieCount = movies.length;
          if (depth < 2) return node;
          node.movies = movies.slice(0, 20).map(({ id, title, year }) => ({ id: `movie:${id}`, name: title, year }));

          return node;

        }

        return null;

      }

      case 'query': {

        const { operation, movieIds = [] } = req;
        if (operation.op === 'related') {

          // A title lookup (year given, even as null), so short titles like "Up" or "Heat" resolve too.
          const [seed] = await MovieMetadataRepository.lookup({ kind: 'match', text: operation.movie ?? '', year: null });
          const node = seed ? await MovieMetadataRepository.lookup({ kind: 'node', id: `movie:${seed.movieId}`, depth: 2 }) : null;
          const ids = (node?.related ?? []).slice(0, operation.limit).map(({ id }) => id.slice('movie:'.length));
          const rows = ids.length ? await db.select().from(Movie).where(inArray(Movie.id, ids)) : [];

          return {
            rows: ids.flatMap((id) => rows.filter((row) => row.id === id)).map((row) => ({
              movieId: row.id,
              title: row.title,
              year: row.releaseYear,
              runtimeMinutes: row.runtimeMinutes,
              boxOffice: row.boxOffice === null ? null : Number(row.boxOffice),
              wikipediaUrl: row.wikipediaUrl,
            })),
            count: null,
          };

        }

        const { where: filters } = operation;
        const conditions: (SQL | undefined)[] = [];
        for (const [key, column] of [['language', Movie.language], ['country', Movie.country], ['collection', Movie.collection]] as const)
          if (filters[key] !== undefined) conditions.push(ilike(column, `%${filters[key]}%`));
        for (const [key, column] of [['year', Movie.releaseYear], ['runtime', Movie.runtimeMinutes]] as const) {

          const range = filters[key];
          if (range === undefined) continue;
          conditions.push(typeof range === 'number'
            ? eq(column, range)
            : and(...Object.entries(range).map(([bound, value]) => value === undefined
                ? undefined
                : ({ gt, gte, lt, lte } as const)[bound as 'gt' | 'gte' | 'lt' | 'lte'](column, value))));

        }

        const roles = [['director', 'DIRECTOR'], ['actor', 'ACTOR'], ['composer', 'COMPOSER'], ['writer', 'WRITER']] as const;
        const { not: excluded = {} } = filters;
        // Several names under one role must all match ("movies with both X and Y"); excluded ones must not.
        for (const [key, role] of roles) {

          for (const person of filters[key] ?? [])
            conditions.push(inArray(Movie.id, MovieMetadataRepository.credited(role, person)));
          if (excluded[key]?.length)
            conditions.push(notInArray(Movie.id, MovieMetadataRepository.credited(role, excluded[key])));

        }
        const { genre } = filters;
        if (genre !== undefined) conditions.push(inArray(Movie.id, MovieMetadataRepository.inGenre([genre])));
        if (excluded.genre?.length)
          conditions.push(notInArray(Movie.id, MovieMetadataRepository.inGenre(excluded.genre)));
        for (const [key, column] of [['company', Movie.companies], ['subject', Movie.subjects]] as const) {

          const wanted = filters[key];
          if (wanted !== undefined) conditions.push(MovieMetadataRepository.tagged(column, [wanted]));
          if (excluded[key]?.length) conditions.push(sql`not ${MovieMetadataRepository.tagged(column, excluded[key])}`);

        }

        // Named movies to rank or filter ("which of X, Y and Z made the most?").
        if (filters.title) {

          const named = await Promise.all(filters.title.map((title) =>
            MovieMetadataRepository.lookup({ kind: 'match', text: title, year: null })));
          const ids = named.flatMap(([match]) => (match ? [match.movieId] : []));
          conditions.push(ids.length ? inArray(Movie.id, ids) : sql`false`);

        }

        if (operation.exclude.length)
          conditions.push(notInArray(sql`lower(${Movie.title})`, operation.exclude.map((title) => title.toLowerCase())));
        if (movieIds.length) conditions.push(inArray(Movie.id, movieIds));
        if (operation.op === 'count') {

          const [total] = await db.select({ total: count() }).from(Movie).where(and(...conditions));

          return { rows: [], count: total?.total ?? 0 };

        }

        const sort = operation.sort;
        const column = sort
          ? {
              year: Movie.releaseYear,
              runtime: Movie.runtimeMinutes,
              box_office: Movie.boxOffice,
              title: Movie.title,
            }[sort.field]
          : null;
        if (column) conditions.push(isNotNull(column));
        const movies = await db
          .select()
          .from(Movie)
          .where(and(...conditions))
          .orderBy(...(sort && column
            ? [sort.direction === 'asc' ? asc(column) : desc(column)]
            : [asc(Movie.releaseYear), asc(Movie.title)]))
          .limit(operation.limit);

        return {
          rows: movies.map((movie) => ({
            movieId: movie.id,
            title: movie.title,
            year: movie.releaseYear,
            runtimeMinutes: movie.runtimeMinutes,
            boxOffice: movie.boxOffice === null ? null : Number(movie.boxOffice),
            wikipediaUrl: movie.wikipediaUrl,
          })),
          count: null,
        };

      }
    }

  }

  /** Movies crediting any of the people in a role; names match without case or accents ("Andy Garcia" = "Andy García"). */
  private static credited(role: 'DIRECTOR' | 'ACTOR' | 'COMPOSER' | 'WRITER', names: string | readonly string[]) {

    const keys = (Array.isArray(names) ? names : [names]).map((name) =>
      sql`${Person.nameKey} like '%' || lower(regexp_replace(trim(unaccent(${name})), '\\s+', ' ', 'g')) || '%'`);
    const movies = db
      .select({ id: MoviePerson.movieId })
      .from(MoviePerson)
      .innerJoin(Person, eq(Person.id, MoviePerson.personId))
      .where(and(eq(MoviePerson.role, role), or(...keys)));

    return movies;

  }

  /** Movies in any of the genres, read through everyday synonyms and plurals ("sci-fi", "cartoons", "comedies"). */
  private static inGenre(genres: readonly string[]) {

    const synonyms: Record<string, string> = {
      'sci-fi': 'science fiction',
      'sci fi': 'science fiction',
      'scifi': 'science fiction',
      'sf': 'science fiction',
      'animation': 'animated',
      'cartoon': 'animated',
      'biopic': 'biographical',
      'biography': 'biographical',
      'rom-com': 'romantic comedy',
      'rom com': 'romantic comedy',
      'romcom': 'romantic comedy',
      'mafia': 'gangster',
      'mob': 'gangster',
      'super hero': 'superhero',
      'whodunit': 'mystery',
      'scary': 'horror',
      'funny': 'comedy',
    };
    const patterns = genres.map((raw) => {

      const genre = raw.trim().toLocaleLowerCase();
      const singular = genre.endsWith('ies')
        ? `${genre.slice(0, -3)}y`
        : genre.endsWith('s') && !genre.endsWith('ss') ? genre.slice(0, -1) : genre;
      const pattern = ilike(Genre.name, `%${synonyms[genre] ?? synonyms[singular] ?? singular}%`);

      return pattern;

    });
    const movies = db
      .select({ id: MovieGenre.movieId })
      .from(MovieGenre)
      .innerJoin(Genre, eq(Genre.id, MovieGenre.genreId))
      .where(or(...patterns));

    return movies;

  }

  /** Whether a studio or subject list holds any of the values, as a word match without case, accents or plurals. */
  private static tagged(column: typeof Movie.companies | typeof Movie.subjects, values: readonly string[]): SQL {

    // Every word of a value must be in one tag, read in the singular: "dreams" finds "dream world", "Marvel" finds
    // "Marvel Studios" and "Marvel Enterprises".
    const matches = values.map((value) => and(...value.trim().split(/\s+/u).map((raw) => {

      const word = raw.toLocaleLowerCase();
      const singular = word.length > 3 && word.endsWith('ies')
        ? `${word.slice(0, -3)}y`
        : word.length > 3 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word;
      const match = sql`unaccent(tag) ilike '%' || unaccent(${singular}) || '%'`;

      return match;

    })));
    const condition = sql`exists (select 1 from unnest(${column}) as tag where ${or(...matches)})`;

    return condition;

  }

}
