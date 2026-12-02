import type { MovieChunk } from '@/repositories/movieChunks/movieChunk.repository.js';
import { type MovieMatch, MovieMetadataRepository } from '@/repositories/movieMetadata';
import { MovieChunkRepository } from '@/repositories/movieChunks';
import { LocalEmbeddingService } from '@/services/ingestion/localEmbedding.service.js';
import {
  BM25_B,
  BM25_K1,
  CHUNK_FLOOR,
  GLOBAL_CANDIDATES,
  INTRO_CHUNKS,
  KEYWORD_CHECK_CHUNKS,
  KEYWORD_CANDIDATES,
  MAX_MATCHED,
  PER_MOVIE_CANDIDATES,
  PER_MOVIE_KEYWORD_CANDIDATES,
  PINNED_INTRO,
  PRONOUNS,
  REFERENCE_WORDS,
  RELEVANCE_FLOOR,
  RRF_K,
  SECTION_CHUNKS,
  STOP_WORDS,
  TOP_N,
} from './constants.js';

export type RetrievedChunk = Readonly<{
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

export type RetrievalQuery = Readonly<{
  question: string;
  searchText: string;
  requested: readonly MovieMatch[];
  section: string | null;
  previousQuestions: readonly string[];
}>;

export type RetrievalResult = Readonly<{
  chunks: readonly RetrievedChunk[];
  matched: readonly MovieMatch[];
  topSimilarity: number;
  relevant: boolean;
  candidates: number;
  droppedByFloor: number;
}>;

type Chunks = RetrievedChunk[];
type Movies = readonly MovieMatch[];
type Ids = ReadonlySet<string>;
type Scores = Map<RetrievedChunk, number>;
type Search = Readonly<{ embedding: number[]; movies: Movies; words: string[] }>;
type Fetched = Readonly<{ global: Chunks; perMovie: Chunks; keyword: Chunks; intros: Chunks[]; section: Chunks }>;

export class RetrievalService {

  // Runs every chunk query at once: global and per-movie searches by meaning and by keyword,
  // each focus movie's intro, and any requested section.
  private static async fetchChunks(search: Search, query: RetrievalQuery): Promise<Fetched> {

    const { embedding, movies, words } = search;
    const { requested, section } = query;
    const capitalized = section ? section.charAt(0).toUpperCase() + section.slice(1).toLowerCase() : '';
    const sectionNames = section ? [...new Set([section, capitalized])] : [];
    const movieIds = movies.map(({ movieId }) => movieId);
    const keywordIds = words.length ? [undefined, ...movieIds] : [];
    const sectionIds = sectionNames.length ? requested.map(({ movieId }) => movieId) : [];

    const [global, perMovie, keyword, intros, sectionRows] = await Promise.all([
      MovieChunkRepository.searchByEmbedding(embedding, GLOBAL_CANDIDATES),
      Promise.all(movieIds.map((id) => MovieChunkRepository.searchByEmbedding(embedding, PER_MOVIE_CANDIDATES, id))),
      Promise.all(keywordIds.map((id) => {

        const limit = id ? PER_MOVIE_KEYWORD_CANDIDATES : KEYWORD_CANDIDATES;
        const rows = MovieChunkRepository.searchByKeywords(embedding, words, limit, id);

        return rows;

      })),
      Promise.all(movieIds.map((id) => MovieChunkRepository.listByMovie(id, INTRO_CHUNKS))),
      Promise.all(sectionIds.map((id) => MovieChunkRepository.listByMovie(id, SECTION_CHUNKS, sectionNames))),
    ]);

    const fetched: Fetched = {
      global: global.map((row) => RetrievalService.toRetrievedChunk(row)),
      perMovie: perMovie.flat().map((row) => RetrievalService.toRetrievedChunk(row)),
      keyword: keyword.flat().map((row) => RetrievalService.toRetrievedChunk(row)),
      intros: intros.map((rows) => rows.map((row) => RetrievalService.toRetrievedChunk(row))),
      section: sectionRows.flat().map((row) => RetrievalService.toRetrievedChunk(row)),
    };

    return fetched;

  }

  // Keeps one copy of each chunk, the one with the highest similarity score.
  private static bestById(chunks: Chunks): Map<string, RetrievedChunk> {

    const best = new Map<string, RetrievedChunk>();
    for (const chunk of chunks) {

      const kept = best.get(chunk.id);
      if (!kept || kept.score < chunk.score) best.set(chunk.id, chunk);

    }

    return best;

  }

  // Drops chunks that are weak by meaning and have no keyword hit,
  // then sorts the rest with focus-movie chunks first, then by fused score.
  private static rank(query: string, candidates: Chunks, matchedIds: Ids): Chunks {

    const bm25Scores = RetrievalService.bm25(query, candidates);
    const keywordScores: Scores = new Map(candidates.map((chunk, index) => [chunk, bm25Scores[index] ?? 0]));
    const strong = candidates.filter((chunk) => chunk.score >= CHUNK_FLOOR || (keywordScores.get(chunk) ?? 0) > 0);
    const fused = RetrievalService.fusedScores(strong, keywordScores);
    const ranked = [...strong].sort((left, right) => {

      const matchedFirst = Number(matchedIds.has(right.movieId ?? '')) - Number(matchedIds.has(left.movieId ?? ''));
      const higherScore = (fused.get(right) ?? 0) - (fused.get(left) ?? 0);
      const order = matchedFirst || higherScore;

      return order;

    });

    return ranked;

  }

  // Combines keyword rank and meaning rank into one score per chunk (reciprocal rank fusion).
  private static fusedScores(chunks: Chunks, keywordScores: Scores): Scores {

    const byKeyword = chunks
      .filter((chunk) => (keywordScores.get(chunk) ?? 0) > 0)
      .sort((left, right) => (keywordScores.get(right) ?? 0) - (keywordScores.get(left) ?? 0));
    const byMeaning = [...chunks].sort((left, right) => right.score - left.score);

    const fused: Scores = new Map();
    for (const chunk of chunks) {

      const keywordRank = byKeyword.indexOf(chunk);
      const meaningRank = byMeaning.indexOf(chunk);
      const keywordPart = keywordRank < 0 ? 0 : 1 / (RRF_K + keywordRank + 1);
      const meaningPart = 1 / (RRF_K + meaningRank + 1);
      fused.set(chunk, keywordPart + meaningPart);

    }

    return fused;

  }

  // Takes the top N chunks, capping each focus movie so one movie can't fill every slot.
  private static spreadAcrossMovies(ranked: Chunks, matchedIds: Ids): Chunks {

    const perMovieLimit = matchedIds.size > 1 ? Math.ceil(TOP_N / matchedIds.size) : TOP_N;
    const takenPerMovie = new Map<string, number>();
    const top: Chunks = [];
    for (const chunk of ranked) {

      if (top.length >= TOP_N) break;
      const movieId = chunk.movieId ?? '';
      const taken = takenPerMovie.get(movieId) ?? 0;
      if (matchedIds.has(movieId) && taken >= perMovieLimit) continue;
      takenPerMovie.set(movieId, taken + 1);
      top.push(chunk);

    }

    return top;

  }

  // Scores each chunk by how often it uses the query's keywords, giving rare words more weight.
  private static bm25(query: string, chunks: Chunks): number[] {

    const queryWords = new Set(RetrievalService.keywords(query));
    const chunkWords = chunks.map((chunk) => RetrievalService.keywords(`${RetrievalService.heading(chunk)} ${chunk.text}`));
    const averageLength = chunkWords.reduce((sum, words) => sum + words.length, 0) / Math.max(1, chunkWords.length);
    const chunksWithWord = new Map(
      [...queryWords].map((word) => [word, chunkWords.filter((words) => words.includes(word)).length]),
    );

    const scores = chunkWords.map((words) => {

      let score = 0;
      for (const word of queryWords) {

        const count = words.filter((candidate) => candidate === word).length;
        if (!count) continue;
        const containing = chunksWithWord.get(word) ?? 0;
        const rarity = Math.log(1 + (chunkWords.length - containing + 0.5) / (containing + 0.5));
        const lengthPenalty = 1 - BM25_B + (BM25_B * words.length) / averageLength;
        score += (rarity * count * (BM25_K1 + 1)) / (count + BM25_K1 * lengthPenalty);

      }

      return score;

    });

    return scores;

  }

  // Splits text into accent-free, lowercase search words without stop words or plural s.
  private static keywords(text: string): string[] {

    const folded = text.normalize('NFKD').replace(/\p{M}/gu, '').toLocaleLowerCase();
    const words = folded.match(/[\p{L}\p{N}]+/gu) ?? [];
    const meaningful = words.filter((word) => !STOP_WORDS.has(word) && !REFERENCE_WORDS.has(word));
    const singular = meaningful.map((word) => (word.length > 3 && /[^s]s$/u.test(word) ? word.slice(0, -1) : word));

    return singular;

  }

  // Text BM25 reads before a chunk's body: its context header, or the movie title and section.
  private static heading({ metadata, movieTitle, section }: RetrievedChunk): string {

    const contextHeader = metadata?.contextHeader;
    const heading = typeof contextHeader === 'string' ? contextHeader : `${movieTitle ?? ''} ${section ?? ''}`;

    return heading;

  }

  // Turns a database row into the chunk shape the rest of the pipeline uses.
  private static toRetrievedChunk(chunk: MovieChunk): RetrievedChunk {

    const { id, documentId, movieId, title, content, sourceUri, score, metadata } = chunk;
    const { section, movieTitle } = metadata;
    const retrieved: RetrievedChunk = {
      id,
      documentId,
      ...(movieId ? { movieId } : {}),
      movieTitle: typeof movieTitle === 'string' ? movieTitle : title.replace(/\s+\(film\)$/iu, ''),
      score: Math.max(0, Math.min(1, score)),
      source: sourceUri || title,
      ...(typeof section === 'string' && section ? { section } : {}),
      text: content,
      metadata,
    };

    return retrieved;

  }

  // Walks back through earlier questions, newest first, to the most recent one that names a movie.
  private static async lastNamedMovies(questions: readonly string[]): Promise<MovieMatch[]> {

    for (const text of questions) {

      const movies = await MovieMetadataRepository.lookup({ kind: 'match', text });
      if (movies.length) return movies;

    }

    const none: MovieMatch[] = [];

    return none;

  }

  static async retrieve(query: RetrievalQuery): Promise<RetrievalResult> {

    // Find the movies the question is about (or, for a follow-up like "who directed it?",
    // the movies of the previous question, whose titles are then added to the search text) and embed it.
    const { question, searchText, requested, previousQuestions } = query;
    const questionWords = question.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
    const refersBack = questionWords.some((word) => REFERENCE_WORDS.has(word));
    const mayFollowUp = refersBack && !requested.length && previousQuestions.length > 0;
    const titleLookup = MovieMetadataRepository.lookup({ kind: 'match', text: question });
    const previousLookup = mayFollowUp ? RetrievalService.lastNamedMovies(previousQuestions) : [];
    const [namedMovies, previousLookupMovies] = await Promise.all([titleLookup, previousLookup]);
    const previousMovies = namedMovies.length ? [] : previousLookupMovies;
    const allMovies = [...requested, ...namedMovies, ...previousMovies];
    const moviesById = new Map(allMovies.map((movie) => [movie.movieId, movie]));
    const focusMovies = [...moviesById.values()].slice(0, MAX_MATCHED);
    const carriedTitles = previousMovies.map(({ title }) => title).join(' ');
    const embeddedText = carriedTitles ? `${carriedTitles} ${searchText}` : searchText;
    const [queryEmbedding] = await LocalEmbeddingService.embed([embeddedText]);

    if (!queryEmbedding) {

      const noEvidence: RetrievalResult = {
        chunks: [],
        matched: focusMovies,
        topSimilarity: 0,
        relevant: focusMovies.length > 0,
        candidates: 0,
        droppedByFloor: 0,
      };

      return noEvidence;

    }

    // Fetch candidate chunks by meaning and by keyword (leaving out the focus movies' own title words),
    // then pin each movie's intro and any requested section ahead of the rest.
    const movieTitleWords = new Set(focusMovies.flatMap(({ title }) => RetrievalService.keywords(title)));
    const searchWords = RetrievalService.keywords(searchText).filter((word) => !movieTitleWords.has(word));
    const keywordWords = [...new Set(searchWords)];
    const search: Search = { embedding: queryEmbedding, movies: focusMovies, words: keywordWords };
    const fetched = await RetrievalService.fetchChunks(search, query);
    const allChunks = [...fetched.global, ...fetched.perMovie, ...fetched.keyword, ...fetched.intros.flat()];
    const uniqueChunks = RetrievalService.bestById(allChunks);
    const introsPerMovie = focusMovies.length > 2 ? 1 : PINNED_INTRO;
    const pinnedChunks = [...fetched.intros.flatMap((rows) => rows.slice(0, introsPerMovie)), ...fetched.section];
    const pinned = [...new Map(pinnedChunks.map((chunk) => [chunk.id, uniqueChunks.get(chunk.id) ?? chunk])).values()];
    const pinnedIds = new Set(pinned.map(({ id }) => id));
    const unpinnedChunks = [...uniqueChunks.values()].filter(({ id }) => !pinnedIds.has(id));

    // Rank the remaining chunks by keywords and meaning, spread across the focus movies.
    const focusMovieIds = new Set(focusMovies.map(({ movieId }) => movieId));
    const rankedChunks = RetrievalService.rank(keywordWords.join(' '), unpinnedChunks, focusMovieIds);
    const topRankedChunks = RetrievalService.spreadAcrossMovies(rankedChunks, focusMovieIds);

    // Decide relevance and assemble the result. Without a focus movie, evidence counts only when the best match
    // is close enough and shares a real word with the question, and never for "it" with nothing to refer back to.
    const topSimilarity = Math.max(0, ...fetched.global.map(({ score }) => score));
    const bestMatches = fetched.global.slice(0, KEYWORD_CHECK_CHUNKS);
    const matchWords = new Set(bestMatches.flatMap((chunk) => RetrievalService.keywords(`${RetrievalService.heading(chunk)} ${chunk.text}`)));
    const keywordHit = keywordWords.some((word) => matchWords.has(word));
    const danglingPronoun = !previousQuestions.length && questionWords.some((word) => PRONOUNS.has(word));
    const relevantWithoutMovie = topSimilarity >= RELEVANCE_FLOOR && keywordHit && !danglingPronoun;
    const result: RetrievalResult = {
      chunks: [...pinned, ...topRankedChunks],
      matched: focusMovies,
      topSimilarity,
      relevant: focusMovies.length > 0 || relevantWithoutMovie,
      candidates: unpinnedChunks.length + pinned.length,
      droppedByFloor: unpinnedChunks.length - rankedChunks.length,
    };

    return result;

  }

}
