import { TmdbGateway } from '@/gateways/movies';
import type { RetrievalProvider, RetrievedChunk } from '@/interfaces/rag';
import { queryTitle } from './provider-utils.js';

type TmdbItem = Record<string, unknown>;

export const TmdbAssetsProvider: RetrievalProvider = {
  id: 'tmdb-assets',
  layer: 4,
  supports: ({ type, requestedAssets }) =>
    type === 'assets' &&
    requestedAssets.some((asset) =>
      ['poster', 'images', 'logo', 'trailer', 'official_website'].includes(asset),
    ),
  search: async ({ query, intent, priorResults }) => {
    const title = queryTitle(query, priorResults);
    if (!title) return emptyAssetResult();
    const response = (await TmdbGateway.search(title, 1)) as { results?: TmdbItem[] };
    const selected = (response.results ?? []).find(
      (item) => item.media_type !== 'person' && Number.isInteger(Number(item.id)),
    );
    if (!selected) return emptyAssetResult();
    const mediaType =
      selected.media_type === 'tv' || 'first_air_date' in selected ? 'tv' : 'movie';
    const details = (await TmdbGateway.details(
      Number(selected.id),
      mediaType,
    )) as TmdbItem;
    const videos = details.videos as { results?: TmdbItem[] } | undefined;
    const youtubeVideos = (videos?.results ?? []).filter(
      (video) => video.site === 'YouTube' && typeof video.key === 'string',
    );
    const trailer =
      youtubeVideos.find((video) => video.type === 'Trailer' && video.official) ??
      youtubeVideos.find((video) => video.type === 'Trailer') ??
      youtubeVideos.find((video) => video.type === 'Teaser');
    const assets: Record<string, unknown> = {};
    if (intent.requestedAssets.includes('poster'))
      assets.posterUrl = tmdbImage(details.poster_path);
    if (intent.requestedAssets.includes('images')) {
      assets.posterUrl = tmdbImage(details.poster_path);
      assets.backdropUrl = tmdbImage(details.backdrop_path, 'original');
    }

    if (intent.requestedAssets.includes('logo')) {
      const images = (await TmdbGateway.images(Number(selected.id), mediaType)) as {
        logos?: TmdbItem[];
      };
      assets.logoUrl = tmdbImage(images.logos?.[0]?.file_path, 'original');
    }

    if (intent.requestedAssets.includes('trailer') && trailer) {
      assets.trailerId = trailer.key;
      assets.trailerUrl = `https://www.youtube.com/watch?v=${String(trailer.key)}`;
      assets.posterUrl = tmdbImage(details.poster_path);
    }
    if (intent.requestedAssets.includes('official_website'))
      assets.officialWebsite = details.homepage;
    const titleText = String(details.title ?? details.name ?? title);
    const content = Object.entries(assets)
      .filter(([, value]) => value)
      .map(([key, value]) => `${key}: ${String(value)}`)
      .join('\n');
    const chunk: RetrievedChunk = {
      id: `tmdb-assets-${String(details.id)}`,
      documentId: `tmdb-${String(details.id)}`,
      title: titleText,
      content: content || 'The requested asset was not available from TMDB.',
      sourceUri: `https://www.themoviedb.org/${mediaType}/${String(details.id)}`,
      score: content ? 0.98 : 0.3,
      metadata: { source: 'tmdb', assets: true },
    };

    return {
      provider: 'tmdb-assets',
      layer: 4,
      confidence: content ? 0.98 : 0.3,
      freshness: 0.9,
      relevance: content ? 1 : 0.3,
      structuredData: assets,
      textChunks: [chunk],
      citations: [{ title: titleText, uri: chunk.sourceUri }],
    };
  },
};

const emptyAssetResult = () => ({
  provider: 'tmdb-assets',
  layer: 4 as const,
  confidence: 0,
  freshness: 0,
  relevance: 0,
  structuredData: null,
  textChunks: [],
  citations: [],
});

const tmdbImage = (path: unknown, size = 'w780') =>
  typeof path === 'string' && path
    ? `https://image.tmdb.org/t/p/${size}${path}`
    : undefined;
