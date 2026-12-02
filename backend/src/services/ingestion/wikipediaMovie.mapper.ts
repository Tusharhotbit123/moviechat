import type { ExtractedWikipediaMovie, WikipediaMovie, WikipediaPersonRole } from './types.js';

/** Turns an extracted Wikipedia page into a structured movie record (credits, money, dates, genres, awards). */
export class WikipediaMovieMapper {

  /** Bump when mapping changes: stored movies with an older version are re-ingested instead of skipped. */
  static readonly version = 3;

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

  /** The broad genre a narrower one belongs to, where the name doesn't already contain it: a heist film is a crime film. */
  private static readonly implied: Record<string, string> = {
    'gangster': 'Crime',
    'heist': 'Crime',
    'noir': 'Crime',
    'neo noir': 'Crime',
    'film noir': 'Crime',
    'buddy cop': 'Crime',
    'dystopian': 'Science fiction',
    'post apocalyptic': 'Science fiction',
    'apocalyptic': 'Science fiction',
    'space opera': 'Science fiction',
    'kaiju': 'Science fiction',
    'romantic': 'Romance',
    'romantic comedy': 'Romance',
    'romantic drama': 'Romance',
    'satire': 'Comedy',
    'satirical': 'Comedy',
    'mockumentary': 'Comedy',
    'anime': 'Animated',
    'slasher': 'Horror',
  };

  /**
   * Broad genres Wikidata states reliably and a defining sentence often leaves out ("an epic historical drama" about a
   * war). Its other genres are too loose to add (Whiplash a musical, Memento horror), so they only stand in when the
   * sentence names none.
   */
  private static readonly wikidataBroad: Record<string, string> = {
    'war': 'War',
    'war drama': 'War',
    'anti-war': 'War',
    'drama': 'Drama',
    'family': 'Family',
    'children\'s': 'Family',
    'biographical': 'Biographical',
    'historical': 'Historical',
    'western': 'Western',
    'documentary': 'Documentary',
  };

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

    const { infobox, wikidata } = movie;
    // The infobox is what the article shows; Wikidata fills a field only when the infobox has nothing usable.
    const written = WikipediaMovieMapper.date(infobox.released ?? infobox.release_date);
    const released = written ?? wikidata?.releaseDate ?? null;
    const lead = movie.sections.find((section) => section.name === 'Lead')?.content ?? null;
    const fallback: Partial<Record<WikipediaPersonRole, string[]>>
      = { DIRECTOR: wikidata?.directors ?? [], ACTOR: wikidata?.cast ?? [] };
    const people = WikipediaMovieMapper.peopleFields.flatMap(([role, fields]) => {

      const named = [...new Set(fields.flatMap((field) => WikipediaMovieMapper.split(infobox[field])))];
      const credits = (named.length ? named : fallback[role] ?? []).map((name) => ({ name, role }));

      return credits;

    });
    const studio = infobox.production_companies ?? infobox.production_company ?? infobox.studio;
    // "Warner Bros. Pictures, Inc." splits on the comma; a bare company suffix is not a company.
    const studios = WikipediaMovieMapper.split(studio).filter((name) => !/^(?:inc|ltd|llc|co|corp)\.?$/iu.test(name));

    return {
      title: WikipediaMovieMapper.title(infobox.name, movie.page.title || movie.input.title),
      originalTitle: infobox.original_title ? WikipediaMovieMapper.singleLine(infobox.original_title) : null,
      overview: lead,
      releaseDate: released,
      releaseYear: released?.getUTCFullYear() ?? movie.input.year,
      runtimeMinutes: WikipediaMovieMapper.minutes(infobox.runtime) ?? wikidata?.runtimeMinutes ?? null,
      language: WikipediaMovieMapper.split(infobox.language)[0] ?? null,
      country: WikipediaMovieMapper.split(infobox.country)[0] ?? null,
      certification: infobox.rating ?? infobox.certification ?? null,
      collection: movie.page.series ?? infobox.series ?? infobox.collection ?? null,
      aliases: movie.page.aliases,
      budget: WikipediaMovieMapper.money(infobox.budget) ?? wikidata?.budget ?? null,
      boxOffice: WikipediaMovieMapper.money(infobox.gross ?? infobox.box_office) ?? wikidata?.boxOffice ?? null,
      companies: [...new Set([...studios, ...wikidata?.companies ?? []])],
      subjects: wikidata?.subjects ?? [],
      wikidataId: movie.page.wikidataId,
      wikipediaUrl: movie.page.sourceUrl,
      pageId: movie.page.pageId,
      revisionId: movie.page.revisionId,
      imdbId: movie.input.imdbId ?? null,
      genres: WikipediaMovieMapper.genres(infobox, lead, wikidata?.genres ?? []),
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

  /**
   * The infobox name, or the page title without its "(1972 film)" part. A name given in two scripts ("Солярис" over
   * "Solaris") keeps the line that matches the page title, else its first line.
   */
  private static title(name: string | undefined, pageTitle: string): string {

    const plain = pageTitle.replace(/\s*\([^)]*\)\s*$/u, '').trim();
    const lines = (name ?? '').split('\n').map((line) => WikipediaMovieMapper.singleLine(line)).filter(Boolean);
    const matching = lines.find((line) => line.toLocaleLowerCase() === plain.toLocaleLowerCase());
    const title = matching ?? lines[0] ?? plain;

    return title;

  }

