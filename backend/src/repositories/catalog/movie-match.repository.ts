import { prisma } from '@/config';

/**
 * Finds the catalog movies a question names. Titles and aliases come from the
 * database; matching is plain token comparison, no model:
 *  - exact: the title's words appear contiguously in the question (a leading
 *    "the"/"a"/"an" may be left out; roman numerals match digits);
 *  - typo: only when nothing matched exactly, a title whose words all match
 *    except one word of ≥ 5 letters (1 edit, or 2 for ≥ 8 letters:
 *    "Inecption", "Casalbanca"); never a word of a person's name ("Nolan" is
 *    not a typo of "Mulan");
 *  - short common-word titles ("Up", "It", "Her", "1917") only count when
 *    capitalised mid-sentence or after "movie"/"film";
 *  - remakes: a year in the question picks the matching version, otherwise
 *    every version is kept.
 */

export type CatalogTitle = Readonly<{
  movieId: string;
  title: string;
  year: number | null;
  names: readonly string[];
}>;
export type MovieMatch = Readonly<{
  movieId: string;
  title: string;
  year: number | null;
  typo: boolean;
}>;

const MAX_MATCHES = 3;
const CACHE_MS = 5 * 60_000;
const ARTICLES = new Set(['the', 'a', 'an']);
const CUES = new Set(['movie', 'film']);
const ROMAN: Readonly<Record<string, string>> = {
  ii: '2',
  iii: '3',
  iv: '4',
  v: '5',
  vi: '6',
};

const tokens = (text: string): string[] =>
  text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map((token) => ROMAN[token] ?? token);

/** Optimal string alignment distance (Levenshtein plus adjacent transpositions). */
const editDistance = (a: string, b: string): number => {
  const rows = Array.from({ length: a.length + 1 }, (_, i) =>
    Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
  );
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      rows[i]![j] = Math.min(
        rows[i - 1]![j]! + 1,
        rows[i]![j - 1]! + 1,
        rows[i - 1]![j - 1]! + cost,
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        rows[i]![j] = Math.min(rows[i]![j]!, rows[i - 2]![j - 2]! + 1);
    }

  return rows[a.length]![b.length]!;
};

const sameWords = (
  window: readonly string[],
  title: readonly string[],
  allowTypo: boolean,
  people: ReadonlySet<string>,
): boolean => {
  let typos = 0;
  for (let i = 0; i < title.length; i++) {
    if (window[i] === title[i]) continue;
    const [w, t] = [window[i]!, title[i]!];
    const maxEdits = Math.min(w.length, t.length) >= 8 ? 2 : 1;
    if (
      !allowTypo ||
      people.has(w) ||
      w.length < 5 ||
      t.length < 5 ||
      editDistance(w, t) > maxEdits
    )
      return false;
    typos++;
  }

  return typos <= 1;
};

/** A one-word title that is also an everyday word or number needs a cue to count. */
const risky = (title: readonly string[]): boolean =>
  title.length === 1 && (title[0]!.length <= 4 || /^\d+$/u.test(title[0]!));

const cued = (
  question: string,
  words: readonly string[],
  at: number,
  title: string,
): boolean => {
  const before = words[at - 1] ?? '';
  if (CUES.has(before) || (ARTICLES.has(before) && CUES.has(words[at - 2] ?? '')))
    return true;
  // Numbers ("1917", "2012") read as years unless cued.
  if (/^\d+$/u.test(title)) return false;
  // Capitalised as in the title and not starting the sentence: "Who directed It?"
  const escaped = title.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  for (const match of question.matchAll(new RegExp(`\\b${escaped}\\b`, 'gu'))) {
    const lead = question.slice(0, match.index).trimEnd();
    if (lead && !/[.!?]$/u.test(lead)) return true;
  }

  return false;
};

