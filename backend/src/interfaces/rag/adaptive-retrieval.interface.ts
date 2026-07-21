import type { RetrievedChunk } from './retrieval.interface.js';

export type RetrievalIntent =
  'knowledge' | 'metadata' | 'live_information' | 'assets' | 'deep_research';

export type RetrievalLayer = 1 | 2 | 3 | 4;

export interface IntentClassification {
  type: RetrievalIntent;
  preferredLayers: RetrievalLayer[];
  requiresMetadata: boolean;
  requiresFreshness: boolean;
  requestedAssets: string[];
}

export interface RetrievalRequest {
  query: string;
  intent: IntentClassification;
  priorResults: RetrievalResult[];
}

export interface RetrievalResult {
  provider: string;
  layer: RetrievalLayer;
  confidence: number;
  freshness: number;
  relevance: number;
  structuredData: Record<string, unknown> | null;
  textChunks: RetrievedChunk[];
  citations: Array<{ title: string; uri: string }>;
}

export interface RetrievalProvider {
  id: string;
  layer: RetrievalLayer;
  supports(intent: IntentClassification): boolean;
  search(request: RetrievalRequest): Promise<RetrievalResult>;
}

export interface AdaptiveRetrievalOutcome {
  intent: IntentClassification;
  confidence: number;
  chunks: RetrievedChunk[];
  structuredData: Record<string, unknown>;
  results: RetrievalResult[];
  stoppedAfterLayer: RetrievalLayer;
}
