import type { ExtractedWikipediaMovie, WikipediaMovie, WikipediaPersonRole } from './types.js';

/** Turns an extracted Wikipedia page into a structured movie record (credits, money, dates, genres, awards). */
export class WikipediaMovieMapper {

  /** Genre terms as Wikipedia writes them in a film's defining sentence; longer terms first so they're taken whole. */
  private static readonly genreTerms = [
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

  private static readonly leadKeywords = [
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

  private static readonly peopleFields: Array<[WikipediaPersonRole, string[]]> = [
    ['DIRECTOR', ['director', 'directed_by']],
    ['ACTOR', ['starring']],
    ['WRITER', ['writer', 'writers', 'screenplay', 'written_by']],
    ['PRODUCER', ['producer', 'producers', 'produced_by']],
    ['EDITOR', ['editing', 'edited_by']],
    ['COMPOSER', ['music', 'music_by']],
    ['CINEMATOGRAPHER', ['cinematography']],
  ];

  static map(movie: ExtractedWikipediaMovie): WikipediaMovie {

    const { infobox } = movie;
    const released = WikipediaMovieMapper.date(infobox.released ?? infobox.release_date);
    const lead = movie.sections.find((section) => section.name === 'Lead')?.content ?? null;
    const people = WikipediaMovieMapper.peopleFields.flatMap(([role, fields]) =>
      [...new Set(fields.flatMap((field) => WikipediaMovieMapper.split(infobox[field])))]
        .map((name) => ({ name, role })));

    return {
      title: WikipediaMovieMapper.singleLine(infobox.name || movie.input.title),
      originalTitle: infobox.original_title ? WikipediaMovieMapper.singleLine(infobox.original_title) : null,
      overview: lead,
      releaseDate: released,
      releaseYear: released?.getUTCFullYear() ?? movie.input.year,
      runtimeMinutes: WikipediaMovieMapper.minutes(infobox.runtime),
      language: WikipediaMovieMapper.split(infobox.language)[0] ?? null,
      country: WikipediaMovieMapper.split(infobox.country)[0] ?? null,
      certification: infobox.rating ?? infobox.certification ?? null,
      collection: movie.page.series ?? infobox.series ?? infobox.collection ?? null,
      aliases: movie.page.aliases,
      budget: WikipediaMovieMapper.money(infobox.budget),
      boxOffice: WikipediaMovieMapper.money(infobox.gross ?? infobox.box_office),
      wikipediaUrl: movie.page.sourceUrl,
      pageId: movie.page.pageId,
      revisionId: movie.page.revisionId,
      imdbId: movie.input.imdbId ?? null,
      genres: WikipediaMovieMapper.genres(infobox, lead),
      people,
      awards: WikipediaMovieMapper.awards(movie),
      sections: movie.sections,
      infobox,
    };

  }

  private static split(value?: string): string[] {

    return value
      ?.split(/,|;|\n|\band\b|\s+as\s+/i)
      .map((part) => part.trim())
      .filter(Boolean) ?? [];

  }

  private static singleLine(value: string): string {

    return value.replace(/\s+/g, ' ').trim();

  }

  private static minutes(value?: string): number | null {

    const match = value?.match(/(\d{2,3})\s*(?:minutes?|mins?)/i);

    return match?.[1] ? Number(match[1]) : null;

  }

  /** First US-dollar figure: "₩377.3 billion ($258.1 million)" → $258.1 million; a range keeps its unit; no "$" → null. */
  private static money(value?: string): bigint | null {

    const match = value
      ?.replace(/,/g, '')
      .match(/\$\s*(\d+(?:\.\d+)?)(?:\s*[–—-]\s*\$?\d+(?:\.\d+)?)?\s*(million|billion)?/i);
    if (!match?.[1]) return null;
    const multiplier = match[2]?.toLowerCase() === 'billion' ? 1_000_000_000 : match[2] ? 1_000_000 : 1;
    const amount = Math.round(Number(match[1]) * multiplier);

    return Number.isSafeInteger(amount) ? BigInt(amount) : null;

  }

  private static date(value?: string): Date | null {

    if (!value) return null;
    const iso = value.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0];
    const written = value.match(
      /\b(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},?\s+\d{4}\b/i,
    )?.[0];
    const parsed = new Date(iso ?? written ?? value);

    return Number.isNaN(parsed.valueOf()) ? null : parsed;

  }

  /**
   * Genres from Wikipedia only: an explicit infobox genre wins; otherwise the genre terms of the lead's defining sentence
   * ("is a 2010 science fiction action film"), in order, then genre keywords found anywhere in the lead.
   */
  private static genres(infobox: Record<string, string>, lead: string | null): string[] {

    const explicit = WikipediaMovieMapper.split(infobox.genre ?? infobox.genres);
    if (explicit.length) return [...new Set(explicit)];
    let phrase = (lead?.match(/\b(?:is|was) an? ([^.]{0,240}?)\b(?:film|movie|motion picture)s?\b/iu)?.[1] ?? '').toLocaleLowerCase();
    const found: Array<{ at: number; label: string }> = [];
    for (const joiner of ['-', ' '])
      for (const term of WikipediaMovieMapper.genreTerms) {

        if (joiner === '-' && !term.includes(' ')) continue;
        const match = new RegExp(`\\b${term.replace(/ /gu, joiner)}\\b`, 'u').exec(phrase);
        if (!match) continue;
        found.push({ at: match.index, label: match[0] });
        phrase = `${phrase.slice(0, match.index)}${' '.repeat(match[0].length)}${phrase.slice(match.index + match[0].length)}`;

      }

    const defining = found
      .sort((left, right) => left.at - right.at)
      .map(({ label }) => `${label.charAt(0).toLocaleUpperCase()}${label.slice(1)}`);
    const keywords = WikipediaMovieMapper.leadKeywords
      .filter((genre) => new RegExp(`\\b${genre.replace('-', '[- ]')}\\b`, 'iu').test(lead ?? ''))
      .map((genre) =>
        genre === 'sci-fi' || genre === 'science fiction' ? 'Science fiction' : `${genre.charAt(0).toLocaleUpperCase()}${genre.slice(1)}`)
      .filter((genre) => !(genre === 'Animation' && defining.includes('Animated')));

    return [...new Set([...defining, ...keywords])];

  }

  private static awards(movie: ExtractedWikipediaMovie): WikipediaMovie['awards'] {

    const content = movie.sections
      .filter(({ name }) => /awards?|accolades?/i.test(name))
      .map(({ content: value }) => value)
      .join('\n');
    const names = [...content.matchAll(/\b([A-Z][A-Za-z&' -]{2,60}\sAwards?)\b/g)].map((match) => match[1]!.trim());

    return [...new Set(names)].map((name) => ({
      name,
      category: 'Unspecified',
      won: new RegExp(`(?:won|winner)[^.]{0,80}${name}`, 'i').test(content),
    }));

  }

}
