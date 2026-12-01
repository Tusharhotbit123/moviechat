import type { MovieChunk } from '@/repositories/movieChunks/movieChunk.repository.js';
import { type MovieMatch, MovieMetadataRepository } from '@/repositories/movieMetadata';
import { MovieChunkRepository } from '@/repositories/movieChunks';
import { LocalEmbeddingService } from '@/services/ingestion/localEmbedding.service.js';

/** A retrieved chunk as the pipeline uses it: text, where it came from, and its movie. */
export type CompactRetrievedChunk = Readonly<{
  id: string;
  documentId?: string;
  movieId?: string;
  movieTitle?: string;
  score: number;
  source: string;
  section?: string;
  text: string;
  metadata?: Record<string, unknown>;
}>;

/** Words that carry no meaning for matching: function words and generic movie words. */
export const STOP_WORDS: ReadonlySet<string> = new Set([
  'a',
  'about',
  'after',
  'all',
  'also',
  'am',
  'an',
  'and',
  'any',
  'are',
  'as',
  'at',
  'be',
  'been',
  'before',
  'but',
  'by',
  'can',
  'could',
  'describe',
  'did',
  'do',
  'does',
  'explain',
  'film',
  'films',
  'for',
  'from',
  'get',
  'give',
  'had',
  'has',
  'have',
  'he',
  'her',
  'him',
  'his',
  'how',
  'i',
  'if',
  'in',
  'into',
  'is',
  'it',
  'its',
  'just',
  'know',
  'like',
  'many',
  'me',
  'more',
  'most',
  'movie',
  'movies',
  'much',
  'my',
  'of',
  'on',
  'one',
  'or',
  'other',
  'please',
  'recommend',
  'she',
  'show',
  'so',
  'some',
  'tell',
  'than',
  'that',
  'the',
  'their',
  'them',
  'then',
  'there',
  'these',
  'they',
  'this',
  'those',
  'to',
  'was',
  'we',
  'were',
  'what',
  'when',
  'where',
  'which',
  'who',
  'whom',
  'why',
  'will',
  'with',
  'would',
  'you',
  'your',
]);

/**
 * Retrieval: semantic search + entity match for candidates, BM25 to rerank.
 * No other models: MiniLM embeddings only.
 *
 *  1. Entity match: movies named in the question (titles from the database).
 *  2. Candidates: the nearest chunks overall, plus each matched movie's
 *     nearest chunks and its first chunks (infobox, lead).
 *  3. Rerank: BM25 over the candidates, on each chunk's header ("Title (Year)
 *     — Section") plus its text, fused with the semantic rank; chunks of
 *     matched movies are boosted ahead of other movies' (never filtered out).
 *  4. Pinned ahead of the ranked chunks: each matched movie's infobox and
 *     opening summary (they embed poorly and never name the question's
 *     words, yet answer summaries, comparisons and credits), and the whole
 *     section the answer model asked for (a plot never repeats the title, so
 *     ranking can't find it).
 */

const GLOBAL_CANDIDATES = 24;
const PER_MOVIE_CANDIDATES = 32;
/** A matched movie's first chunks (infobox, lead summary) are always candidates. */
const LEAD_CHUNKS = 4;
/** How many of those are pinned into the evidence: infobox + first lead chunk (1 each when 3 movies matched). */
const PINNED_LEAD = 2;
/** Most chunks of a requested section (a long plot is ~8). */
const SECTION_CHUNKS = 12;
const TOP_N = 8;
/** Best semantic score below which an unmatched question is not about the catalog. */
const RELEVANCE_FLOOR = 0.32;
const K1 = 1.2;
const B = 0.75;
/** Reciprocal-rank-fusion constant: how much the top ranks dominate. */
const RRF_K = 60;

export type RetrievalResult = Readonly<{
  chunks: readonly CompactRetrievedChunk[];
  matched: readonly MovieMatch[];
  topSimilarity: number;
  relevant: boolean;
  candidates: number;
}>;

