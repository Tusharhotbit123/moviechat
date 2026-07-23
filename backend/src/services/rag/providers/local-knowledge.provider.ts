import type { RetrievalFilter, RetrievalProvider, RetrievalRequest, RetrievalResult } from '@/interfaces/rag';
import { RetrievalService } from '../retrieval.service.js';
import { normalizeConfidence } from './provider-utils.js';

export const searchLocalKnowledge = async (request: RetrievalRequest, filter?: RetrievalFilter): Promise<RetrievalResult> => {
    const chunks = await RetrievalService.retrieve(request.query, filter ? { topK: 10, filter } : { topK: 10 });
    const topScore = chunks[0]?.score ?? 0;

    return {
      provider: 'local-knowledge', layer: 1,
      confidence: chunks.length ? normalizeConfidence(topScore, chunks.length) : 0,
      freshness: 0.65, relevance: Math.min(1, Math.max(0, topScore)), structuredData: null,
      textChunks: chunks, citations: chunks.map(({ title, sourceUri: uri }) => ({ title, uri })),
    };
};

export const LocalKnowledgeProvider: RetrievalProvider = {
  id: 'local-knowledge',
  layer: 1,
  supports: () => true,
  search: searchLocalKnowledge,
};
