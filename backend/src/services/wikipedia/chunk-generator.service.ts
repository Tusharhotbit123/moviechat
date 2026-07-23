import type { CanonicalMovie, WikipediaChunk, WikipediaMovie } from './types.js';
import { CanonicalMovieParser } from './canonical-movie-parser.service.js';

export class ChunkGenerator {
  static generate(input: CanonicalMovie | WikipediaMovie, maxCharacters = 1200): WikipediaChunk[] {
    const movie = 'page' in input ? CanonicalMovieParser.parse(input) : input;
    let chunkIndex = 0;

    return movie.sections.flatMap((section) => {
      const paragraphs = section.content.split(/\n{2,}/).map((value) => value.trim()).filter(Boolean);
      const pieces: string[] = [];
      let current = '';
      for (const paragraph of paragraphs) {
        for (const piece of paragraph.length > maxCharacters ? ChunkGenerator.sentences(paragraph, maxCharacters) : [paragraph]) {
          if (current && current.length + piece.length + 2 > maxCharacters) { pieces.push(current); current = ''; }
          current = current ? `${current}\n\n${piece}` : piece;
        }
      }
      if (current) pieces.push(current);

      return pieces.map((content) => ({
        content,
        metadata: {
          movieTitle: movie.title,
          canonicalTitle: movie.title,
          movieYear: movie.releaseYear,
          imdbId: movie.imdbId,
          section: section.name,
          sectionOrder: section.order,
          sourceUrl: movie.wikipediaUrl,
          pageId: movie.pageId,
          revisionId: movie.revisionId,
          chunkIndex: chunkIndex++,
          infobox: movie.infobox,
        },
      }));
    });
  }

  private static sentences(text: string, limit: number): string[] {
    const sentences = text.match(/[^.!?]+[.!?]+|[^.!?]+$/g) ?? [text];
    const result: string[] = [];
    let current = '';
    for (const sentence of sentences) {
      const value = sentence.trim();
      if (value.length > limit) {
        if (current) result.push(current);
        for (let start = 0; start < value.length; start += limit) result.push(value.slice(start, start + limit));
        current = '';
      } else if (current && current.length + value.length + 1 > limit) { result.push(current); current = value; }
      else current = current ? `${current} ${value}` : value;
    }
    if (current) result.push(current);

    return result;
  }
}
