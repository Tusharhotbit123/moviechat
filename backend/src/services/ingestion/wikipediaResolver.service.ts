import { logger } from '@/config/logger';
import { env } from '@/config';
import { MediaWikiGateway } from './mediawiki.gateway.js';
import type { MovieCsvRow, WikipediaPage } from './types.js';

export const WIKIDATA_API_URL = 'https://www.wikidata.org/w/api.php';
const PART_OF_SERIES = 'P179';
const INSTANCE_OF = 'P31';
const LIST_ARTICLE = 'Q13406463';
const ARTICLES = new Set(['the', 'a', 'an', 'of', 'and', 'part', 'film', 'movie']);

export type Extras = Pick<WikipediaPage, 'aliases' | 'series' | 'wikidataId'>;
type Claim = { mainsnak?: { datavalue?: { value?: { id?: string } } } };
type Entity = { claims?: Record<string, Claim[]>; labels?: { en?: { value?: string } } };
type Entities = { entities?: Record<string, Entity> };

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
      if (WikipediaResolver.matches(page, movie)) {

        const extras = await WikipediaResolver.extras(page.pageId, page.title);
        const resolved: WikipediaPage = { ...page, ...extras };

        return resolved;

      }
      logger.info({ input: movie.title, candidate: candidate.title }, 'Skipped mismatched Wikipedia candidate');

    }
    throw new Error(`Could not resolve an unambiguous Wikipedia article for ${movie.title} (${movie.year})`);

  }

  static async byPageId(pageId: number): Promise<WikipediaPage> {

    const page = await WikipediaResolver.fetchPage(pageId);
    const extras = await WikipediaResolver.extras(page.pageId, page.title);
    const refreshed: WikipediaPage = { ...page, ...extras };

    return refreshed;

  }

  private static async fetchPage(titleOrId: string | number): Promise<WikipediaPage> {

    const target = typeof titleOrId === 'number' ? { pageid: titleOrId } : { page: titleOrId };
    const result = await MediaWikiGateway.get({
      action: 'parse',
      ...target,
      redirects: 1,
      prop: 'text|wikitext|sections|revid|displaytitle',
    });
    const parsed = result.parse as
      { pageid: number; revid: number; title: string; text: string; wikitext: string } | undefined;
    if (!parsed?.pageid || !parsed.revid) throw new Error(`Wikipedia page could not be parsed: ${titleOrId}`);

    const sourceUrl = new URL(`/?curid=${parsed.pageid}`, env.MEDIAWIKI_API_URL).toString();

    return {
      pageId: parsed.pageid,
      revisionId: parsed.revid,
      title: parsed.title,
      sourceUrl,
      wikitext: parsed.wikitext ?? '',
      html: parsed.text ?? '',
      aliases: [],
      series: null,
      wikidataId: null,
    };

  }

  static async extras(pageId: number, title: string): Promise<Extras> {

    const result = await MediaWikiGateway.get({ prop: 'redirects|pageprops', rdlimit: 'max', ppprop: 'wikibase_item', pageids: pageId });
    type Page = { redirects?: { title: string }[]; pageprops?: { wikibase_item?: string } };
    const [page] = ((result.query as { pages?: Page[] } | undefined)?.pages ?? []);
    const aliases = WikipediaResolver.aliases(title, (page?.redirects ?? []).map((redirect) => redirect.title));
    const item = page?.pageprops?.wikibase_item;
    const series = item ? await WikipediaResolver.series(item) : null;
    const extras: Extras = { aliases, series, wikidataId: item ?? null };

    return extras;

  }

  private static async series(item: string): Promise<string | null> {

    const film = (await MediaWikiGateway.get({ action: 'wbgetentities', ids: item, props: 'claims' }, WIKIDATA_API_URL)) as Entities;
    const seriesClaims = film.entities?.[item]?.claims?.[PART_OF_SERIES] ?? [];
    const ids = seriesClaims.flatMap((claim) => claim.mainsnak?.datavalue?.value?.id ?? []);
    if (!ids.length) return null;
    const params = { action: 'wbgetentities', ids: ids.join('|'), props: 'claims|labels', languages: 'en' };
    const series = (await MediaWikiGateway.get(params, WIKIDATA_API_URL)) as Entities;
    const real = ids.find((id) => {

      const claims = series.entities?.[id]?.claims?.[INSTANCE_OF] ?? [];
      const types = claims.map((claim) => claim.mainsnak?.datavalue?.value?.id);

      return !types.includes(LIST_ARTICLE);

    });
    const label = real ? series.entities?.[real]?.labels?.en?.value ?? null : null;

    return label;

  }

  private static aliases(title: string, redirects: string[]): string[] {

    const words = (text: string) => text.toLocaleLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    const titleWords = new Set(words(title).filter((word) => !ARTICLES.has(word)));
    const seen = new Set([words(title).join(' ')]);
    const aliases = redirects
      .map((redirect) => redirect.replace(/\s*\([^)]*\)\s*$/u, '').trim())
      .filter((alias) => {

        const key = words(alias).join(' ');
        const related = words(alias).some((word) => titleWords.has(word));
        const fresh = key.length > 0 && !seen.has(key);
        seen.add(key);

        return related && fresh;

      });

    return aliases;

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