/** Words that refer back ("it", "the other one") rather than name anything; they match titles like "It". */
const REFERENCE_WORDS = new Set([
  'it',
  'its',
  'he',
  'him',
  'his',
  'she',
  'her',
  'hers',
  'they',
  'them',
  'their',
  'this',
  'that',
  'these',
  'those',
  'one',
  'ones',
  'other',
  'first',
  'second',
  'former',
  'latter',
]);

/** Light plural stemming: "sets" → "set", "themes" → "theme" (not "ss" words like "boss"). */
const stem = (term: string): string =>
  term.length > 3 && term.endsWith('s') && !term.endsWith('ss') ? term.slice(0, -1) : term;

/** Keyword terms, lowercased and accent-folded on both sides ("Amélie" and "amelie" match). */
export const terms = (text: string): string[] =>
  (text.normalize('NFKD').replace(/\p{M}/gu, '').toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
    .filter((term) => !STOP_WORDS.has(term) && !REFERENCE_WORDS.has(term))
    .map(stem);

const header = (chunk: CompactRetrievedChunk): string => {

  const value = chunk.metadata?.contextHeader;

  return typeof value === 'string' ? value : `${chunk.movieTitle ?? ''} ${chunk.section ?? ''}`;

};

const compact = (chunk: MovieChunk): CompactRetrievedChunk => {

  const { metadata } = chunk;
  const section = typeof metadata.section === 'string' ? metadata.section : undefined;
  const movieTitle
    = typeof metadata.movieTitle === 'string' ? metadata.movieTitle : chunk.title.replace(/\s+\(film\)$/iu, '');

  return {
    id: chunk.id,
    documentId: chunk.documentId,
    ...(chunk.movieId ? { movieId: chunk.movieId } : {}),
    movieTitle,
    score: Math.max(0, Math.min(1, chunk.score)),
    source: chunk.sourceUri || chunk.title,
    ...(section ? { section } : {}),
    text: chunk.content,
    metadata: chunk.metadata,
  };

};

/** BM25 scores of each chunk for the query, with IDF taken over the candidate pool. */
export const bm25 = (query: string, chunks: readonly CompactRetrievedChunk[]): number[] => {

  const queryTerms = [...new Set(terms(query))];
  const docs = chunks.map((chunk) => terms(`${header(chunk)} ${chunk.text}`));
  const average = docs.reduce((sum, doc) => sum + doc.length, 0) / Math.max(1, docs.length);
  const frequency = new Map(queryTerms.map((term) => [term, docs.filter((doc) => doc.includes(term)).length]));

  return docs.map((doc) =>
    queryTerms.reduce((score, term) => {

      const tf = doc.filter((word) => word === term).length;
      if (!tf) return score;
      const df = frequency.get(term) ?? 0;
      const idf = Math.log(1 + (docs.length - df + 0.5) / (df + 0.5));

      return score + (idf * tf * (K1 + 1)) / (tf + K1 * (1 - B + (B * doc.length) / average));

    }, 0));

};

/**
 * Candidates ordered by BM25 and semantic score together (reciprocal rank
 * fusion; a chunk with no keyword hit gets no BM25 credit), matched movies
 * first, top N, each matched movie capped when several matched.
 */
export const rerank = (
  query: string,
  candidates: readonly CompactRetrievedChunk[],
  matchedIds: readonly string[],
  topN = TOP_N,
): CompactRetrievedChunk[] => {

  const scores = bm25(query, candidates);
  const byKeyword = candidates
    .map((chunk, index) => ({ chunk, score: scores[index] ?? 0 }))
    .filter(({ score }) => score > 0)
    .sort((left, right) => right.score - left.score)
    .map(({ chunk }) => chunk);
  const bySemantic = [...candidates].sort((left, right) => right.score - left.score);
  const fused = new Map(candidates.map((chunk) => [chunk, 0]));
  for (const ranking of [byKeyword, bySemantic])
    ranking.forEach((chunk, rank) => fused.set(chunk, (fused.get(chunk) ?? 0) + 1 / (RRF_K + rank + 1)));
  const matched = (chunk: CompactRetrievedChunk) => (matchedIds.includes(chunk.movieId ?? '') ? 1 : 0);
  const ordered = [...candidates].sort(
    (left, right) => matched(right) - matched(left) || (fused.get(right) ?? 0) - (fused.get(left) ?? 0),
  );
  const cap = matchedIds.length > 1 ? Math.ceil(topN / matchedIds.length) : topN;
  const taken = new Map<string, number>();
  const selected: CompactRetrievedChunk[] = [];
  for (const chunk of ordered) {

    if (selected.length >= topN) break;
    const movie = chunk.movieId ?? '';
    if (matchedIds.includes(movie) && (taken.get(movie) ?? 0) >= cap) continue;
    taken.set(movie, (taken.get(movie) ?? 0) + 1);
    selected.push(chunk);

  }

  return selected;

};

export class RetrievalService {

  /**
   * @param question the user's message as typed (entity match uses its capitals)
   * @param searchText the normalized message, used for embedding and BM25
   * @param requested movies the answer model asked for (a follow-up's "it"); matched ahead of the question's own
   * @param section a section of the requested movies the model asked for in full ("Plot")
   */
  static async retrieve(
    question: string,
    searchText = question,
    requested: readonly MovieMatch[] = [],
    section: string | null = null,
  ): Promise<RetrievalResult> {

    const [found, [embedding]] = await Promise.all([
      MovieMetadataRepository.lookup({ kind: 'match', text: question }),
      LocalEmbeddingService.embed([searchText]),
    ]);
    const matched = [...new Map([...requested, ...found].map((movie) => [movie.movieId, movie])).values()].slice(0, 3);
    if (!embedding)
      return {
        chunks: [],
        matched,
        topSimilarity: 0,
        relevant: matched.length > 0,
        candidates: 0,
      };

    const sectionNames = section
      ? [...new Set([section, section.charAt(0).toUpperCase() + section.slice(1).toLowerCase()])]
      : [];
    const [requestedSection, global, ...scoped] = await Promise.all([
      sectionNames.length
        ? Promise.all(
            requested.map(({ movieId }) => MovieChunkRepository.listByMovie(movieId, SECTION_CHUNKS, sectionNames)),
          ).then((rows) => rows.flat())
        : Promise.resolve([]),
      MovieChunkRepository.searchByEmbedding(embedding, GLOBAL_CANDIDATES),
      ...matched.flatMap(({ movieId }) => [
        MovieChunkRepository.searchByEmbedding(embedding, PER_MOVIE_CANDIDATES, movieId),
        // Infobox and lead (first chunks); their score is 0, so ranking alone won't pick them.
        MovieChunkRepository.listByMovie(movieId, LEAD_CHUNKS),
      ]),
    ]);
    const pool = new Map<string, CompactRetrievedChunk>();
    for (const chunk of [global ?? [], ...scoped].flat().map(compact))
      if ((pool.get(chunk.id)?.score ?? -1) < chunk.score) pool.set(chunk.id, chunk);
    const perMovie = matched.length > 2 ? 1 : PINNED_LEAD;
    // scoped = [semantic, lead] per matched movie; the lead rows come in chunk order.
    const leads = scoped.filter((_, index) => index % 2 === 1);
    const pinned = [
      ...new Map(
        [...leads.flatMap((rows) => rows.slice(0, perMovie)), ...requestedSection]
          .map(compact)
          .map((chunk) => [chunk.id, pool.get(chunk.id) ?? chunk]),
      ).values(),
    ];
    const candidates = [...pool.values()].filter(({ id }) => !pinned.some((chunk) => chunk.id === id));
    const topSimilarity = (global ?? []).reduce((best, { score }) => Math.max(best, score), 0);

    // Every matched-movie chunk is already boosted, so the movie's own title
    // words only reward chunks that repeat it ("Dangal grossed…"); rank on the rest.
    const titleTerms = new Set(matched.flatMap(({ title }) => terms(title)));
    const keywordQuery = terms(searchText)
      .filter((term) => !titleTerms.has(term))
      .join(' ');

    return {
      chunks: [
        ...pinned,
        ...rerank(
          keywordQuery,
          candidates,
          matched.map(({ movieId }) => movieId),
        ),
      ],
      matched,
      topSimilarity,
      relevant: matched.length > 0 || topSimilarity >= RELEVANCE_FLOOR,
      candidates: candidates.length + pinned.length,
    };

  }

}
