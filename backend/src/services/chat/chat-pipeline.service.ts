import type { TurnOutcome, TurnOutcomeStatus } from '@/interfaces/chat';
import type { ExecutionResult } from '@/interfaces/execution';
import type { GenerationResult } from '@/interfaces/generation';
import type { PromptAssemblyResult, PromptMessage } from '@/interfaces/prompt';
import { logger, PipelineTrace } from '@/logger';
import {
  CatalogQueryRepository,
  MovieFactsRepository,
  type MovieMatch,
  MovieMatchRepository,
} from '@/repositories/catalog';
import {
  GroundingService,
  LLMGenerationEngine,
  NOT_FOUND,
  parseRetrieveRequest,
} from './generation/index.js';
import {
  CitationMapper,
  CitationNormalizer,
  ResponsePostProcessingEngine,
} from './postprocessing/index.js';
import {
  type DbResult,
  extractDbOperation,
  renderDbResult,
} from './postprocessing/db-operation.js';
import { QueryPreprocessingService } from './preprocessing/index.js';
import { PromptAssemblyEngine } from './prompt-assembly/index.js';
import { type RetrievalResult, RetrievalService } from './retrieval/retrieval.service.js';

/** Lead-in used when the model's own lead-in for a DB list fails grounding. */
const DB_LEAD = 'Here is what I found in the catalog:';
const GENERATION_FAILED =
  'I found relevant information, but the answer service is temporarily unavailable. Please try again.';
/** Movies whose catalog facts go in the prompt: matched movies first, then the movies of the chunks. */
const FACT_MOVIES = 3;
/** Related catalog movies offered as recommendation candidates. */
const RELATED_MOVIES = 6;

export interface ChatPipelineInput {
  query: string;
  history: Array<{ role: string; content: string }>;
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
    const [facts, related] = await Promise.all([
      MovieFactsRepository.facts(movieIds),
      MovieFactsRepository.related(movieIds.slice(0, 1), RELATED_MOVIES),
    ]);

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
    const canonical = await traced(
      'PREPROCESS',
      '🧹',
      () => QueryPreprocessingService.process(input.query),
      ({ originalQuery }) => ({ canonicalQuery: originalQuery }),
    );

    const finish = (
      status: TurnOutcomeStatus,
      options: Readonly<{
        answer?: string;
        execution?: ExecutionResult | null;
        error?: unknown;
        generation?: GenerationResult;
      }> = {},
    ): TurnOutcome => {
      const execution = options.execution ?? null;
      logger.info(
        {
          status,
          grounded: execution?.metadata.grounded ?? null,
          retrievedChunks: execution?.metadata.retrievedChunks ?? 0,
          citedSources: execution?.documents.length ?? 0,
        },
        'MovieChat turn completed',
      );

      return {
        status,
        query: input.query,
        answer: options.answer ?? NOT_FOUND,
        sources: execution?.documents ?? [],
        execution,
        ...(options.generation ? { generation: options.generation } : {}),
        ...(options.error
          ? {
              error:
                options.error instanceof Error
                  ? options.error.message
                  : String(options.error),
            }
          : {}),
      };
    };

