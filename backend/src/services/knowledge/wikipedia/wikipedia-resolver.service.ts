import { logger } from '@/config/logger';
import { env } from '@/config';
import { MediaWikiGateway } from '@/services/knowledge/wikipedia/mediawiki.gateway.js';
import type { MovieCsvRow, WikipediaPage } from './types.js';

export class WikipediaResolver {

  static async resolve(movie: MovieCsvRow, onFetching?: () => Promise<void>): Promise<WikipediaPage> {

    const result = await MediaWikiGateway.get({
      action: 'query',
      generator: 'search',
      gsrsearch: `intitle:"${movie.title}" ${movie.year} film`,
      gsrnamespace: 0,
      gsrlimit: 10,
      prop: 'info',
      inprop: 'url',
    });
    const candidates = ((result.query as { pages?: Array<{ title: string }> } | undefined)?.pages ?? []).sort(
      (a, b) => WikipediaResolver.score(b.title, movie) - WikipediaResolver.score(a.title, movie),
    );
    if (!candidates.length) throw new Error(`No Wikipedia article found for ${movie.title} (${movie.year})`);
    for (const candidate of candidates) {

      await onFetching?.();
      const page = await WikipediaResolver.fetchPage(candidate.title);
      if (WikipediaResolver.matches(page, movie)) return page;
      logger.info({ input: movie.title, candidate: candidate.title }, 'Skipped mismatched Wikipedia candidate');

    }
    throw new Error(`Could not resolve an unambiguous Wikipedia article for ${movie.title} (${movie.year})`);

  }

  private static async fetchPage(title: string): Promise<WikipediaPage> {

    const result = await MediaWikiGateway.get({
      action: 'parse',
      page: title,
      redirects: 1,
      prop: 'text|wikitext|sections|revid|displaytitle',
    });
    const parsed = result.parse as
      { pageid: number; revid: number; title: string; text: string; wikitext: string } | undefined;
    if (!parsed?.pageid || !parsed.revid) throw new Error(`Wikipedia page could not be parsed: ${title}`);

    const sourceUrl = new URL(`/?curid=${parsed.pageid}`, env.MEDIAWIKI_API_URL).toString();

    return {
      pageId: parsed.pageid,
      revisionId: parsed.revid,
      title: parsed.title,
      sourceUrl,
      wikitext: parsed.wikitext ?? '',
      html: parsed.text ?? '',
    };

  }

  private static score(candidate: string, movie: MovieCsvRow): number {

    const title = candidate.toLowerCase();
    const wanted = movie.title.toLowerCase();

    return (
      (title === wanted ? 8 : title.startsWith(wanted) ? 5 : 0)
      + (title.includes(String(movie.year)) ? 5 : 0)
      + (/film|movie/.test(title) ? 2 : 0)
    );

  }

  private static matches(page: WikipediaPage, movie: MovieCsvRow): boolean {

    const normalizedTitle = page.title
      .toLowerCase()
      .replace(/\s*\([^)]*\)\s*/g, '')
      .trim();
    const requestedTitle = movie.title.toLowerCase().trim();
    const titleMatches
      = normalizedTitle === requestedTitle
        || normalizedTitle.includes(requestedTitle)
        || requestedTitle.includes(normalizedTitle);
    const filmMarker = /\{\{infobox film\b/i.test(page.wikitext) || /\bfilm\b/i.test(page.title);
    const yearMatches
      = new RegExp(`(?:released|release_date|year)\\s*=?[\\s\\S]{0,300}\\b${movie.year}\\b`, 'i').test(page.wikitext)
        || page.title.includes(String(movie.year));
    const statedImdbId = page.wikitext.match(/(?:imdb_id\s*=|IMDb title\|(?:id=)?)(?:tt)?(\d{7,10})/i)?.[1];
    const imdbMatches = !movie.imdbId || !statedImdbId || movie.imdbId.slice(2) === statedImdbId;

    return titleMatches && filmMarker && yearMatches && imdbMatches;

  }

}
