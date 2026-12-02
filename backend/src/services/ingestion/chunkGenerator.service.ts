import type { WikipediaChunk, WikipediaMovie } from './types.js';

type Source = Pick<WikipediaMovie, 'title' | 'releaseYear' | 'imdbId' | 'wikipediaUrl' | 'pageId' | 'revisionId' | 'infobox' | 'sections'>;
type Unit = Readonly<{ text: string; separator: '\n\n' | '\n' | ' ' }>;

/** Splits an article into ~700-character chunks (fits MiniLM's 256-token window), one sentence of overlap between chunks. */
export class ChunkGenerator {

  /** Reference lists, navigation and the table of contents: no facts about the movie. */
  static readonly excludedSections
    = /^(?:contents|citations?|references?|notes?|footnotes?|explanatory notes|works cited|external links|further reading|bibliography|sources|see also)$/iu;

  private static readonly limit = 700;
  private static readonly maxOverlap = 200;
  private static readonly minTail = 120;
  private static readonly minLetters = 25;
  private static readonly excludedInfoboxFields
    = /^(?:name|image|image[_ ]size|image[_ ]upright|alt|caption|border|italic[_ ]title|module|embed|qid)$/iu;

  private static readonly captionLine = /^\(?\s*(?:l to r|left to right|from left to right)\b|\(pictured\b/iu;

  static generate(movie: Source): WikipediaChunk[] {

    let chunkIndex = 0;
    const infobox = Object.entries(movie.infobox)
      .filter(([key]) => !ChunkGenerator.excludedInfoboxFields.test(key.trim()))
      .map(([key, value]) => [
        key.replace(/_/gu, ' ').trim(),
        value
          .replace(/\{\{[^{}|]*\|/gu, '')
          .replace(/\{\{[^{}]*\}\}|\}\}/gu, '')
          .split('\n')
          .map((line) => line.replace(/^\s*[*•]\s*/u, '').trim())
          .filter(Boolean)
          .join(', ')
          .replace(/(\d)\.\s+(\d)/gu, '$1.$2')
          .replace(/\s{2,}/gu, ' ')
          .trim(),
      ])
      .filter(([key, value]) => key && value)
      .map(([key, value]) => `${key}: ${value}`)
      .join('\n');
    const sections = [
      ...(infobox ? [{ name: 'Infobox', order: 0, content: infobox }] : []),
      ...movie.sections.filter(({ name }) => name !== 'Infobox' && !ChunkGenerator.excludedSections.test(name.trim())),
    ];

    const pieces = sections.flatMap((section) => ChunkGenerator.pack(ChunkGenerator.clean(section.content))
      .filter((content) => (content.match(/\p{L}/gu) ?? []).length >= ChunkGenerator.minLetters)
      .map((content) => ({ section, content })));

    return pieces.map(({ section, content }) => ({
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
        contextHeader: `${movie.title}${movie.releaseYear ? ` (${movie.releaseYear})` : ''} — ${section.name}`,
        infobox: movie.infobox,
      },
    }));

  }

  /** The text that gets embedded: the "Title (Year) — Section" header, then the chunk. */
  static embeddingText(header: string | undefined, content: string): string {

    return header ? `${header}\n${content}` : content;

  }

  private static clean(text: string): string {

    return text
      .split('\n')
      .filter((line) => !ChunkGenerator.captionLine.test(line) && (!line.trim() || /[\p{L}\p{N}]/u.test(line)))
      .join('\n')
      .replace(/\[\s*edit(?:\s*\|\s*edit source)?\s*\]/giu, '')
      .replace(/[ \t]+([.,;:!?])/gu, '$1')
      .replace(/(\d)\.\s+(\d+(?:\s*(?:million|billion|percent|%)))/giu, '$1.$2')
      .replace(/\.\s+(jpe?g|png|svg|gif|webp|tiff?)\b/giu, '.$1')
      .replace(/[ \t]{2,}/gu, ' ')
      .replace(/^[ \t]+|[ \t]+$/gmu, '')
      .replace(/\n{3,}/gu, '\n\n')
      .trim();

  }

  private static sentences(text: string): string[] {

    return text
      .split(/(?<=[.!?]["”’)\]]*)\s+/u)
      .map((sentence) => sentence.trim())
      .filter(Boolean);

  }

  private static units(text: string): Unit[] {

    const limit = ChunkGenerator.limit;

    return text
      .split(/\n{2,}/u)
      .map((paragraph) => paragraph.trim())
      .filter(Boolean)
      .flatMap((paragraph): Unit[] => {

        if (paragraph.length <= limit) return [{ text: paragraph, separator: '\n\n' }];
        const lines = paragraph
          .split('\n')
          .map((line) => line.trim())
          .filter(Boolean);
        const pieces: Unit[]
          = lines.length > 1
            ? lines.flatMap((line) => ChunkGenerator.split(line).map((value, index): Unit => ({ text: value, separator: index === 0 ? '\n' : ' ' })))
            : ChunkGenerator.split(paragraph).map((value): Unit => ({ text: value, separator: ' ' }));

        return pieces.map((piece, index) => (index === 0 ? { ...piece, separator: '\n\n' } : piece));

      });

  }

  /** Sentences no longer than the limit; an over-long sentence is cut into limit-sized pieces. */
  private static split(text: string): string[] {

    const limit = ChunkGenerator.limit;

    return ChunkGenerator.sentences(text).flatMap((sentence) =>
      sentence.length <= limit
        ? [sentence]
        : Array.from({ length: Math.ceil(sentence.length / limit) }, (_, piece) =>
            sentence.slice(piece * limit, (piece + 1) * limit)));

  }

  private static pack(text: string): string[] {

    const limit = ChunkGenerator.limit;
    const pieces: string[] = [];
    let current = '';
    let fresh = false;
    let carried = '';
    let tailSeparator: Unit['separator'] = ' ';
    for (const unit of ChunkGenerator.units(text)) {

      const { separator } = unit;
      if (current && fresh && current.length + separator.length + unit.text.length > limit) {

        pieces.push(current);
        const overlap = ChunkGenerator.sentences(current.split(/\n{2,}/u).at(-1) ?? '').at(-1) ?? '';
        current
          = overlap.length <= ChunkGenerator.maxOverlap && overlap.length + separator.length + unit.text.length <= limit ? overlap : '';
        carried = current;
        fresh = false;

      }

      if (!fresh) tailSeparator = separator;
      current = current ? `${current}${separator}${unit.text}` : unit.text;
      fresh = true;

    }

    if (current && fresh) {

      const tail = current.slice(carried.length).replace(/^\s+/u, '');
      const previous = pieces.at(-1);
      const merged = previous ? `${previous}${tailSeparator}${tail}` : '';
      if (previous && tail.length < ChunkGenerator.minTail && merged.length <= limit + ChunkGenerator.minTail)
        pieces[pieces.length - 1] = merged;
      else pieces.push(current);

    }

    return pieces;

  }

}