    let execution: ExecutionResult | null = null;
    try {
      const history: PromptMessage[] = input.history.flatMap(
        ({ role, content }): PromptMessage[] =>
          role === 'user' || role === 'assistant' ? [{ role, content }] : [],
      );
      const retrieve = (stage: string, requested: readonly MovieMatch[] = []) =>
        traced(
          stage,
          '🔍',
          () =>
            RetrievalService.retrieve(
              input.query,
              requested.length
                ? `${requested.map(({ title }) => title).join(' ')} ${canonical.normalizedQuery}`
                : canonical.normalizedQuery,
              requested,
            ),
          ({ matched, candidates, chunks, topSimilarity, relevant }) => ({
            matchedMovies: matched.map(({ title, year }) => `${title} (${year ?? '?'})`),
            candidates,
            retrievedChunks: chunks.length,
            topSimilarity,
            relevant,
          }),
        );
      const answerWith = async (evidence: RetrievalResult) => {
        const assembled = await traced(
          'PROMPT',
          '🤖',
          () => ChatPipeline.buildPrompt(input.query, evidence, history),
          ({ references, history: kept, estimatedTokens }) => ({
            references: references.length,
            historyMessages: kept.length,
            estimatedTokens,
          }),
        );
        const reply = await traced(
          'GENERATION',
          '💡',
          () => LLMGenerationEngine.generate(assembled, { temperature: 0 }),
          ({ provider, model }) => ({ llmProvider: provider, model }),
        );

        return { prompt: assembled, generation: reply };
      };

      let retrieval = await retrieve('RETRIEVAL');
      let { prompt, generation } = await answerWith(retrieval);
      // The model decides follow-ups: if the evidence is about the wrong movie it asks
      // for the right one (<retrieve movie="…"/>); fetch it and ask once more.
      const request = parseRetrieveRequest(generation.response);
      const requested = request
        ? await MovieMatchRepository.byTitle(request.movie, request.year)
        : null;
      if (
        requested &&
        !retrieval.matched.some(({ movieId }) => movieId === requested.movieId)
      ) {
        retrieval = await retrieve('RETRIEVAL_REQUESTED', [requested]);
        ({ prompt, generation } = await answerWith(retrieval));
      }
      // A <db> block is the model's catalog lookup; grounding checks only the model's own text.
      const extracted = extractDbOperation(generation.response);
      const grounding = await traced(
        'GROUNDING',
        '🧷',
        () =>
          GroundingService.check(
            CitationNormalizer.apply(extracted.text),
            prompt.references,
          ),
        ({ grounded, rule }) => ({ grounded, rule }),
      );
      const operation = extracted.operation;
      let dbResult: DbResult | null = null;
      if (operation)
        dbResult = await traced(
          'DB_OPERATION',
          '🗄️',
          // Comparing named movies ("which is longer, X or Y?"): rank only those movies.
          () =>
            CatalogQueryRepository.run(
              operation,
              retrieval.matched.length > 1 &&
                operation.op !== 'filmography' &&
                operation.op !== 'related'
                ? retrieval.matched.map(({ movieId }) => movieId)
                : [],
            ),
          ({ rows, count }) => ({ op: operation.op, rows: rows.length, count }),
        );
      const lead =
        grounding.grounded && grounding.answer !== NOT_FOUND ? grounding.answer : DB_LEAD;
      // An invalid lookup is ignored: the model's own (grounded) text stands.
      const answer =
        operation && dbResult
          ? `${lead}\n${renderDbResult(operation, dbResult)}`
          : grounding.answer;
      const response = ResponsePostProcessingEngine.process({
        generation: { ...generation, response: answer },
      });
      const { message, cited } = CitationMapper.apply(
        response.message,
        prompt.references,
      );
      const catalogRows = (dbResult?.rows ?? []).map((row) => ({
        id: `catalog:${row.movieId}`,
        documentId: row.movieId,
        title: row.title,
        content: '',
        sourceUri: row.wikipediaUrl,
        score: 1,
        metadata: { kind: 'catalog-query', movieTitle: row.title },
      }));
      execution = {
        structuredData: operation ? { dbOperation: operation } : {},
        documents: [
          ...cited.map((reference) => ({
            id: reference.kind === 'chunk' ? reference.id : `catalog:${reference.id}`,
            documentId: reference.id,
            title: reference.section
              ? `${reference.movieTitle} — ${reference.section}`
              : reference.movieTitle,
            content: reference.text,
            sourceUri: reference.sourceUri,
            score: 1,
            metadata: { kind: reference.kind, movieTitle: reference.movieTitle },
          })),
          ...catalogRows,
        ],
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
          ...(operation
            ? { dbOperation: operation, dbRows: dbResult?.rows.length ?? 0 }
            : {}),
          ...(extracted.invalid ? { dbOperationInvalid: true } : {}),
        },
      };
      PipelineTrace.stage(
        'RESPONSE',
        '📤',
        { totalRequestTimeMs: Math.round((performance.now() - startedAt) * 100) / 100 },
        performance.now(),
      );

      const empty =
        operation !== null && operation.op !== 'count' && !dbResult?.rows.length;

      return finish(
        message === NOT_FOUND || empty ? 'INSUFFICIENT_EVIDENCE' : 'SUCCESS',
        {
          answer: message,
          execution,
          generation,
        },
      );
    } catch (error) {
      PipelineTrace.failure('CONTEXT_PROMPT_GENERATION_OR_RESPONSE', error, startedAt);

      return finish('GENERATION_FAILURE', {
        answer: GENERATION_FAILED,
        execution,
        error,
      });
    }
  }
}
