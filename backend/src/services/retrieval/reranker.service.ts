import type { Reranker } from '@/interfaces/evidence';
import { LocalEmbeddingService } from '@/services/embeddings';

const cosine = (left: number[], right: number[]): number => {
  let dot = 0;
  let leftMagnitude = 0;
  let rightMagnitude = 0;
  for (let index = 0; index < left.length; index += 1) {
    dot += (left[index] ?? 0) * (right[index] ?? 0);
    leftMagnitude += (left[index] ?? 0) ** 2;
    rightMagnitude += (right[index] ?? 0) ** 2;
  }

  return leftMagnitude && rightMagnitude ? dot / Math.sqrt(leftMagnitude * rightMagnitude) : 0;
};

const terms = (value: string): Set<string> => new Set(value.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []);

export const HeuristicReranker: Reranker = {
  id: 'heuristic',
  rerank: async (query, evidence) => {
    const queryTerms = terms(query);

    return evidence.map((item) => {
      const itemTerms = terms(`${item.provenance.title} ${item.section ?? ''} ${item.text}`);
      const overlap = [...queryTerms].filter((term) => itemTerms.has(term)).length / Math.max(1, queryTerms.size);
      const rerankerScore = Math.min(1, item.score * 0.55 + overlap * 0.45);

      return { ...item, confidence: Math.min(1, item.confidence * 0.65 + rerankerScore * 0.35), metadata: { ...item.metadata, rerankerScore } };
    }).sort((left, right) => right.confidence - left.confidence);
  },
};

export const EmbeddingReranker: Reranker = {
  id: 'embedding-similarity',
  rerank: async (query, evidence) => {
    if (!evidence.length) return [];
    try {
      const vectors = await LocalEmbeddingService.embed([query, ...evidence.map(({ text }) => text.slice(0, 4_000))]);
      const queryVector = vectors[0];
      if (!queryVector) return HeuristicReranker.rerank(query, evidence);

      return evidence.map((item, index) => {
        const similarity = Math.max(0, cosine(queryVector, vectors[index + 1] ?? []));

        return { ...item, confidence: Math.min(1, item.confidence * 0.6 + similarity * 0.4), metadata: { ...item.metadata, rerankerScore: similarity } };
      }).sort((left, right) => right.confidence - left.confidence);
    } catch {
      return HeuristicReranker.rerank(query, evidence);
    }
  },
};
