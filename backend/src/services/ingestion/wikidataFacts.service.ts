import { MediaWikiGateway } from './mediawiki.gateway.js';
import type { WikidataFilmFacts } from './types.js';
import { WIKIDATA_API_URL } from './wikipediaResolver.service.js';

type Value = { id?: string; time?: string; precision?: number; amount?: string; unit?: string };
type Claim = { rank?: string; mainsnak?: { datavalue?: { value?: Value } } };
type Entity = { claims?: Record<string, Claim[]>; labels?: { en?: { value?: string } } };
type Entities = { entities?: Record<string, Entity> };

const US_DOLLAR = 'http://www.wikidata.org/entity/Q4917';
const MINUTE = 'http://www.wikidata.org/entity/Q7727';
const DAY_PRECISION = 11;
const LABEL_BATCH = 50;
const MAX_CAST = 10;

/**
 * Reads a film's structured facts from Wikidata: release date, runtime, money in US dollars, genres, studios,
 * main subjects and credits. Wikidata is curated data, so it fills what the infobox lacks or garbles.
 */
export class WikidataFactsService {

  private static readonly properties = {
    genre: 'P136',
    company: 'P272',
    subject: 'P921',
    director: 'P57',
    cast: 'P161',
    published: 'P577',
    duration: 'P2047',
    cost: 'P2130',
    gross: 'P2142',
  } as const;

  static async fetch(item: string | null): Promise<WikidataFilmFacts | null> {

    if (!item) return null;
    // Same request as the resolver's series lookup, so it comes from the gateway cache.
    const film = (await MediaWikiGateway.get({ action: 'wbgetentities', ids: item, props: 'claims' }, WIKIDATA_API_URL)) as Entities;
    const claims = film.entities?.[item]?.claims ?? {};
    const { properties: p } = WikidataFactsService;
    const ids = (property: string) => WikidataFactsService.values(claims[property]).flatMap((value) => value.id ?? []);
    const linked = [p.genre, p.company, p.subject, p.director, p.cast].map(ids);
    const labels = await WikidataFactsService.labels(linked.flat());
    const named = (property: string) => [...new Set(ids(property).flatMap((id) => labels.get(id) ?? []))];
    const dates = WikidataFactsService.values(claims[p.published])
      .filter((value) => (value.precision ?? 0) >= DAY_PRECISION && value.time)
      .map((value) => new Date(value.time!.replace(/^\+/u, '')))
      .filter((date) => !Number.isNaN(date.valueOf()))
      .sort((left, right) => left.valueOf() - right.valueOf());
    const minutes = WikidataFactsService.values(claims[p.duration]).find((value) => value.unit === MINUTE)?.amount;
    const facts: WikidataFilmFacts = {
      releaseDate: dates[0] ?? null,
      runtimeMinutes: minutes ? Math.round(Number(minutes)) : null,
      budget: WikidataFactsService.dollars(claims[p.cost], 'first'),
      boxOffice: WikidataFactsService.dollars(claims[p.gross], 'largest'),
      // "science fiction film" → "Science fiction"; the bare word "film" says nothing.
      genres: named(p.genre)
        .map((label) => label.replace(/\s+film$/iu, '').trim())
        .filter((label) => label && label.toLowerCase() !== 'film')
        .map((label) => `${label.charAt(0).toLocaleUpperCase()}${label.slice(1)}`),
      companies: named(p.company),
      subjects: named(p.subject),
      directors: named(p.director),
      cast: named(p.cast).slice(0, MAX_CAST),
    };

    return facts;

  }

  /** Values of a property, skipping deprecated statements and preferring the preferred-rank ones. */
  private static values(claims: Claim[] = []): Value[] {

    const usable = claims.filter((claim) => claim.rank !== 'deprecated');
    const preferred = usable.filter((claim) => claim.rank === 'preferred');
    const values = (preferred.length ? preferred : usable).flatMap((claim) => claim.mainsnak?.datavalue?.value ?? []);

    return values;

  }

  /** A US-dollar amount: the first stated budget, or the largest gross (the worldwide total, not one market). */
  private static dollars(claims: Claim[] | undefined, pick: 'first' | 'largest'): bigint | null {

    const amounts = WikidataFactsService.values(claims)
      .filter((value) => value.unit === US_DOLLAR && value.amount)
      .map((value) => Math.round(Number(value.amount)))
      .filter((amount) => Number.isSafeInteger(amount) && amount > 0);
    const amount = pick === 'first' ? amounts[0] : amounts.sort((left, right) => right - left)[0];
    const dollars = amount === undefined ? null : BigInt(amount);

    return dollars;

  }

  /** English labels for item ids, fetched 50 at a time. */
  private static async labels(ids: string[]): Promise<Map<string, string>> {

    const unique = [...new Set(ids)];
    const labels = new Map<string, string>();
    for (let start = 0; start < unique.length; start += LABEL_BATCH) {

      const batch = unique.slice(start, start + LABEL_BATCH);
      const params = { action: 'wbgetentities', ids: batch.join('|'), props: 'labels', languages: 'en' };
      const result = (await MediaWikiGateway.get(params, WIKIDATA_API_URL)) as Entities;
      for (const id of batch) {

        const label = result.entities?.[id]?.labels?.en?.value;
        if (label) labels.set(id, label);

      }

    }

    return labels;

  }

}
