import type { TurnOutcome } from '@/services/chat/turn-outcome.interface.js';
import type { GenerationResult } from '@/services/chat/generation/generation-engine.interface.js';
import type { PromptAssemblyResult, PromptMessage } from '@/services/chat/prompt-assembly/prompt-assembly.interface.js';
import { PipelineTrace } from '@/config/logger';
import { type MovieMatch, MovieMetadataRepository } from '@/repositories/movie-metadata';
import { GroundingService, LLMGenerationEngine, NOT_FOUND, parseRetrieveRequest } from './generation/index.js';
import { extractDbOperation, renderDbResult } from './postprocessing/db-operation.js';
import { CitationMapper, CitationNormalizer, ResponsePostProcessingEngine } from './postprocessing/index.js';
import { QueryPreprocessingService } from './preprocessing/index.js';
import { PromptAssemblyEngine } from './prompt-assembly/index.js';
import { type RetrievalResult, RetrievalService } from './retrieval/retrieval.service.js';

/** Lead-in used when the model's own lead-in for a DB list fails grounding. */
const DB_LEAD = 'Here is what I found in the catalog:';
const FAILED = 'The answer service is temporarily unavailable. Please try again.';
/** Movies whose catalog facts go in the prompt: matched movies first, then the chunks' movies. */
const FACT_MOVIES = 3;
/** Related catalog movies offered as recommendation candidates. */
const RELATED_MOVIES = 6;

export interface ChatPipelineInput {
  query: string;
  /** Earlier messages, oldest first. */
  history: readonly PromptMessage[];
}

/** Runs one stage and writes its trace line (title, icon and the fields picked from its result). */
const traced = async <T>(
  title: string,
  icon: string,
  run: () => T | Promise<T>,
  fields: (result: T) => Record<string, unknown>,
): Promise<T> => {

  const startedAt = performance.now();
  const result = await run();
  PipelineTrace.stage(title, icon, fields(result), startedAt);

  return result;

};

/**
 * One chat turn: message in, answer out. The model decides; everything else
 * assists and verifies (see docs/message-response-cycle.md).
 */
export class ChatPipeline {

  /**
   * The prompt for one turn: when retrieval is relevant, the retrieved chunks,
   * catalog facts (matched movies first, then the chunks' movies) and related
   * movies from the database; always the question and earlier turns.
   */
  static async buildPrompt(
    question: string,
    retrieval: RetrievalResult,
    history: readonly PromptMessage[],
  ): Promise<PromptAssemblyResult> {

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
    const related = (await Promise.all((facts[0]?.related ?? []).slice(0, RELATED_MOVIES).map(({ id }) =>
      MovieMetadataRepository.lookup({ kind: 'node', id, depth: 2 }))))
      .filter((node) => node !== null);

    return PromptAssemblyEngine.assemble({
      question,
      chunks: retrieval.relevant ? retrieval.chunks : [],
      facts,
      related,
      history,
    });

  }

