import type {
  CompactRetrievedChunk,
  RetrievalReranker,
  Retriever,
} from '@/interfaces/retrieval';
import type { AnalysisRetrievalStrategy } from '@/interfaces/query-understanding';

export class RetrievalStrategyRouter {
  static select(
    strategy: AnalysisRetrievalStrategy,
    registry: readonly Retriever[],
  ): readonly Retriever[] {
    return strategy === 'NONE'
      ? []
      : registry.filter((retriever) => retriever.supports(strategy));
  }
}

export class ResultFusion {
  static fuse(
    resultSets: readonly (readonly CompactRetrievedChunk[])[],
  ): readonly CompactRetrievedChunk[] {
    const fused = new Map<string, CompactRetrievedChunk>();
    for (const chunks of resultSets) {
      const maximum = Math.max(0, ...chunks.map(({ score }) => score));
      for (const chunk of chunks) {
        const normalized = maximum > 0 ? chunk.score / maximum : 0;
        const existing = fused.get(chunk.id);
        if (!existing || normalized > existing.score)
          fused.set(chunk.id, { ...chunk, score: normalized });
      }
    }

    return [...fused.values()];
  }
}

export class ChunkDeduplicator {
  static deduplicate(
    chunks: readonly CompactRetrievedChunk[],
  ): readonly CompactRetrievedChunk[] {
    const unique = new Map<string, CompactRetrievedChunk>();
    for (const chunk of chunks) {
      const fingerprint = chunk.text.toLocaleLowerCase().replace(/\s+/gu, ' ').trim();
      const existing = unique.get(fingerprint);
      if (!existing || chunk.score > existing.score) unique.set(fingerprint, chunk);
    }

    return [...unique.values()];
  }
}

const tokens = (value: string): Set<string> =>
  new Set(value.toLocaleLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? []);

export const DeterministicRetrievalReranker: RetrievalReranker = {
  rerank: (query, analysis, chunks) => {
    const queryTerms = new Set(query.semanticTokens);
    const entities = analysis.entities.map(({ normalizedValue }) =>
      normalizedValue.toLocaleLowerCase(),
    );

    return chunks
      .map((chunk) => {
        const chunkTerms = tokens(`${chunk.section ?? ''} ${chunk.text}`);
        const overlap =
          [...queryTerms].filter((term) => chunkTerms.has(term)).length /
          Math.max(1, queryTerms.size);
        const lowered = chunk.text.toLocaleLowerCase();
        const entityMatch = entities.some((entity) => lowered.includes(entity)) ? 1 : 0;
        const sectionMatch =
          chunk.section && queryTerms.has(chunk.section.toLocaleLowerCase()) ? 1 : 0;
        const score = Math.min(
          1,
          chunk.score * 0.6 + overlap * 0.25 + entityMatch * 0.1 + sectionMatch * 0.05,
        );

        return { ...chunk, score };
      })
      .sort((left, right) => right.score - left.score || left.id.localeCompare(right.id));
  },
};

export class RetrievalConfidenceCalculator {
  static calculate(chunks: readonly CompactRetrievedChunk[]): number {
    if (!chunks.length) return 0;
    const sample = chunks.slice(0, 3);

    return sample.reduce((sum, { score }) => sum + score, 0) / sample.length;
  }
}
