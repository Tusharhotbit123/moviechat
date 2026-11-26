export enum Intent {
  GENERAL_CHAT = 'GENERAL_CHAT',
  MOVIE_FACT = 'MOVIE_FACT',
  ENTITY_INFO = 'ENTITY_INFO',
  SECTION_QUERY = 'SECTION_QUERY',
  COMPARISON = 'COMPARISON',
  RECOMMENDATION = 'RECOMMENDATION',
  LIST_RECOMMENDATION = 'LIST_RECOMMENDATION',
  SIMILAR_MOVIES = 'SIMILAR_MOVIES',
  DISCOVERY = 'DISCOVERY',
  EXPLANATION = 'EXPLANATION',
  WHY_QUESTION = 'WHY_QUESTION',
  HOW_QUESTION = 'HOW_QUESTION',
  OPINION = 'OPINION',
  CLARIFICATION = 'CLARIFICATION',
}

export const QUERY_TASKS = [
  'GREETING',
  'MOVIE_RECOMMENDATION',
  'MOVIE_COMPARISON',
  'METADATA_QUERY',
  'FOLLOW_UP_CONVERSATION',
  'RAG_QUESTION',
] as const;

export type QueryTask = (typeof QUERY_TASKS)[number];

export type QueryEntityType =
  | 'MOVIE'
  | 'PERSON'
  | 'ACTOR'
  | 'DIRECTOR'
  | 'WRITER'
  | 'COMPOSER'
  | 'PRODUCER'
  | 'STUDIO'
  | 'PRODUCTION_COMPANY'
  | 'FRANCHISE'
  | 'AWARD'
  | 'GENRE'
  | 'LANGUAGE'
  | 'COUNTRY'
  | 'CHARACTER';

export type QueryEntity = Readonly<{
  type: QueryEntityType;
  name: string;
  /** Catalog movie id when the entity was linked to a known movie. */
  movieId?: string;
  /** 'catalog' entities are confirmed against the database; others are pattern guesses. */
  source?: 'catalog' | 'pattern';
  /** Weak catalog matches are single lowercase words that may be ordinary vocabulary. */
  confidence?: 'strong' | 'weak';
}>;

/** Character span [start, end) in the original query. */
export type QuerySpan = Readonly<{ start: number; end: number }>;

export type QueryRange = Readonly<{
  gt?: number;
  gte?: number;
  lt?: number;
  lte?: number;
}>;

export type QueryFilters = Readonly<{
  genre?: string | readonly string[];
  year?: number | QueryRange;
  runtime?: number | QueryRange;
  language?: string | readonly string[];
  director?: string | readonly string[];
  actor?: string | readonly string[];
}>;

export type QueryUnderstanding = Readonly<{
  intent: Intent;
  task: QueryTask;
  entities: readonly QueryEntity[];
  filters: QueryFilters;
}>;