  private static singleLine(value: string): string {

    return value.replace(/\s+/g, ' ').trim();

  }

  private static minutes(value?: string): number | null {

    const match = value?.match(/(\d{2,3})\s*(?:minutes?|mins?)/i);

    return match?.[1] ? Number(match[1]) : null;

  }

  /**
   * First US-dollar figure, the low end of a range: "₩377.3 billion ($258.1 million)" → $258.1 million;
   * "$131.1–183.3 million" → $131.1 million. A unit after the range applies to the low end only when that end is
   * written short ("$40–42 million"), never to a full number ("$878,000–$1 million" stays $878,000). No "$" → null.
   */
  private static money(value?: string): bigint | null {

    const match = value
      ?.replace(/,/g, '')
      .match(/\$\s*(\d+(?:\.\d+)?)\s*(million|billion)?(?:\s*[–—-]\s*\$?\d+(?:\.\d+)?\s*(million|billion)?)?/i);
    if (!match?.[1]) return null;
    const low = Number(match[1]);
    const unit = (match[2] ?? (low < 1000 ? match[3] : undefined))?.toLowerCase();
    const multiplier = unit === 'billion' ? 1_000_000_000 : unit === 'million' ? 1_000_000 : 1;
    const amount = Math.round(low * multiplier);
    const dollars = Number.isSafeInteger(amount) && amount > 0 ? BigInt(amount) : null;

    return dollars;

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
   * Genres, as Wikipedia's film style guide asks the first sentence to state them ("is a 2010 science fiction action
   * film"): an explicit infobox genre wins, then the genre terms of that sentence in order, then Wikidata's genres.
   * Genre words elsewhere in the lead are ignored: they describe other films ("the sequel to the 1979 horror film").
   */
  private static genres(infobox: Record<string, string>, lead: string | null, wikidata: string[]): string[] {

    const explicit = WikipediaMovieMapper.split(infobox.genre ?? infobox.genres);
    if (explicit.length) return [...new Set(explicit)];
    let phrase = (lead?.match(/\b(?:is|was) an? ([^.]{0,240}?)\b(?:film|movie|motion picture)s?\b/iu)?.[1] ?? '').toLocaleLowerCase();
    const found: Array<{ at: number; label: string }> = [];
    for (const joiner of ['-', ' '])
      for (const term of WikipediaMovieMapper.genreTerms) {

        if (joiner === '-' && !term.includes(' ')) continue;
        const match = new RegExp(`\\b${term.replace(/ /gu, joiner)}\\b`, 'u').exec(phrase);
        if (!match) continue;
        found.push({ at: match.index, label: term });
        phrase = `${phrase.slice(0, match.index)}${' '.repeat(match[0].length)}${phrase.slice(match.index + match[0].length)}`;

      }

    const terms = found.sort((left, right) => left.at - right.at).map(({ label }) => label);
    const defining = [
      ...terms.map((term) => `${term.charAt(0).toLocaleUpperCase()}${term.slice(1)}`),
      ...terms.flatMap((term) => WikipediaMovieMapper.implied[term] ?? []),
    ];
    // Wikidata's "war" in science fiction is a fictional war (Aliens, Battleship), not a war film.
    const fictional = defining.includes('Science fiction');
    const broad = wikidata
      .flatMap((genre) => WikipediaMovieMapper.wikidataBroad[genre.toLocaleLowerCase()] ?? [])
      .filter((genre) => !(fictional && genre === 'War'));
    const genres = [...new Set(defining.length ? [...defining, ...broad] : wikidata)];

    return genres;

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
