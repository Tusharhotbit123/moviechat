import {
  ManifestValidationError,
  parseMovieManifest,
  type ManifestColumnMapping,
} from '@moviechat/csv-manifest';
import { BadRequestException } from '@/exceptions';
import type { MovieCsvRow } from './types.js';

export class CsvIngestionService {
  static parse(
    csv: string,
    mapping: ManifestColumnMapping = {},
  ): MovieCsvRow[] {
    try {
      return parseMovieManifest(csv, mapping);
    } catch (error) {
      if (error instanceof ManifestValidationError)
        throw new BadRequestException(error.message, {
          diagnostics: error.diagnostics,
        });
      throw error;
    }
  }
}
