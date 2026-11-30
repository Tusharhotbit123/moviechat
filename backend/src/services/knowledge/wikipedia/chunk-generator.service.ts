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
 * A trailing chunk shorter than this is merged into the one before it. The
 * merged chunk can exceed the limit by at most this much (~30 tokens), which
 * still fits the embedding window.
 */
export const MIN_CHUNK_CHARACTERS = 120;

/** Reference lists, navigation and the table of contents: no facts about the movie, only noise for retrieval. */
export const EXCLUDED_SECTIONS =
  /^(?:contents|citations?|references?|notes?|footnotes?|explanatory notes|works cited|external links|further reading|bibliography|sources|see also)$/iu;

/** Infobox fields that describe the poster or page layout, not the movie. */
const EXCLUDED_INFOBOX_FIELDS =
  /^(?:name|image|image[_ ]size|image[_ ]upright|alt|caption|border|italic[_ ]title|module|embed|qid)$/iu;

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

/**
 * Sentences end at . ! or ? followed by whitespace, so decimals ("$312.9")
 * and file names ("poster.jpg") stay whole.
 */
const sentences = (text: string): string[] =>
  text
    .split(/(?<=[.!?]["”’)\]]*)\s+/u)
    .map((sentence) => sentence.trim())
    .filter(Boolean);

const hardSplit = (text: string, limit: number): string[] => {
  const pieces: string[] = [];
  for (let start = 0; start < text.length; start += limit)
    pieces.push(text.slice(start, start + limit));

  return pieces;
};

/** Photo captions ("( L to R ) Christian Bale (pictured in 2019), …") mixed into section text. */
const CAPTION_LINE =
  /^\(?\s*(?:l to r|left to right|from left to right)\b|\(pictured\b/iu;

/**
 * Removes leftovers of Wikipedia's HTML and of earlier chunking: "[ edit ]"
 * and "[ edit | edit source ]" links (a heading-only section becomes empty, so
 * it makes no chunk), spaces before punctuation, photo captions, and decimals or file
 * names that an older sentence splitter broke apart ("$312. 9 million").
 */
export const cleanSectionText = (text: string): string =>
  text
    .split('\n')
    .filter((line) => !CAPTION_LINE.test(line))
    .join('\n')
    .replace(/\[\s*edit(?:\s*\|\s*edit source)?\s*\]/giu, '')
    .replace(/[ \t]+([.,;:!?])/gu, '$1')
    .replace(/(\d)\.\s+(\d+(?:\s*(?:million|billion|percent|%)))/giu, '$1.$2')
    .replace(/\.\s+(jpe?g|png|svg|gif|webp|tiff?)\b/giu, '.$1')
    .replace(/[ \t]{2,}/gu, ' ')
    .replace(/^[ \t]+|[ \t]+$/gmu, '')
    .replace(/\n{3,}/gu, '\n\n')
    .trim();

/** Strips wiki template remnants ("{{Plainlist|", "}}") and flattens bullet lists to "a, b, c". */
const infoboxValue = (value: string): string =>
  value
    .replace(/\{\{[^{}|]*\|/gu, '')
    .replace(/\{\{[^{}]*\}\}|\}\}/gu, '')
    .split('\n')
    .map((line) => line.replace(/^\s*[*•]\s*/u, '').trim())
    .filter(Boolean)
    .join(', ')
    .replace(/(\d)\.\s+(\d)/gu, '$1.$2')
    .replace(/\s{2,}/gu, ' ')
    .trim();

/** The infobox as "field: value" lines, without poster, layout or template noise. */
export const infoboxText = (infobox: Readonly<Record<string, string>>): string =>
  Object.entries(infobox)
    .filter(([key]) => !EXCLUDED_INFOBOX_FIELDS.test(key.trim()))
    .map(([key, value]) => [key.replace(/_/gu, ' ').trim(), infoboxValue(value)])
    .filter(([key, value]) => key && value)
    .map(([key, value]) => `${key}: ${value}`)
    .join('\n');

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
  let carried = ''; // the overlap `current` started with
  let tailSeparator: Unit['separator'] = ' '; // how the first new unit joins what came before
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
      carried = current;
      fresh = false;
    }
    if (!fresh) tailSeparator = separator;
    current = current ? `${current}${separator}${unit.text}` : unit.text;
    fresh = true;
  }

  if (current && fresh) {
    // A short tail ("…, and his daughter, respectively.") carries little on
    // its own; append its new text to the previous chunk instead, keeping its
    // line or paragraph break.
    const tail = current.slice(carried.length).replace(/^\s+/u, '');
    const previous = pieces.at(-1);
    const merged = previous ? `${previous}${tailSeparator}${tail}` : '';
    if (
      previous &&
      tail.length < MIN_CHUNK_CHARACTERS &&
      merged.length <= limit + MIN_CHUNK_CHARACTERS
    )
      pieces[pieces.length - 1] = merged;
    else pieces.push(current);
  }

  return pieces;
};

/**
 * Removes the sentence each chunk repeats from the one before it, so a
 * section can be rebuilt from its stored chunks without duplicating text.
 */
export const joinChunks = (chunks: readonly string[]): string =>
  chunks.reduce((joined, chunk) => {
    if (!joined) return chunk;
    let overlap = 0;
    const longest = Math.min(chunk.length, joined.length, MAX_OVERLAP_CHARACTERS + 60);
    for (let size = longest; size >= 20; size--)
      if (joined.endsWith(chunk.slice(0, size))) {
        overlap = size;
        break;
      }
    const rest = chunk.slice(overlap).replace(/^\s+/u, '');

    return rest ? `${joined}${overlap ? ' ' : '\n\n'}${rest}` : joined;
  }, '');

export class ChunkGenerator {
  static generate(
    movie: ChunkSource,
    maxCharacters = DEFAULT_CHUNK_CHARACTERS,
  ): WikipediaChunk[] {
    let chunkIndex = 0;
    const infobox = infoboxText(movie.infobox);
    // The infobox section is always rebuilt from the structured fields, so a
    // stored "Infobox" section (from older chunking) is replaced, not reused.
    const sections = [
      ...(infobox ? [{ name: 'Infobox', order: 0, content: infobox }] : []),
      ...movie.sections.filter(
        ({ name }) => name !== 'Infobox' && !EXCLUDED_SECTIONS.test(name.trim()),
      ),
    ];

    return sections.flatMap((section) =>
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
