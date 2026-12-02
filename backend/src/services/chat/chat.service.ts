import { logger } from '@/config/logger';
import type { MovieChunk } from '@/repositories/movieChunks/movieChunk.repository.js';
import { type MovieMatch, MovieMetadataRepository } from '@/repositories/movieMetadata';
import { type Generation, GenerationService } from './4Generation/index.js';
import { PostprocessingService } from './5Postprocessing/index.js';
import { QueryNormalizer } from './1Preprocessing/index.js';
import { type Message, type Prompt, PromptAssemblyEngine } from './3PromptAssembly/index.js';
import { type RetrievalResult, RetrievalService } from './2Retrieval/retrieval.service.js';

/** Lead-in used when the model's own lead-in for a DB list fails grounding. */
const DB_LEAD = 'Here is what I found in the catalog:';
const DB_FAILED = 'I couldn\'t run that lookup on the catalog. Could you rephrase the question?';
const FAILED = 'The answer service is temporarily unavailable. Please try again.';
const NOT_FOUND = 'I couldn\'t find that in the knowledge base.';
const CITATION = /\[(F?\d+)\]/gu;
const RETRIEVE_TAG = /<retrieve\b([^>]*?)\/?>/iu;
const FACT_LIKE = /\d|"[^"\n]{2,80}"|“[^”\n]{2,80}”|\*\*[^*\n]{2,80}\*\*/u;
/** How many times one turn may fetch more information the model asked for with <retrieve>. */
const RETRIEVE_ROUNDS = 3;
/** How many times a <db> lookup the catalog can't run goes back to the model for a corrected one. */
const DB_RETRIES = 1;
/** Movies whose catalog facts go in the prompt: matched movies first, then the chunks' movies. */
const FACT_MOVIES = 3;

type Grounding = Readonly<{ answer: string; grounded: boolean }>;
type Refs = readonly Readonly<{ ref: string }>[];
type RetrieveRequest = Readonly<{ movie: string; year: number | null; section: string | null }>;

export interface ChatInput {
  query: string;
  /** Earlier messages, oldest first. */
  history: readonly Message[];
}

/** The result of one chat turn, sent as the `/api/chat` response. */
export interface TurnOutcome {
  status: 'SUCCESS' | 'INSUFFICIENT_EVIDENCE' | 'GENERATION_FAILURE';
  answer: string;
  /** Cited sources: retrieved chunks, catalog facts and DB lookup rows. */
  sources: MovieChunk[];
  /** What the turn did (matched movies, retrieval, grounding, lookups). */
  metadata: Record<string, unknown>;
  generation?: Generation;
  error?: string;
}

/**
 * One chat turn: message in, answer out. The model decides; everything else
 * assists and verifies (see docs/pipeline/message-response-cycle.md).
 */
export class ChatService {

  /**
   * The prompt for one turn: when retrieval is relevant, the retrieved chunks and
   * catalog facts (matched movies first, then the chunks' movies); always the question and earlier turns.
   */
  static async buildPrompt(
    question: string,
    retrieval: RetrievalResult,
    history: readonly Message[],
  ): Promise<Prompt> {

    const movieIds = retrieval.relevant
      ? [
          ...new Set([
            ...retrieval.matched.map(({ movieId }) => movieId),
            ...retrieval.chunks.flatMap(({ movieId }) => (movieId ? [movieId] : [])),
          ]),
        ].slice(0, FACT_MOVIES)
      : [];
    const facts = (await Promise.all(movieIds.map((id) =>
      MovieMetadataRepository.lookup({ kind: 'node', id: `movie:${id}`, depth: 2 }))))
      .filter((node) => node !== null);

    return PromptAssemblyEngine.assemble({
      question,
      chunks: retrieval.relevant ? retrieval.chunks : [],
      facts,
      history,
    });

  }

