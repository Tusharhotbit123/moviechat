import type { RetrievalResult } from '@/interfaces/rag';

export const queryTitle = (query: string, priorResults: RetrievalResult[]): string => {
  const localTitle = priorResults
    .flatMap((result) => result.textChunks)
    .sort((a, b) => b.score - a.score)[0]?.title;
  if (localTitle) return localTitle;

  return query
    .replace(
      /\b(?:what|who|when|where|how|is|are|was|were|the|a|an|of|for|in|on|to|me|tell|show|give|find|movie|film|series|runtime|budget|revenue|poster|trailer|streaming|watch|latest|news|about)\b/gi,
      ' ',
    )
    .replace(/[^a-z0-9:' -]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);
};

export const normalizeConfidence = (score: number, count: number): number =>
  Math.min(0.98, Math.max(0, score) * 0.9 + Math.min(count, 3) * 0.03);
