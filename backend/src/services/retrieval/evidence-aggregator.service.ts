import type { Evidence, EvidenceItem } from '@/interfaces/evidence';
import type { ExecutionResult } from '@/interfaces/execution';

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' ? value as Record<string, unknown> : {};

const confidenceFor = (score: number, metadata: Record<string, unknown>): number => {
  const normalizedScore = Math.max(0, Math.min(1, score));
  const structuredMatch = metadata.source === 'catalog' ? 0.2 : 0;
  const entityMatch = metadata.entityMatch === true ? 0.15 : 0;

  return Math.min(1, normalizedScore * 0.65 + structuredMatch + entityMatch);
};

export class EvidenceAggregator {
  static aggregate(result: ExecutionResult): Evidence {
    const byFingerprint = new Map<string, EvidenceItem>();
    for (const document of result.documents) {
      const metadata = record(document.metadata);
      const movieId = typeof metadata.movieId === 'string'
        ? metadata.movieId
        : document.documentId.startsWith('catalog:') ? document.documentId.slice(8) : null;
      const item: EvidenceItem = {
        source: String(metadata.source ?? 'wikipedia'),
        movieId,
        section: typeof metadata.section === 'string' ? metadata.section : null,
        score: document.score,
        confidence: confidenceFor(document.score, metadata),
        text: document.content.trim(),
        metadata,
        provenance: {
          title: document.title,
          wikipediaUrl: document.sourceUri,
          chunkId: document.id,
          documentId: document.documentId,
          retrievalScore: document.score,
        },
      };
      const fingerprint = `${movieId ?? document.documentId}:${item.section ?? ''}:${item.text.toLowerCase().replace(/\s+/g, ' ')}`;
      const existing = byFingerprint.get(fingerprint);
      if (!existing || item.confidence > existing.confidence) byFingerprint.set(fingerprint, item);
    }
    const structuredOnly = Object.fromEntries(Object.entries(result.structuredData).filter(([key]) => key !== 'movies'));
    if (!byFingerprint.size && Object.keys(structuredOnly).length) {
      const text = JSON.stringify(structuredOnly);
      byFingerprint.set(`structured:${text}`, {
        source: 'catalog', movieId: null, section: 'structured-data', score: 1, confidence: 1,
        text, metadata: { source: 'catalog', structuredMatch: true },
        provenance: { title: 'Movie catalog', wikipediaUrl: 'catalog:structured', chunkId: 'catalog:structured', documentId: 'catalog:structured', retrievalScore: 1 },
      });
    }
    const items = [...byFingerprint.values()].sort((left, right) => right.confidence - left.confidence);

    return {
      items,
      structuredData: result.structuredData,
      confidence: items.length ? items.reduce((sum, item) => sum + item.confidence, 0) / items.length : 0,
      metadata: { inputItems: result.documents.length, deduplicatedItems: items.length },
    };
  }
}