  static async run(input: ChatPipelineInput): Promise<TurnOutcome> {

    const startedAt = performance.now();
    try {

      const { normalizedQuery } = await traced(
        'PREPROCESS',
        '🧹',
        () => QueryPreprocessingService.process(input.query),
        ({ normalizedQuery: normalized }) => ({ normalizedQuery: normalized }),
      );

      let turn = await ChatPipeline.answer(input, normalizedQuery, 'RETRIEVAL');
      // The model decides what it is missing: the right movie for a follow-up
      // (<retrieve movie="…"/>) or a whole section, e.g. the plot for an ending
      // (<retrieve movie="…" section="Plot"/>); fetch it and ask once more.
      const request = parseRetrieveRequest(turn.generation.response);
      const requested = request ? (await MovieMetadataRepository.lookup({ kind: 'match', text: request.movie, year: request.year }))[0] ?? null : null;
      if (
        requested
        && (request?.section || !turn.retrieval.matched.some(({ movieId }) => movieId === requested.movieId))
      )
        turn = await ChatPipeline.answer(
          input,
          normalizedQuery,
          'RETRIEVAL_REQUESTED',
          requested,
          request?.section ?? null,
        );
      const { retrieval, prompt, generation } = turn;

      // A <db> block is the model's catalog lookup; grounding checks only the model's own text.
      const extracted = extractDbOperation(generation.response);
      const grounding = await traced(
        'GROUNDING',
        '🧷',
        () => GroundingService.check(CitationNormalizer.apply(extracted.text), prompt.references),
        ({ grounded, rule }) => ({ grounded, rule }),
      );
      const operation = extracted.operation;
      const dbResult = operation
        ? await traced(
            'DB_OPERATION',
            '🗄️',
            // Comparing named movies ("which is longer, X or Y?"): rank only those movies.
            () =>
              MovieMetadataRepository.lookup({
                kind: 'query',
                operation,
                movieIds:
                  retrieval.matched.length > 1 && operation.op !== 'filmography' && operation.op !== 'related'
                    ? retrieval.matched.map(({ movieId }) => movieId)
                    : [],
              }),
            ({ rows, count }) => ({ op: operation.op, rows: rows.length, count }),
          )
        : null;

      // An invalid lookup is ignored: the model's own (grounded) text stands.
      const lead = grounding.grounded && grounding.answer !== NOT_FOUND ? grounding.answer : DB_LEAD;
      const answer = operation && dbResult ? `${lead}\n${renderDbResult(operation, dbResult)}` : grounding.answer;
      const { message: cleaned } = ResponsePostProcessingEngine.process({
        generation: { ...generation, response: answer },
      });
      const { message, cited } = CitationMapper.apply(cleaned, prompt.references);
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
      PipelineTrace.stage(
        'RESPONSE',
        '📤',
        { totalRequestTimeMs: Math.round((performance.now() - startedAt) * 100) / 100 },
        performance.now(),
      );
      const emptyLookup = operation !== null && operation.op !== 'count' && !dbResult?.rows.length;

      return {
        status: message === NOT_FOUND || emptyLookup ? 'INSUFFICIENT_EVIDENCE' : 'SUCCESS',
        answer: message,
        sources,
        metadata: {
          matchedMovies: retrieval.matched.map(({ title, year }) => ({ title, year })),
          ...(request
            ? {
                retrieveRequest: request,
                retrieveRequestResolved: requested?.title ?? null,
              }
            : {}),
          relevant: retrieval.relevant,
          topSimilarity: retrieval.topSimilarity,
          retrievedChunks: retrieval.chunks.length,
          grounded: grounding.grounded,
          groundingRule: grounding.rule,
          ...(operation ? { dbOperation: operation, dbRows: dbResult?.rows.length ?? 0 } : {}),
          ...(extracted.invalid ? { dbOperationInvalid: true } : {}),
        },
        generation,
      };

    } catch (error) {

      PipelineTrace.failure('PIPELINE', error, startedAt);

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
    input: ChatPipelineInput,
    normalizedQuery: string,
    stage: 'RETRIEVAL' | 'RETRIEVAL_REQUESTED',
    requested?: MovieMatch,
    section: string | null = null,
  ): Promise<{
    retrieval: RetrievalResult;
    prompt: PromptAssemblyResult;
    generation: GenerationResult;
  }> {

    const retrieval = await traced(
      stage,
      '🔍',
      () =>
        RetrievalService.retrieve(
          input.query,
          requested ? `${requested.title} ${normalizedQuery}` : normalizedQuery,
          requested ? [requested] : [],
          section,
        ),
      ({ matched, candidates, chunks, topSimilarity, relevant }) => ({
        matchedMovies: matched.map(({ title, year }) => `${title} (${year ?? '?'})`),
        candidates,
        retrievedChunks: chunks.length,
        topSimilarity,
        relevant,
      }),
    );
    const prompt = await traced(
      'PROMPT',
      '🤖',
      () => ChatPipeline.buildPrompt(input.query, retrieval, input.history),
      ({ references, history, estimatedTokens }) => ({
        references: references.length,
        historyMessages: history.length,
        estimatedTokens,
      }),
    );
    const generation = await traced(
      'GENERATION',
      '💡',
      () => LLMGenerationEngine.generate(prompt, { temperature: 0 }),
      ({ provider, model }) => ({ llmProvider: provider, model }),
    );

    return { retrieval, prompt, generation };

  }

}
