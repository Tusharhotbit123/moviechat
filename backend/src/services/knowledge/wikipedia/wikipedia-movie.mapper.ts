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

const genresFrom = (infobox: Record<string, string>, lead: string | null): string[] => {
  const explicit = splitValues(infobox.genre ?? infobox.genres);
  if (explicit.length) return unique(explicit);
  const known = [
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

  return unique(
    known
      .filter((genre) =>
        new RegExp(`\\b${genre.replace('-', '[- ]')}\\b`, 'i').test(lead ?? ''),
      )
      .map((genre) =>
        genre === 'sci-fi' || genre === 'science fiction'
          ? 'Science fiction'
          : genre.replace(/\b\w/g, (character) => character.toUpperCase()),
      ),
  );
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
      genres: genresFrom(infobox, lead),
      people,
      awards: awardsFrom(movie),
      sections: movie.sections,
      infobox,
    };
  }
}
