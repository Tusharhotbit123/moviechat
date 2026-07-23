import type { RetrievedChunk } from '@/interfaces/rag';

export interface EvidenceItem {
  source: string;
  movieId: string | null;
  section: string | null;
  score: number;
  confidence: number;
  text: string;
  metadata: Record<string, unknown>;
  provenance: {
    title: string;
    wikipediaUrl: string;
    chunkId: string;
    documentId: string;
    retrievalScore: number;
  };
}

export interface Evidence {
  items: EvidenceItem[];
  structuredData: Record<string, unknown>;
  confidence: number;
  metadata: Record<string, unknown>;
}

export interface ContextBuildResult {
  evidence: EvidenceItem[];
  documents: RetrievedChunk[];
  context: string;
  characterCount: number;
  estimatedTokenCount: number;
}

export interface Reranker {
  readonly id: string;
  rerank(query: string, evidence: EvidenceItem[]): Promise<EvidenceItem[]>;
}
