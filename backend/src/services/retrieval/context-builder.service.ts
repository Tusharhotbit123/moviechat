import type { ContextBuildResult, EvidenceItem } from '@/interfaces/evidence';

const MAX_CONTEXT_CHARACTERS = 24_000;

export class ContextBuilder {
  static build(items: EvidenceItem[], maxCharacters = MAX_CONTEXT_CHARACTERS): ContextBuildResult {
    const selected: EvidenceItem[] = [];
    let characterCount = 0;
    for (const item of items.sort((left, right) => right.confidence - left.confidence)) {
      const duplicate = selected.some((candidate) => candidate.text === item.text);
      if (duplicate || characterCount + item.text.length > maxCharacters) continue;
      const neighbor = selected.find((candidate) => candidate.movieId === item.movieId && candidate.section === item.section && candidate.provenance.documentId === item.provenance.documentId && Math.abs(Number(candidate.metadata.chunkIndex ?? -10) - Number(item.metadata.chunkIndex ?? 10)) === 1);
      if (neighbor) {
        const itemFirst = Number(item.metadata.chunkIndex ?? 0) < Number(neighbor.metadata.chunkIndex ?? 0);
        const merged = itemFirst ? `${item.text}\n\n${neighbor.text}` : `${neighbor.text}\n\n${item.text}`;
        characterCount += merged.length - neighbor.text.length;
        neighbor.text = merged;
        neighbor.confidence = Math.max(neighbor.confidence, item.confidence);
        continue;
      }
      selected.push({ ...item });
      characterCount += item.text.length;
    }
    const grouped = [...selected.reduce<Map<string, EvidenceItem[]>>((groups, item) => {
      const key = item.movieId ?? item.provenance.documentId;
      groups.set(key, [...(groups.get(key) ?? []), item]);

      return groups;
    }, new Map()).values()].flat();
    
    const documents = grouped.map((item) => ({
      id: item.provenance.chunkId,
      documentId: item.provenance.documentId,
      title: item.provenance.title,
      content: item.text,
      sourceUri: item.provenance.wikipediaUrl,
      score: item.confidence,
      metadata: { ...item.metadata, movieId: item.movieId, section: item.section, retrievalScore: item.score },
    }));
    const context = grouped.map((item, index) => `<source id="${index + 1}" title="${item.provenance.title}" section="${item.section ?? ''}" url="${item.provenance.wikipediaUrl}">\n${item.text}\n</source>`).join('\n\n');

    return { evidence: grouped, documents, context, characterCount, estimatedTokenCount: Math.ceil(context.length / 4) };
  }
}
