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

/**
 * What the query names and constrains. There is no intent or task label:
 * retrieval decides from linked entities and evidence, and the answer model
 * reads the question itself.
 */
export type QueryUnderstanding = Readonly<{
  entities: readonly QueryEntity[];
  filters: QueryFilters;
}>;