  static async run(input: ChatInput): Promise<TurnOutcome> {

    try {

      const normalizedQuery = QueryNormalizer.normalize(input.query);
      let turn = await ChatService.answer(input, normalizedQuery);
      // The model is the decision layer: while it asks for something it is missing (the right movie for a
      // follow-up, <retrieve movie="…"/>, or a whole section, <retrieve movie="…" section="Plot"/>), fetch it
      // and ask again, up to RETRIEVE_ROUNDS times; a repeated or unresolvable request ends the loop.
      const retrieveRequests: Array<RetrieveRequest & { resolved: string | null }> = [];
      for (let round = 0; round < RETRIEVE_ROUNDS; round++) {

        const request = ChatService.retrieveRequest(turn.generation.text);
        if (!request) break;
        const repeated = retrieveRequests.some(({ movie, year, section }) =>
          movie.toLowerCase() === request.movie.toLowerCase() && year === request.year && section === request.section);
        if (repeated) break;
        const [requested] = await MovieMetadataRepository.lookup({ kind: 'match', text: request.movie, year: request.year });
        retrieveRequests.push({ ...request, resolved: requested?.title ?? null });
        if (!requested) break;
        const alreadyMatched = turn.retrieval.matched.some(({ movieId }) => movieId === requested.movieId);
        if (alreadyMatched && !request.section) break;
        turn = await ChatService.answer(input, normalizedQuery, requested, request.section);

      }

      const { retrieval, prompt } = turn;
      let { generation } = turn;

      // A <db> block is the model's catalog lookup; grounding checks only the model's own text.
      // A lookup the catalog can't run goes back to the model with the reason (field, what it sent, what is allowed)
      // for a corrected one, up to DB_RETRIES times, as tool-use APIs do with a failed tool call.
      let parsed = PostprocessingService.parse(generation.text);
      const dbErrors: string[] = [];
      for (let retry = 0; parsed.invalid && retry < DB_RETRIES; retry++) {

        dbErrors.push(parsed.error ?? 'invalid lookup');
        generation = await GenerationService.reply({
          ...prompt,
          history: [...prompt.history, { role: 'user', content: prompt.userPrompt }, { role: 'assistant', content: generation.text }],
          userPrompt: `That <db> lookup could not run: ${parsed.error}. Reply again with a corrected <db> block, `
            + 'or answer without one if the lookup cannot express the question.',
        });
        parsed = PostprocessingService.parse(generation.text);

      }
      const grounding = ChatService.ground(parsed.text, prompt.references);
      const operation = parsed.operation;
      const dbResult = operation
        // Comparing named movies ("which is longer, X or Y?"): rank only those movies.
        ? await MovieMetadataRepository.lookup({
            kind: 'query',
            operation,
            // Without named titles in the lookup, the movies the question names are the ones compared.
            movieIds:
              retrieval.matched.length > 1 && !operation.where.title && operation.op !== 'filmography' && operation.op !== 'related'
                ? retrieval.matched.map(({ movieId }) => movieId)
                : [],
          })
        : null;

      // A lookup still invalid after the retries is dropped. The model's own text stands, unless it is only the
      // lead-in to the list that never came ("Films with both of them:").
      const lead = grounding.grounded && grounding.answer !== NOT_FOUND ? grounding.answer : DB_LEAD;
      const dangling = parsed.invalid && (!parsed.text.trim() || /:\s*$/u.test(parsed.text));
      const answer = operation && dbResult
        ? `${lead}\n${PostprocessingService.listRows(operation, dbResult)}`
        : dangling ? DB_FAILED : grounding.answer;
      const { message, cited } = PostprocessingService.finish(answer, prompt.references);
      const sources = [
        ...cited.map((reference) => ({
          id: reference.kind === 'chunk' ? reference.id : `catalog:${reference.id}`,
          documentId: reference.id,
          title: reference.section ? `${reference.movieTitle} — ${reference.section}` : reference.movieTitle,
          content: reference.text,
          sourceUri: reference.sourceUri,
          score: 1,
          metadata: { kind: reference.kind, movieTitle: reference.movieTitle },
        })),
        ...(dbResult?.rows ?? []).map((row) => ({
          id: `catalog:${row.movieId}`,
          documentId: row.movieId,
          title: row.title,
          content: '',
          sourceUri: row.wikipediaUrl,
          score: 1,
          metadata: { kind: 'catalog-query', movieTitle: row.title },
        })),
      ];
      const emptyLookup = operation !== null && operation.op !== 'count' && !dbResult?.rows.length;

      return {
        status: message === NOT_FOUND || message === DB_FAILED || emptyLookup ? 'INSUFFICIENT_EVIDENCE' : 'SUCCESS',
        answer: message,
        sources,
        metadata: {
          matchedMovies: retrieval.matched.map(({ title, year }) => ({ title, year })),
          ...(retrieveRequests.length ? { retrieveRequests } : {}),
          relevant: retrieval.relevant,
          topSimilarity: retrieval.topSimilarity,
          retrievedChunks: retrieval.chunks.length,
          droppedByFloor: retrieval.droppedByFloor,
          grounded: grounding.grounded,
          ...(operation ? { dbOperation: operation, dbRows: dbResult?.rows.length ?? 0 } : {}),
          ...(dbErrors.length ? { dbErrors } : {}),
          ...(parsed.invalid ? { dbOperationInvalid: true } : {}),
        },
        generation,
      };

    } catch (error) {

      logger.error({ error }, 'Chat turn failed');

      return {
        status: 'GENERATION_FAILURE',
        answer: FAILED,
        sources: [],
        metadata: {},
        error: error instanceof Error ? error.message : String(error),
      };

    }

  }

  /** Retrieve (optionally for a movie or section the model asked for), build the prompt, call the model. */
  private static async answer(
    input: ChatInput,
    normalizedQuery: string,
    requested?: MovieMatch,
    section: string | null = null,
  ): Promise<{
    retrieval: RetrievalResult;
    prompt: Prompt;
    generation: Generation;
  }> {

    const userMessages = input.history.filter(({ role }) => role === 'user');
    const previousQuestions = userMessages.map(({ content }) => content).reverse();
    const retrieval = await RetrievalService.retrieve({
      question: input.query,
      searchText: requested ? `${requested.title} ${normalizedQuery}` : normalizedQuery,
      requested: requested ? [requested] : [],
      section,
      previousQuestions,
    });
    const prompt = await ChatService.buildPrompt(input.query, retrieval, input.history);
    const generation = await GenerationService.reply(prompt);

    return { retrieval, prompt, generation };

  }

  private static ground(reply: string, references: Refs): Grounding {

    const known = new Set(references.map(({ ref }) => ref));
    const answer = reply.trim();
    const citesEvidence = [...answer.matchAll(CITATION)].some(([, ref]) => known.has(ref ?? ''));
    const uncitedFacts = known.size > 0 && !citesEvidence && FACT_LIKE.test(answer);
    const grounding: Grounding = uncitedFacts
      ? { answer: NOT_FOUND, grounded: false }
      : { answer: answer || NOT_FOUND, grounded: true };

    return grounding;

  }

  private static retrieveRequest(reply: string): RetrieveRequest | null {

    const attributes = RETRIEVE_TAG.exec(reply)?.[1] ?? '';
    const movie = /movie\s*=\s*"([^"]{1,120})"/iu.exec(attributes)?.[1]?.trim();
    const year = /year\s*=\s*"?(\d{4})"?/iu.exec(attributes)?.[1];
    const section = /section\s*=\s*"([^"]{1,60})"/iu.exec(attributes)?.[1]?.trim();
    const request = movie ? { movie, year: year ? Number(year) : null, section: section || null } : null;

    return request;

  }

}
