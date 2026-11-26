import type {
  QueryEntity,
  QueryEntityType,
  QueryFilters,
  QuerySpan,
} from '@/interfaces/query-understanding';
import { logger } from '@/logger';
import { type GazetteerRows, loadGazetteerRows } from '@/repositories/catalog';
import { NlpQueryAnalyzer, type QueryExtraction } from './nlp-query-analyzer.service.js';

/**
 * Links movie titles and people in a query to the catalog, case-insensitively.
 *
 * The catalog is small enough to hold in memory, so matching is an exact
 * lookup of normalized word n-grams. Pattern filters (year, language, genre)
 * are re-extracted with linked titles masked out, so "2001: A Space Odyssey"
 * no longer becomes `year = 2001`.
 */

export type LinkedExtraction = QueryExtraction &
  Readonly<{
    /** Spans of linked movie titles; references and filters inside them are ignored. */
    titleSpans: readonly QuerySpan[];
  }>;

type Candidate = Readonly<{
  type: QueryEntityType;
  name: string;
  movieId?: string;
  contentTokens: number;
  numeric: boolean;
}>;

export type Gazetteer = Readonly<{
  entries: ReadonlyMap<string, readonly Candidate[]>;
  people: ReadonlyMap<string, QueryEntityType>;
  maxTokens: number;
}>;

type Token = Readonly<{ key: string; raw: string; start: number; end: number }>;

const ARTICLES = new Set(['the', 'a', 'an']);
const MOVIE_CUES = new Set(['movie', 'movies', 'film', 'films']);
/** Single-word titles that are too common to link without a cue ("the movie Up"). */
const RISKY_SINGLE_WORDS = new Set([
  'it',
  'her',
  'him',
  'his',
  'she',
  'he',
  'they',
  'them',
  'us',
  'we',
  'me',
  'you',
  'up',
  'go',
  'no',
  'yes',
  'big',
  'hit',
  'man',
  'run',
  'one',
  'two',
  'all',
  'what',
  'who',
  'why',
  'how',
  'when',
  'where',
  'this',
  'that',
  'there',
  'here',
  'now',
  'love',
  'home',
  'life',
  'time',
  'war',
  'best',
  'top',
  'old',
  'new',
  'good',
  'bad',
  'cast',
  'plot',
  'ending',
  'awards',
  'music',
  'story',
  'family',
  'house',
  'night',
  'day',
  'movie',
  'film',
]);
const STOP_WORDS = new Set([
  'a',
  'about',
  'after',
  'all',
  'also',
  'am',
  'an',
  'and',
  'any',
  'are',
  'as',
  'at',
  'be',
  'been',
  'before',
  'but',
  'by',
  'can',
  'could',
  'did',
  'do',
  'does',
  'for',
  'from',
  'get',
  'give',
  'had',
  'has',
  'have',
  'he',
  'her',
  'him',
  'his',
  'how',
  'i',
  'if',
  'in',
  'into',
  'is',
  'it',
  'its',
  'just',
  'know',
  'like',
  'many',
  'me',
  'more',
  'most',
  'much',
  'my',
  'of',
  'on',
  'one',
  'or',
  'please',
  'she',
  'so',
  'some',
  'tell',
  'than',
  'that',
  'the',
  'their',
  'them',
  'then',
  'there',
  'these',
  'they',
  'this',
  'those',
  'to',
  'was',
  'we',
  'were',
  'what',
  'when',
  'where',
  'which',
  'who',
  'whom',
  'why',
  'will',
  'with',
  'would',
  'you',
  'your',
  'movie',
  'movies',
  'film',
  'films',
  'show',
  'explain',
  'describe',
]);
const PERSON_ROLE_PRIORITY = ['DIRECTOR', 'ACTOR'] as const;
const CACHE_TTL_MS = 5 * 60 * 1000;

