import type {
  ExtractedWikipediaMovie,
  WikipediaMovie,
  WikipediaPersonRole,
} from './types.js';

const splitValues = (value?: string): string[] =>
  value
    ?.split(/,|;|\n|\band\b|\s+as\s+/i)
    .map((part) => part.trim())
    .filter(Boolean) ?? [];

const unique = <T>(values: T[]): T[] => [...new Set(values)];
const singleLine = (value: string): string => value.replace(/\s+/g, ' ').trim();

const minutes = (value?: string): number | null => {
  const match = value?.match(/(\d{2,3})\s*(?:minutes?|mins?)/i);

  return match?.[1] ? Number(match[1]) : null;
};

/**
 * A US-dollar amount from an infobox value. Uses the first "$" figure, so
 * "₩377.3 billion ($258.1 million)" gives $258.1 million; a range keeps its
 * unit ("$356–400 million" → $356 million); values with no dollar figure
 * (other currencies only) give null.
 */
export const parseMoney = (value?: string): bigint | null => {
  const match = value
    ?.replace(/,/g, '')
    .match(/\$\s*(\d+(?:\.\d+)?)(?:\s*[–—-]\s*\$?\d+(?:\.\d+)?)?\s*(million|billion)?/i);
  if (!match?.[1]) return null;
  const multiplier =
    match[2]?.toLowerCase() === 'billion' ? 1_000_000_000 : match[2] ? 1_000_000 : 1;
  const amount = Math.round(Number(match[1]) * multiplier);

  return Number.isSafeInteger(amount) ? BigInt(amount) : null;
};

const date = (value?: string): Date | null => {
  if (!value) return null;
  const iso = value.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0];
  const written = value.match(
    /\b(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},?\s+\d{4}\b/i,
  )?.[0];
  const parsed = new Date(iso ?? written ?? value);

  return Number.isNaN(parsed.valueOf()) ? null : parsed;
};

/**
 * Genre terms as Wikipedia uses them in a film's defining sentence
 * ("Heat is a 1995 American epic crime film"). Multi-word terms come first so
 * "science fiction" or "psychological thriller" are taken whole.
 */
const GENRE_TERMS = [
  'science fiction',
  'space opera',
  'psychological thriller',
  'psychological horror',
  'psychological drama',
  'crime thriller',
  'action thriller',
  'political thriller',
  'erotic thriller',
  'legal drama',
  'courtroom drama',
  'war drama',
  'period drama',
  'historical drama',
  'romantic comedy',
  'romantic drama',
  'black comedy',
  'dark comedy',
  'comedy drama',
  'coming of age',
  'neo noir',
  'film noir',
  'martial arts',
  'supernatural horror',
  'body horror',
  'folk horror',
  'teen comedy',
  'buddy cop',
  'fairy tale',
  'post apocalyptic',
  'musical drama',
  'musical comedy',
  'epic',
  'action',
  'adventure',
  'animated',
  'anime',
  'biographical',
  'comedy',
  'crime',
  'documentary',
  'drama',
  'fantasy',
  'historical',
  'horror',
  'musical',
  'mystery',
  'romance',
  'romantic',
  'thriller',
  'war',
  'western',
  'superhero',
  'gangster',
  'heist',
  'monster',
  'kaiju',
  'spy',
  'sports',
  'satirical',
  'satire',
  'slasher',
  'supernatural',
  'dystopian',
  'apocalyptic',
  'noir',
  'silent',
  'political',
  'psychological',
  'survival',
  'family',
  'teen',
  'mockumentary',
  'masala',
  'wuxia',
  'samurai',
  'jidaigeki',
  'period',
  'legal',
  'disaster',
  'dance',
].sort((left, right) => right.length - left.length);

/** The descriptor words of the defining sentence: "is a 2010 science fiction action film" → "2010 science fiction action". */
const definingPhrase = (lead: string | null): string =>
  lead?.match(
    /\b(?:is|was) an? ([^.]{0,240}?)\b(?:film|movie|motion picture)s?\b/iu,
  )?.[1] ?? '';

/** The original keyword scan: these genre words anywhere in the lead. */
const LEAD_KEYWORDS = [
  'action',
  'adventure',
  'animation',
  'biographical',
  'comedy',
  'crime',
  'documentary',
  'drama',
  'fantasy',
  'historical',
  'horror',
  'musical',
  'mystery',
  'romance',
  'science fiction',
  'sci-fi',
  'thriller',
  'war',
  'western',
];

const leadKeywordGenres = (lead: string | null): string[] =>
  LEAD_KEYWORDS.filter((genre) =>
    new RegExp(`\\b${genre.replace('-', '[- ]')}\\b`, 'iu').test(lead ?? ''),
  ).map((genre) =>
    genre === 'sci-fi' || genre === 'science fiction'
      ? 'Science fiction'
      : `${genre.charAt(0).toLocaleUpperCase()}${genre.slice(1)}`,
  );

