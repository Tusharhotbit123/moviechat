import { parse } from 'csv-parse/sync';
import { BadRequestException } from '@/exceptions';
import type { MovieCsvRow } from './types.js';

export class CsvIngestionService {
  static parse(csv: string): MovieCsvRow[] {
    let rows: Record<string, string>[];
    try {
      rows = parse(csv, { columns: true, bom: true, skip_empty_lines: true, trim: true });
    } catch (error) {
      throw new BadRequestException(`CSV parsing failed: ${error instanceof Error ? error.message : 'invalid CSV'}`);
    }
    if (!rows.length) throw new BadRequestException('CSV contains no movies');

    return rows.map((row, index) => {
      const normalized = Object.fromEntries(Object.entries(row).map(([key, value]) => [key.trim().toLowerCase().replace(/[_ -]/g, ''), value.trim()]));
      const title = normalized.title;
      const year = Number(normalized.year);
      const imdbId = normalized.imdbid || normalized.imdb;
      if (!title || !Number.isInteger(year) || year < 1888 || year > 2200)
        throw new BadRequestException(`CSV row ${index + 2} requires a title and valid year`);
      if (imdbId && !/^tt\d{7,10}$/i.test(imdbId))
        throw new BadRequestException(`CSV row ${index + 2} has an invalid IMDb ID`);

      return { title, year, ...(imdbId ? { imdbId: imdbId.toLowerCase() } : {}), rowNumber: index + 2 };
    });
  }
}
