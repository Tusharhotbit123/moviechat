import type { CatalogMovie } from '@/interfaces/catalog';

export type EntityResolutionStrategy =
  | 'EXACT_TITLE'
  | 'CASE_INSENSITIVE_TITLE'
  | 'PUNCTUATION_INSENSITIVE_TITLE'
  | 'EXACT_ALIAS'
  | 'PREFIX_MATCH'
  | 'TOKEN_SIMILARITY'
  | 'FUZZY_TITLE';

export interface EntityResolutionCandidate {
  movie: CatalogMovie;
  movieId: string;
  title: string;
  confidence: number;
  strategy: EntityResolutionStrategy;
  matchedValue: string;
}

export type EntityResolutionResult =
  | {
      resolved: true;
      needsClarification: false;
      movieId: string;
      title: string;
      confidence: number;
      strategy: EntityResolutionStrategy;
      candidates: EntityResolutionCandidate[];
      movie: CatalogMovie;
    }
  | {
      resolved: false;
      needsClarification: boolean;
      confidence: number;
      strategy: EntityResolutionStrategy | null;
      candidates: EntityResolutionCandidate[];
    };

export interface EntityResolutionRecord {
  movie: CatalogMovie;
  aliases: string[];
  fuzzyScore?: number;
}

export interface EntityResolutionRepository {
  findCandidates(entity: string): Promise<EntityResolutionRecord[]>;
  fuzzyTitleCandidates?(entity: string): Promise<EntityResolutionRecord[]>;
}
