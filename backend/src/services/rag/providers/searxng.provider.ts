import type { RetrievalProvider, RetrievedChunk } from '@/interfaces/rag';
import { SearXNGSearchProvider } from '@/services/search';

export const SearxngProvider: RetrievalProvider = {
  id: 'searxng',
  layer: 3,
  supports: ({ type }) => type === 'live_information' || type === 'deep_research',
  search: async ({ query }) => {
    const results = await SearXNGSearchProvider.search(query);
    const chunks = results.map((item, index): RetrievedChunk => ({
      id: `searxng-${index}-${Buffer.from(item.url).toString('base64url').slice(0, 24)}`,
      documentId: `searxng-${index}`,
      title: item.title,
      content: item.snippet.slice(0, 1_200),
      sourceUri: item.url,
      score: Math.max(0.55, 0.9 - index * 0.05),
      metadata: { engine: item.engine, live: true },
    }));

    return {
      provider: 'searxng',
      layer: 3,
      confidence: chunks.length >= 3 ? 0.9 : chunks.length ? 0.76 : 0,
      freshness: 1,
      relevance: chunks[0]?.score ?? 0,
      structuredData: null,
      textChunks: chunks,
      citations: chunks.map(({ title, sourceUri: uri }) => ({ title, uri })),
    };
  },
};
