import type { ManifestColumnMapping } from '@moviechat/csv-manifest';
import { CsvIngestionService } from './csv-ingestion.service.js';
import { WikipediaIngestionService } from './wikipedia-ingestion.service.js';
import { WikipediaMovieMapper } from './wikipedia-movie.mapper.js';
import { WikipediaPersistenceService } from './persistence.service.js';
import { WikipediaResolver } from './wikipedia-resolver.service.js';
import type {
  ExtractedWikipediaMovie,
  IngestionCheckpointResult,
  IngestionEvent,
  IngestionRunResult,
  MovieCsvRow,
  WikipediaChunk,
  WikipediaMovie,
  WikipediaPage,
} from './types.js';

export class WikipediaService {
  static parseManifest(csv: string, mapping: ManifestColumnMapping = {}): MovieCsvRow[] {
    return CsvIngestionService.parse(csv, mapping);
  }

  static ingest(
    input: unknown,
    progress?: (processed: number, total: number) => Promise<void>,
    log?: (message: string) => Promise<void>,
    event?: (value: IngestionEvent) => Promise<void>,
    checkpoint?: () => Promise<IngestionCheckpointResult>,
  ): Promise<IngestionRunResult> {
    return WikipediaIngestionService.ingest(input, progress, log, event, checkpoint);
  }

  static resolve(
    movie: MovieCsvRow,
    onFetching?: () => Promise<void>,
  ): Promise<WikipediaPage> {
    return WikipediaResolver.resolve(movie, onFetching);
  }

  static isUnchanged(pageId: number, revisionId: number): Promise<string | null> {
    return WikipediaPersistenceService.isUnchanged(pageId, revisionId);
  }

  static save(movie: WikipediaMovie, chunks: WikipediaChunk[]): Promise<string> {
    return WikipediaPersistenceService.save(movie, chunks);
  }

  static mapMovie(movie: ExtractedWikipediaMovie): WikipediaMovie {
    return WikipediaMovieMapper.map(movie);
  }
}
