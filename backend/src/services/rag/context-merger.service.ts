import type {
  AdaptiveRetrievalOutcome,
  IntentClassification,
  RetrievalResult,
} from '@/interfaces/rag';

export class ContextMergerService {
  static merge(
    intent: IntentClassification,
    results: RetrievalResult[],
  ): Omit<AdaptiveRetrievalOutcome, 'stoppedAfterLayer'> {
    const seen = new Set<string>();
    const chunks = results
      .flatMap((result) => result.textChunks)
      .sort((a, b) => b.score - a.score)
      .filter((chunk) => {
        const fingerprint = `${chunk.title}\n${chunk.content}`
          .toLowerCase()
          .replace(/\s+/g, ' ')
          .slice(0, 800);
        if (seen.has(fingerprint)) return false;
        seen.add(fingerprint);

        return true;
      })
      .slice(0, 12)
      .map((chunk) => ({ ...chunk, content: chunk.content.slice(0, 4_000) }));
    const structuredData = Object.assign(
      {},
      ...results.map((result) => result.structuredData ?? {}),
    ) as Record<string, unknown>;
    const weights = results.map(
      (result) =>
        result.confidence * 0.8 + result.relevance * 0.15 + result.freshness * 0.05,
    );
    const confidence = Math.min(
      1,
      Math.max(0, ...weights) + (results.length > 1 ? 0.04 : 0),
    );

    return { intent, confidence, chunks, structuredData, results };
  }
}