const normalizeWord = (value: string): string =>
  value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase()
    .replace(/['’]/gu, '');

const tokenize = (text: string): Token[] =>
  [...text.matchAll(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu)]
    .map((match) => ({
      key: normalizeWord(match[0]),
      raw: match[0],
      start: match.index,
      end: match.index + match[0].length,
    }))
    // "&" and "and" are interchangeable in titles, so drop both from keys.
    .filter(({ key }) => key !== 'and');

const keyOf = (text: string): string =>
  tokenize(text)
    .map(({ key }) => key)
    .join(' ');

/** Words that carry meaning in a query (not stop words or generic movie words). */
export const contentTokens = (text: string): string[] =>
  tokenize(text)
    .map(({ key }) => key)
    .filter((key) => key.length > 1 && !STOP_WORDS.has(key));

export const buildGazetteer = (rows: GazetteerRows): Gazetteer => {
  const entries = new Map<string, Candidate[]>();
  const people = new Map<string, QueryEntityType>();
  let maxTokens = 1;
  const add = (name: string, candidate: Omit<Candidate, 'contentTokens' | 'numeric'>) => {
    const tokens = tokenize(name).map(({ key }) => key);
    if (!tokens.length) return;
    const key = tokens.join(' ');
    const content = tokens.filter((token) => !ARTICLES.has(token));
    const list = entries.get(key) ?? [];
    if (list.some((item) => item.type === candidate.type && item.name === candidate.name))
      return;
    list.push({
      ...candidate,
      contentTokens: content.length,
      numeric: content.length === 1 && /^\d+$/u.test(content[0]!),
    });
    entries.set(key, list);
    maxTokens = Math.max(maxTokens, tokens.length);
  };

  for (const movie of rows.movies)
    for (const name of new Set([
      movie.title,
      movie.originalTitle ?? '',
      ...movie.aliases,
    ]))
      if (name.trim()) add(name, { type: 'MOVIE', name: movie.title, movieId: movie.id });

  for (const person of rows.people) {
    const name = person.name.replace(/^[\s*•]+/u, '').trim();
    // Single names ("Cher") collide with ordinary words too often to link.
    if (tokenize(name).length < 2) continue;
    const type: QueryEntityType =
      PERSON_ROLE_PRIORITY.find(
        (role) => person.roles.length === 1 && person.roles[0] === role,
      ) ?? 'PERSON';
    add(name, { type, name });
    people.set(keyOf(name), type);
  }

  return { entries, people, maxTokens };
};

const isSentenceStart = (query: string, token: Token, index: number): boolean =>
  index === 0 || /[.!?]\s*$/u.test(query.slice(0, token.start));

type Match = Readonly<{
  candidate: Candidate;
  start: number;
  end: number;
  confidence: 'strong' | 'weak';
}>;

const judgeMovie = (
  query: string,
  tokens: readonly Token[],
  first: number,
  last: number,
  candidate: Candidate,
): 'strong' | 'weak' | null => {
  if (candidate.contentTokens >= 2) return 'strong';
  const titleToken = tokens[last]!;
  const previous = tokens[first - 1];
  const beforePrevious = tokens[first - 2];
  const cued =
    (previous && MOVIE_CUES.has(previous.key)) ||
    (previous &&
      ARTICLES.has(previous.key) &&
      beforePrevious &&
      MOVIE_CUES.has(beforePrevious.key));
  const wholeQuery = tokens.length === last - first + 1;
  if (cued || wholeQuery) return 'strong';
  if (candidate.numeric || RISKY_SINGLE_WORDS.has(titleToken.key)) {
    // "Who directed It?" — a capitalized risky word mid-sentence is a title.
    const capitalized = /^\p{Lu}/u.test(titleToken.raw);

    return capitalized &&
      !candidate.numeric &&
      !isSentenceStart(query, tokens[first]!, first)
      ? 'strong'
      : null;
  }

  return /^\p{Lu}/u.test(titleToken.raw) && !isSentenceStart(query, tokens[first]!, first)
    ? 'strong'
    : 'weak';
};

/** A weak single-word title is ignored when the query has more than this many other content words. */
const WEAK_MATCH_MAX_OTHER_TOKENS = 2;

export const linkMentions = (query: string, gazetteer: Gazetteer): Match[] => {
  const tokens = tokenize(query);
  // In a long description, a lowercase "aliens" or "contact" is vocabulary, not a title.
  const allowWeak = contentTokens(query).length - 1 <= WEAK_MATCH_MAX_OTHER_TOKENS;
  const matches: Match[] = [];
  for (let index = 0; index < tokens.length;) {
    let matched: Match | null = null;
    for (
      let size = Math.min(gazetteer.maxTokens, tokens.length - index);
      size >= 1 && !matched;
      size--
    ) {
      const last = index + size - 1;
      const key = tokens
        .slice(index, last + 1)
        .map(({ key: value }) => value)
        .join(' ');
      const candidates = gazetteer.entries.get(key);
      if (!candidates?.length) continue;
      // Prefer a movie when a title and a person share a name.
      const movie = candidates.find(({ type }) => type === 'MOVIE');
      const candidate = movie ?? candidates[0]!;
      const confidence =
        candidate.type === 'MOVIE'
          ? judgeMovie(query, tokens, index, last, candidate)
          : 'strong';
      if (!confidence || (confidence === 'weak' && !allowWeak)) continue;
      // A leading article belongs to the title span only if the title has one.
      matched = {
        candidate,
        start: tokens[index]!.start,
        end: tokens[last]!.end,
        confidence,
      };
      // Several movies can share a title (remakes); keep each as an entity.
      for (const other of candidates)
        if (other !== candidate && other.type === 'MOVIE' && candidate.type === 'MOVIE')
          matches.push({ ...matched, candidate: other });
      index = last + 1;
    }
    if (matched) matches.push(matched);
    else index++;
  }

  return matches;
};

const mask = (query: string, spans: readonly QuerySpan[]): string =>
  spans.reduce(
    (value, { start, end }) =>
      `${value.slice(0, start)}${' '.repeat(end - start)}${value.slice(end)}`,
    query,
  );

/** Combines catalog mentions with pattern extraction into one extraction. */
export const linkExtraction = (query: string, gazetteer: Gazetteer): LinkedExtraction => {
  const matches = linkMentions(query, gazetteer);
  const titleSpans = matches
    .filter(({ candidate }) => candidate.type === 'MOVIE')
    .map(({ start, end }) => ({ start, end }));
  const pattern = NlpQueryAnalyzer.analyze(mask(query, titleSpans));
  const filters: { -readonly [K in keyof QueryFilters]: QueryFilters[K] } = {
    ...pattern.filters,
  };
  // Pattern-matched people only become hard filters when the catalog knows them.
  for (const key of ['director', 'actor'] as const) {
    const value = filters[key];
    if (typeof value === 'string' && !gazetteer.people.has(keyOf(value)))
      delete filters[key];
  }
  const linkedPeople = matches.filter(({ candidate }) => candidate.type !== 'MOVIE');
  if (!filters.director) {
    const director = linkedPeople.find(
      ({ candidate, start, end }) =>
        candidate.type !== 'ACTOR' &&
        (/\b(?:directed\s+by|films?\s+by|movies?\s+by)\s*$/iu.test(
          query.slice(0, start),
        ) ||
          /^\s*(?:['’]s\s+)?(?:films?|movies?|directed|direct)\b/iu.test(
            query.slice(end),
          )),
    );
    if (director) filters.director = director.candidate.name;
  }

  if (!filters.actor) {
    const actor = linkedPeople.find(
      ({ candidate, start }) =>
        candidate.type !== 'DIRECTOR' &&
        /\b(?:starring|featuring|with)\s*$/iu.test(query.slice(0, start)),
    );
    if (actor) filters.actor = actor.candidate.name;
  }

  const entities = new Map<string, QueryEntity>();
  for (const { candidate, confidence } of matches)
    entities.set(
      `${candidate.type}:${candidate.movieId ?? candidate.name.toLocaleLowerCase()}`,
      {
        type: candidate.type,
        name: candidate.name,
        ...(candidate.movieId ? { movieId: candidate.movieId } : {}),
        source: 'catalog',
        confidence,
      },
    );
  // Keep pattern guesses only for types the catalog cannot confirm.
  for (const entity of pattern.entities)
    if (entity.type === 'CHARACTER')
      entities.set(`${entity.type}:${entity.name.toLocaleLowerCase()}`, {
        ...entity,
        source: 'pattern',
      });

  return Object.freeze({
    entities: Object.freeze([...entities.values()]),
    filters: Object.freeze(filters),
    titleSpans: Object.freeze(titleSpans),
  });
};

let cache: { gazetteer: Gazetteer; loadedAt: number } | null = null;
let loading: Promise<Gazetteer> | null = null;

export class EntityLinker {
  static async gazetteer(): Promise<Gazetteer> {
    if (cache && Date.now() - cache.loadedAt < CACHE_TTL_MS) return cache.gazetteer;
    loading ??= loadGazetteerRows()
      .then((rows) => {
        const gazetteer = buildGazetteer(rows);
        cache = { gazetteer, loadedAt: Date.now() };

        return gazetteer;
      })
      .finally(() => {
        loading = null;
      });

    return loading;
  }

  /**
   * Analyzes a query with catalog linking. Falls back to pattern extraction
   * alone if the catalog cannot be loaded.
   */
  static async analyze(query: string): Promise<LinkedExtraction> {
    try {
      return linkExtraction(query, await EntityLinker.gazetteer());
    } catch (error) {
      logger.warn({ err: error }, 'Entity linking unavailable; using pattern extraction');

      return { ...NlpQueryAnalyzer.analyze(query), titleSpans: [] };
    }
  }

  static reset(): void {
    cache = null;
    loading = null;
  }
}
