import { TmdbGateway } from '@/gateways/movies';
import type { RetrievalProvider, RetrievedChunk } from '@/interfaces/rag';
import { MovieRepository } from '@/repositories/movies';
import { EtlService, TmdbDocumentSource } from '@/services/embeddings';
import { queryTitle } from './provider-utils.js';

type TmdbItem = Record<string, unknown>;

export const TmdbProvider: RetrievalProvider = {
  id: 'tmdb',
  layer: 2,
  supports: ({ type }) => type !== 'assets',
  search: async ({ query, priorResults }) => {
    const title = queryTitle(query, priorResults);
    if (!title) return emptyTmdbResult();
    const response = (await TmdbGateway.search(title, 1)) as { results?: TmdbItem[] };
    const selected = (response.results ?? []).find(
      (item) => item.media_type !== 'person' && Number.isInteger(Number(item.id)),
    );
    if (!selected) return emptyTmdbResult();
    const mediaType =
      selected.media_type === 'tv' || 'first_air_date' in selected ? 'tv' : 'movie';
    const details = (await TmdbGateway.details(
      Number(selected.id),
      mediaType,
    )) as TmdbItem;
    if (/\b(?:streaming|watch providers?|where (?:can|to) watch)\b/i.test(query))
      details.watchProviders = await TmdbGateway.watchProviders(
        Number(selected.id),
        mediaType,
      );
    await MovieRepository.cache([details], mediaType);
    await EtlService.ingest('tmdb', details);
    const [document] = await TmdbDocumentSource.extract(details);
    const chunk: RetrievedChunk | undefined = document
      ? {
          id: `tmdb-live-${String(details.id)}`,
          documentId: `tmdb-${String(details.id)}`,
          title: document.title,
          content: `${document.content}\n${structuredFacts(details)}`,
          sourceUri: document.sourceUri,
          score: 0.96,
          metadata: { ...document.metadata, live: true },
        }
      : undefined;

    return {
      provider: 'tmdb',
      layer: 2,
      confidence: chunk ? 0.96 : 0.5,
      freshness: 0.9,
      relevance: 0.96,
      structuredData: details,
      textChunks: chunk ? [chunk] : [],
      citations: chunk ? [{ title: chunk.title, uri: chunk.sourceUri }] : [],
    };
  },
};

const emptyTmdbResult = () => ({
  provider: 'tmdb',
  layer: 2 as const,
  confidence: 0,
  freshness: 0,
  relevance: 0,
  structuredData: null,
  textChunks: [],
  citations: [],
});

const structuredFacts = (details: TmdbItem): string => {
  const names = (value: unknown) =>
    Array.isArray(value)
      ? value
          .map((item) =>
            item && typeof item === 'object' && 'name' in item ? String(item.name) : '',
          )
          .filter(Boolean)
          .join(', ')
      : '';
  const collection = details.belongs_to_collection as TmdbItem | null;
  const facts = [
    ['Budget', details.budget],
    ['Revenue', details.revenue],
    ['Status', details.status],
    ['Original language', details.original_language],
    ['Spoken languages', names(details.spoken_languages)],
    ['Production companies', names(details.production_companies)],
    ['Production countries', names(details.production_countries)],
    ['Collection', collection?.name],
    ['Official website', details.homepage],
    [
      'Watch providers by country',
      details.watchProviders
        ? JSON.stringify(details.watchProviders).slice(0, 4_000)
        : '',
    ],
  ];

  return facts
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([label, value]) => `${String(label)}: ${String(value)}`)
    .join('\n');
};
