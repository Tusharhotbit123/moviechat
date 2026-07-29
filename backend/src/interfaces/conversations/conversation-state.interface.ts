import type { QueryPlan } from '@/interfaces/query-understanding';
import type { LinkedEntity } from '@/interfaces/query-understanding';
import type { AnswerPreferences } from '@/interfaces/answers';

export const CONVERSATION_TOPICS = [
  'ENDING', 'PLOT', 'THEMES', 'CAST', 'CHARACTERS', 'MUSIC', 'RECEPTION',
  'AWARDS', 'LEGACY', 'DIRECTOR', 'MOVIE_QUALITY', 'PRODUCTION', 'GENERAL',
] as const;

export type ConversationTopic = typeof CONVERSATION_TOPICS[number];

export const EVIDENCE_SECTIONS = [
  'SUMMARY', 'PLOT', 'CAST', 'PRODUCTION', 'MUSIC', 'THEMES', 'RECEPTION',
  'AWARDS', 'LEGACY',
] as const;

export type EvidenceSection = typeof EVIDENCE_SECTIONS[number];

export interface ConversationState {
  activeEntities: string[];
  activeMovie: string | null;
  activeLinkedEntities?: LinkedEntity[];
  answerPreferences: AnswerPreferences;
  activeFranchise: string | null;
  activePeople: string[];
  activeGenre: string | null;
  activeTopic: ConversationTopic;
  lastEvidenceSections: EvidenceSection[];
  lastRecommendation: string[];
  lastAssistantMovies: string[];
  lastComparedMovies: string[];
  lastQueryPlan: QueryPlan | null;
  semanticHistory: QueryPlan[];
  turnIndex: number;
  lastRecommendationTurn: number | null;
  lastComparisonTurn: number | null;
  pendingClarification: {
    entity: string;
    candidates: Array<{
      movieId: string;
      title: string;
      confidence: number;
      strategy: string;
    }>;
  } | null;
}
