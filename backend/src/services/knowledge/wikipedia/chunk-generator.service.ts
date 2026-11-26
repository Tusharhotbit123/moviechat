import type { WikipediaChunk, WikipediaMovie } from './types.js';

/** The movie fields chunking needs; lets chunks be rebuilt without a full article. */
export type ChunkSource = Pick<
  WikipediaMovie,
  | 'title'
  | 'releaseYear'
  | 'imdbId'
  | 'wikipediaUrl'
  | 'pageId'
  | 'revisionId'
  | 'infobox'
  | 'sections'
>;

/**
 * About 175 tokens of text plus a ~15-token header stays inside the 256-token
 * window of all-MiniLM-L6-v2, so no chunk is silently truncated when embedded.
 */
export const DEFAULT_CHUNK_CHARACTERS = 700;
/** The longest trailing sentence carried into the next chunk of the same section. */
const MAX_OVERLAP_CHARACTERS = 200;

/**
 * Header prepended to a chunk before embedding (and reranking), so a "Plot"
 * paragraph is tied to its movie. The stored `content` stays clean for
 * display and citations.
 */
export const chunkContextHeader = (
  title: string,
  year: number | null | undefined,
  section: string,
): string => `${title}${year ? ` (${year})` : ''} — ${section}`;

export const embeddingText = (header: string | undefined, content: string): string =>
  header ? `${header}\n${content}` : content;

const sentences = (text: string): string[] =>
  (text.match(/[^.!?]+(?:[.!?]+["”’)\]]*|$)/gu) ?? [text])
    .map((sentence) => sentence.trim())
    .filter(Boolean);

const hardSplit = (text: string, limit: number): string[] => {
  const pieces: string[] = [];
  for (let start = 0; start < text.length; start += limit)
    pieces.push(text.slice(start, start + limit));

  return pieces;
};

/** A piece of text and the separator that joins it to the previous piece. */
/** Removes leftovers of Wikipedia's HTML: "[ edit ]" links and spaces before punctuation. */
export const cleanSectionText = (text: string): string =>
  text
    .replace(/\[\s*edit\s*\]/giu, '')
    .replace(/[ \t]+([.,;:!?])/gu, '$1')
    .replace(/[ \t]{2,}/gu, ' ')
    .replace(/^[ \t]+|[ \t]+$/gmu, '')
    .replace(/\n{3,}/gu, '\n\n')
    .trim();

type Unit = Readonly<{ text: string; separator: '\n\n' | '\n' | ' ' }>;

const splitSentences = (text: string, limit: number): string[] =>
  sentences(text).flatMap((sentence) =>
    sentence.length <= limit ? [sentence] : hardSplit(sentence, limit),
  );

/**
 * Splits text into units no longer than `limit`: paragraphs, then lines
 * (infobox "key: value" rows), then sentences.
 */
const units = (text: string, limit: number): Unit[] =>
  text
    .split(/\n{2,}/u)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .flatMap((paragraph): Unit[] => {
      if (paragraph.length <= limit) return [{ text: paragraph, separator: '\n\n' }];
      const lines = paragraph
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
      const pieces: Unit[] =
        lines.length > 1
          ? lines.flatMap((line) =>
              splitSentences(line, limit).map((value, index): Unit => ({
                text: value,
                separator: index === 0 ? '\n' : ' ',
              })),
            )
          : splitSentences(paragraph, limit).map((value): Unit => ({
              text: value,
              separator: ' ',
            }));

      return pieces.map((piece, index) =>
        index === 0 ? { ...piece, separator: '\n\n' } : piece,
      );
    });

const lastSentence = (text: string): string =>
  sentences(text.split(/\n{2,}/u).at(-1) ?? '').at(-1) ?? '';

/** Packs a section's text into chunks, repeating one sentence across each boundary. */
export const packSection = (text: string, limit = DEFAULT_CHUNK_CHARACTERS): string[] => {
  const pieces: string[] = [];
  let current = '';
  let fresh = false; // whether `current` holds anything beyond the carried overlap
  for (const unit of units(text, limit)) {
    const { separator } = unit;
    if (
      current &&
      fresh &&
      current.length + separator.length + unit.text.length > limit
    ) {
      pieces.push(current);
      const overlap = lastSentence(current);
      current =
        overlap.length <= MAX_OVERLAP_CHARACTERS &&
        overlap.length + separator.length + unit.text.length <= limit
          ? overlap
          : '';
      fresh = false;
    }
    current = current ? `${current}${separator}${unit.text}` : unit.text;
    fresh = true;
  }
  if (current && fresh) pieces.push(current);

  return pieces;
};

export class ChunkGenerator {
  static generate(
    movie: ChunkSource,
    maxCharacters = DEFAULT_CHUNK_CHARACTERS,
  ): WikipediaChunk[] {
    let chunkIndex = 0;

    return movie.sections.flatMap((section) =>
      packSection(cleanSectionText(section.content), maxCharacters).map((content) => ({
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
          contextHeader: chunkContextHeader(movie.title, movie.releaseYear, section.name),
          infobox: movie.infobox,
        },
      })),
    );
  }
}