export const matchMovies = (
  question: string,
  catalog: readonly CatalogTitle[],
  people: ReadonlySet<string> = new Set(),
): MovieMatch[] => {
  const words = tokens(question);
  const years = new Set((question.match(/\b(?:19|20)\d{2}\b/gu) ?? []).map(Number));
  const candidates = catalog.flatMap((movie) =>
    movie.names.flatMap((name) => {
      const full = tokens(name);
      const forms =
        ARTICLES.has(full[0] ?? '') && full.length > 1 ? [full, full.slice(1)] : [full];

      return forms.map((form) => ({ movie, name, form }));
    }),
  );
  // Longer titles first, so "The Godfather Part II" wins over "The Godfather".
  candidates.sort((left, right) => right.form.length - left.form.length);

  const find = (allowTypo: boolean) => {
    const taken = new Set<number>();
    const found: Array<{ movie: CatalogTitle; at: number; typo: boolean }> = [];
    for (const { movie, name, form } of candidates)
      for (let at = 0; at + form.length <= words.length; at++) {
        const span = Array.from({ length: form.length }, (_, k) => at + k);
        if (span.some((index) => taken.has(index))) continue;
        if (!sameWords(words.slice(at, at + form.length), form, allowTypo, people))
          continue;
        if (risky(form) && !cued(question, words, at, name)) continue;
        // Same-title remakes share a span; keep each version.
        found.push({ movie, at, typo: allowTypo });
        if (
          !candidates.some(
            (other) => other.movie !== movie && other.form.join(' ') === form.join(' '),
          )
        )
          span.forEach((index) => taken.add(index));
        break;
      }

    return found;
  };

  let found = find(false);
  if (!found.length) found = find(true);

  // Remakes: a year in the question keeps only the matching version.
  const byTitle = new Map<string, typeof found>();
  for (const item of found) {
    const key = tokens(item.movie.title).join(' ');
    byTitle.set(key, [...(byTitle.get(key) ?? []), item]);
  }
  const kept = [...byTitle.values()].flatMap((group) => {
    const dated = group.filter(
      ({ movie }) => movie.year !== null && years.has(movie.year),
    );

    return group.length > 1 && dated.length ? dated : group;
  });

  return [...new Map(kept.map((item) => [item.movie.movieId, item])).values()]
    .sort((left, right) => left.at - right.at)
    .slice(0, MAX_MATCHES)
    .map(({ movie, typo }) => ({
      movieId: movie.movieId,
      title: movie.title,
      year: movie.year,
      typo,
    }));
};

/** Title words without a leading article: "The Dark Knight" → "dark knight". */
const bareTitle = (title: string): string =>
  tokens(title)
    .filter((token, index) => index > 0 || !ARTICLES.has(token))
    .join(' ');

/** One catalog movie by exact title (leading article optional); the year picks among remakes. */
export const movieByTitle = (
  title: string,
  year: number | null,
  catalog: readonly CatalogTitle[],
): MovieMatch | null => {
  const wanted = bareTitle(title);
  const same = catalog.filter(({ names }) =>
    names.some((name) => bareTitle(name) === wanted),
  );
  const movie =
    same.find((candidate) => year !== null && candidate.year === year) ?? same[0];

  return movie
    ? { movieId: movie.movieId, title: movie.title, year: movie.year, typo: false }
    : null;
};

type Cache = { titles: CatalogTitle[]; people: Set<string>; loadedAt: number };
let cache: Cache | null = null;

export class MovieMatchRepository {
  /** Catalog titles and aliases, and the words of people's names, cached for a few minutes. */
  private static async load(): Promise<Cache> {
    if (cache && Date.now() - cache.loadedAt < CACHE_MS) return cache;
    const [movies, people] = await Promise.all([
      prisma.movie.findMany({
        select: {
          id: true,
          title: true,
          originalTitle: true,
          releaseYear: true,
          aliases: { select: { alias: true } },
        },
      }),
      prisma.person.findMany({ select: { name: true } }),
    ]);
    const titles = movies.map((movie) => ({
      movieId: movie.id,
      title: movie.title,
      year: movie.releaseYear,
      names: [
        ...new Set(
          [
            movie.title,
            movie.originalTitle ?? '',
            ...movie.aliases.map(({ alias }) => alias),
          ].filter(Boolean),
        ),
      ],
    }));
    // Words of people's names (5+ letters) are never treated as title typos.
    const personWords = new Set(
      people.flatMap(({ name }) => tokens(name)).filter((word) => word.length >= 5),
    );
    cache = { titles, people: personWords, loadedAt: Date.now() };

    return cache;
  }

  static async catalog(): Promise<readonly CatalogTitle[]> {
    return (await MovieMatchRepository.load()).titles;
  }

  static async match(question: string): Promise<MovieMatch[]> {
    const { titles, people } = await MovieMatchRepository.load();

    return matchMovies(question, titles, people);
  }

  /** The movie the answer model asked for by title (and year). */
  static async byTitle(title: string, year: number | null): Promise<MovieMatch | null> {
    return movieByTitle(title, year, await MovieMatchRepository.catalog());
  }
}