/**
 * Genres from Wikipedia only. An explicit infobox genre wins if present.
 * Otherwise: the genre terms in the lead's defining sentence, in the order
 * written and labelled as Wikipedia writes them ("Epic", "Science fiction",
 * "Comedy-drama"), followed by genre keywords found anywhere in the lead. A
 * movie can belong to several genres; the keyword scan can include passing
 * mentions ("its musical score").
 */
export const parseGenres = (
  infobox: Record<string, string>,
  lead: string | null,
): string[] => {
  const explicit = splitValues(infobox.genre ?? infobox.genres);
  if (explicit.length) return unique(explicit);
  let phrase = definingPhrase(lead).toLocaleLowerCase();
  const found: Array<{ at: number; label: string }> = [];
  // Hyphenated compounds bind tightest ("musical comedy-drama" → Musical + Comedy-drama),
  // so match terms written with a hyphen first, then with spaces.
  for (const joiner of ['-', ' '])
    for (const term of GENRE_TERMS) {
      if (joiner === '-' && !term.includes(' ')) continue;
      const pattern = new RegExp(`\\b${term.replace(/ /gu, joiner)}\\b`, 'u');
      const match = pattern.exec(phrase);
      if (!match) continue;
      found.push({ at: match.index, label: match[0] });
      phrase = `${phrase.slice(0, match.index)}${' '.repeat(match[0].length)}${phrase.slice(match.index + match[0].length)}`;
    }

  const defining = found
    .sort((left, right) => left.at - right.at)
    .map(({ label }) => `${label.charAt(0).toLocaleUpperCase()}${label.slice(1)}`);
  // "Animated" (defining sentence) already covers the keyword "Animation".
  const keywords = leadKeywordGenres(lead).filter(
    (genre) => !(genre === 'Animation' && defining.includes('Animated')),
  );

  return unique([...defining, ...keywords]);
};

const awardsFrom = (movie: ExtractedWikipediaMovie): WikipediaMovie['awards'] => {
  const content = movie.sections
    .filter(({ name }) => /awards?|accolades?/i.test(name))
    .map(({ content: value }) => value)
    .join('\n');
  const names = [...content.matchAll(/\b([A-Z][A-Za-z&' -]{2,60}\sAwards?)\b/g)].map(
    (match) => match[1]!.trim(),
  );

  return unique(names).map((name) => ({
    name,
    category: 'Unspecified',
    won: new RegExp(`(?:won|winner)[^.]{0,80}${name}`, 'i').test(content),
  }));
};

const peopleFields: Array<[WikipediaPersonRole, string[]]> = [
  ['DIRECTOR', ['director', 'directed_by']],
  ['ACTOR', ['starring']],
  ['WRITER', ['writer', 'writers', 'screenplay', 'written_by']],
  ['PRODUCER', ['producer', 'producers', 'produced_by']],
  ['EDITOR', ['editing', 'edited_by']],
  ['COMPOSER', ['music', 'music_by']],
  ['CINEMATOGRAPHER', ['cinematography']],
];

export class WikipediaMovieMapper {
  static map(movie: ExtractedWikipediaMovie): WikipediaMovie {
    const { infobox } = movie;
    const released = date(infobox.released ?? infobox.release_date);
    const lead =
      movie.sections.find((section) => section.name === 'Lead')?.content ?? null;
    const people = peopleFields.flatMap(([role, fields]) =>
      unique(fields.flatMap((field) => splitValues(infobox[field]))).map((name) => ({
        name,
        role,
      })),
    );

    return {
      title: singleLine(infobox.name || movie.input.title),
      originalTitle: infobox.original_title ? singleLine(infobox.original_title) : null,
      overview: lead,
      releaseDate: released,
      releaseYear: released?.getUTCFullYear() ?? movie.input.year,
      runtimeMinutes: minutes(infobox.runtime),
      language: splitValues(infobox.language)[0] ?? null,
      country: splitValues(infobox.country)[0] ?? null,
      certification: infobox.rating ?? infobox.certification ?? null,
      collection: infobox.series ?? infobox.collection ?? null,
      budget: parseMoney(infobox.budget),
      boxOffice: parseMoney(infobox.gross ?? infobox.box_office),
      wikipediaUrl: movie.page.sourceUrl,
      pageId: movie.page.pageId,
      revisionId: movie.page.revisionId,
      imdbId: movie.input.imdbId ?? null,
      genres: parseGenres(infobox, lead),
      people,
      awards: awardsFrom(movie),
      sections: movie.sections,
      infobox,
    };
  }
}
