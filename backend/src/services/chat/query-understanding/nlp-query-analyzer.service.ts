import type {
  QueryEntity,
  QueryFilters,
  QueryRange,
} from '@/interfaces/query-understanding';

export type QueryExtraction = Readonly<{
  entities: readonly QueryEntity[];
  filters: QueryFilters;
}>;

const GENRES: Readonly<Record<string, string>> = {
  action: 'Action',
  comedy: 'Comedy',
  documentary: 'Documentary',
  drama: 'Drama',
  fantasy: 'Fantasy',
  horror: 'Horror',
  mystery: 'Mystery',
  romance: 'Romance',
  romcom: 'Romance',
  'rom-com': 'Romance',
  'sci-fi': 'Science Fiction',
  'science fiction': 'Science Fiction',
  thriller: 'Thriller',
  western: 'Western',
};

const LANGUAGES = 'English|Hindi|Spanish|French|German|Japanese|Korean|Tamil|Telugu';
const GENRE_PATTERN = Object.keys(GENRES)
  .map((alias) => alias.replace(/[ -]/gu, '[- ]?'))
  .join('|');

const value = (match: RegExpMatchArray | null): string | undefined => match?.[1]?.trim();

export class NlpQueryAnalyzer {
  static analyze(query: string): QueryExtraction {
    const filters: Record<string, string | number | readonly string[] | QueryRange> = {};
    const genres = Object.entries(GENRES)
      .filter(([alias]) =>
        new RegExp(`\\b${alias.replace(/[ -]/gu, '[- ]?')}\\b`, 'iu').test(query),
      )
      .map(([, genre]) => genre);
    if (genres.length) filters.genre = [...new Set(genres)];

    const after = value(query.match(/\bafter\s+((?:19|20)\d{2})\b/iu));
    const before = value(query.match(/\bbefore\s+((?:19|20)\d{2})\b/iu));
    const onward = value(
      query.match(/\bfrom\s+((?:19|20)\d{2})\s+(?:onward|onwards)\b/iu),
    );
    const upTo = value(query.match(/\bup\s+to\s+((?:19|20)\d{2})\b/iu));
    const year = query.match(/\b(?:19|20)\d{2}\b/u)?.[0];
    if (after) filters.year = { gt: Number(after) };
    else if (before) filters.year = { lt: Number(before) };
    else if (onward) filters.year = { gte: Number(onward) };
    else if (upTo) filters.year = { lte: Number(upTo) };
    else if (year) filters.year = Number(year);

    const runtime = query.match(
      /\b(?:under|less\s+than)\s+(\d+)\s*(hours?|hrs?|minutes?|mins?)\b/iu,
    );
    if (runtime?.[1])
      filters.runtime = /hour|hr/iu.test(runtime[2] ?? '')
        ? Number(runtime[1]) * 60
        : Number(runtime[1]);
    // Only explicit cues set a language: "in Hindi", "Hindi movies", "Korean thriller".
    // A bare mention ("The English Patient") is not a language constraint.
    const language = value(
      query.match(new RegExp(`\\b(?:in|language)\\s+(${LANGUAGES})\\b`, 'iu')) ??
        query.match(
          new RegExp(
            `\\b(${LANGUAGES})\\s+(?:language|movies?|films?|cinema|${GENRE_PATTERN})\\b`,
            'iu',
          ),
        ),
    );
    if (language)
      filters.language =
        language.charAt(0).toLocaleUpperCase() + language.slice(1).toLocaleLowerCase();
    const director =
      value(
        query.match(
          /\b(?:by|directed\s+by)\s+([\p{Lu}][\p{L}'’-]*(?:\s+[\p{Lu}][\p{L}'’-]*){0,3})/u,
        ),
      ) ??
      value(
        query.match(
          /\b(?:movies?|films?)\s+did\s+([\p{Lu}][\p{L}'’-]*(?:\s+[\p{Lu}][\p{L}'’-]*){0,3})\s+direct\b/u,
        ),
      );
    if (director) filters.director = director;
    const actor = value(
      query.match(
        /\b(?:starring|with)\s+([\p{Lu}][\p{L}'’-]*(?:\s+[\p{Lu}][\p{L}'’-]*){0,3})/u,
      ),
    );
    if (actor) filters.actor = actor;

    const names = [
      ...query.matchAll(
        /\b[\p{Lu}][\p{L}\p{N}'’:-]*(?:\s+[\p{Lu}][\p{L}\p{N}'’:-]*){0,5}\b/gu,
      ),
    ]
      .map((match) =>
        match[0]
          .replace(
            /^(?:Suggest|Recommend|Best|Top|Compare|Explain|Why|How|Tell|Give|Show|Find)\s+/u,
            '',
          )
          .replace(/['’]s$/u, '')
          .trim(),
      )
      .filter(
        (name) =>
          name &&
          !/^(?:I|It|This|That|The|A|An|Who|What|Which|Is|Are|Was|Were|Do|Does|Did|Tell|Give|Show|Find|Suggest|Recommend|Best|Top|Compare|Explain|Why|How|Movies?|Films?|English|Hindi|Spanish|French|German|Japanese|Korean|Tamil|Telugu)$/u.test(
            name,
          ),
      )
      .filter((name) => !Object.keys(GENRES).includes(name.toLocaleLowerCase()));
    const entities = [
      ...new Set([...(director ? [director] : []), ...(actor ? [actor] : []), ...names]),
    ].map((name): QueryEntity => ({
      name,
      type:
        name === director
          ? 'DIRECTOR'
          : name === actor
            ? 'ACTOR'
            : new RegExp(
                  `\\bcharacter\\s+${name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}\\b`,
                  'iu',
                ).test(query)
              ? 'CHARACTER'
              : 'MOVIE',
    }));

    return Object.freeze({
      entities: Object.freeze(entities),
      filters: Object.freeze(filters),
    });
  }
}
