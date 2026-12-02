/** Which CSV columns hold the title, year and IMDb ID (defaults: title, year, imdb_id/imdb). */
export type CsvMapping = Readonly<{ title?: string; year?: string; imdbId?: string }>;

export interface MovieCsvRow {
  title: string;
  year: number;
  imdbId?: string;
  rowNumber: number;
}

export interface WikipediaPage {
  pageId: number;
  revisionId: number;
  title: string;
  sourceUrl: string;
  wikitext: string;
  html: string;
  aliases: string[];
  series: string | null;
}

export interface ExtractedSection {
  name: string;
  content: string;
  order: number;
}

export interface ExtractedWikipediaMovie {
  input: MovieCsvRow;
  page: WikipediaPage;
  infobox: Record<string, string>;
  sections: ExtractedSection[];
}

export type WikipediaPersonRole
  = 'DIRECTOR' | 'ACTOR' | 'WRITER' | 'PRODUCER' | 'EDITOR' | 'COMPOSER' | 'CINEMATOGRAPHER';

export interface WikipediaMovie {
  title: string;
  originalTitle: string | null;
  overview: string | null;
  releaseDate: Date | null;
  releaseYear: number;
  runtimeMinutes: number | null;
  language: string | null;
  country: string | null;
  certification: string | null;
  collection: string | null;
  aliases: string[];
  budget: bigint | null;
  boxOffice: bigint | null;
  wikipediaUrl: string;
  pageId: number;
  revisionId: number;
  imdbId: string | null;
  genres: string[];
  people: Array<{ name: string; role: WikipediaPersonRole }>;
  awards: Array<{ name: string; category: string; won: boolean }>;
  sections: ExtractedSection[];
  infobox: Record<string, string>;
}

export interface WikipediaChunk {
  content: string;
  metadata: Record<string, unknown> & {
    movieTitle: string;
    movieYear: number;
    section: string;
    sourceUrl: string;
    pageId: number;
    revisionId: number;
    chunkIndex: number;
  };
}

export type IngestionStage =
  | 'queued'
  | 'resolving'
  | 'fetching'
  | 'extracting'
  | 'chunking'
  | 'embedding'
  | 'persisting'
  | 'completed'
  | 'failed'
  | 'skipped';

export interface IngestionEvent {
  index: number;
  total: number;
  movie: string;
  year: number;
  stage: IngestionStage;
  article?: string;
  sourceUrl?: string;
  chunks?: number;
  durationMs?: number;
  reason?: string;
}

export interface IngestionRunResult {
  documentIds: string[];
  cancelled: boolean;
}

export type IngestionCheckpointResult = 'continue' | 'cancel';
