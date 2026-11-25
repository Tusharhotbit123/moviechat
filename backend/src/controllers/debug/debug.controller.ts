import type { Request, Response } from 'express';
import type {
  DebugContextDto,
  DebugGenerateDto,
  DebugPostprocessDto,
  DebugPromptDto,
  DebugQueryDto,
  DebugRetrieveDto,
} from '@/dto/debug';
import { QueryPreprocessingService } from '@/services/chat/preprocessing';
import { QueryUnderstandingService } from '@/services/chat/query-understanding';
import { ChatRetrievalService } from '@/services/chat/retrieval';
import { selectRetrievers } from '@/services/chat/retrieval/retrieval-components.js';
import { defaultRetrievers } from '@/services/chat/retrieval/retrievers.js';
import {
  ContextAssemblyEngine,
  defaultContextSources,
} from '@/services/chat/context-assembly';
import { PromptAssemblyEngine } from '@/services/chat/prompt-assembly';
import { LLMGenerationEngine } from '@/services/chat/generation';
import { ResponsePostProcessingEngine } from '@/services/chat/postprocessing';
import { success } from '@/utils';

export class DebugController {
  static async preprocess(req: Request, res: Response) {
    const { query } = req.body as DebugQueryDto;

    return success(res, QueryPreprocessingService.debug(query));
  }

  static async analyze(req: Request, res: Response) {
    const { query } = req.body as DebugQueryDto;
    const canonical = QueryPreprocessingService.process(query);
    const startedAt = performance.now();
    const result = await QueryUnderstandingService.understand(canonical);

    return success(res, {
      intent: result.intent,
      task: result.task,
      entities: result.entities,
      filters: result.filters,
      processingTimeMs: performance.now() - startedAt,
      modelsUsed: ['intent'],
    });
  }

  static async retrieve(req: Request, res: Response) {
    const { query, topK } = req.body as DebugRetrieveDto;
    const canonical = QueryPreprocessingService.process(query);
    const understanding = await QueryUnderstandingService.understand(canonical);
    const result = await ChatRetrievalService.retrieve(canonical, understanding, {
      ...(topK === undefined ? {} : { topN: topK }),
    });
    const retrieversUsed =
      result.diagnostics?.retrieversUsed ??
      selectRetrievers(result.strategy, defaultRetrievers).map(({ name }) => name);

    return success(res, {
      strategy: result.strategy,
      retrieversUsed,
      chunksFound: result.totalChunks,
      retrievalTimeMs: result.retrievalTimeMs,
      confidence: result.confidence,
    });
  }

  static async context(req: Request, res: Response) {
    const { query, topK, conversation, statistics, metadata, maximumTokens } =
      req.body as DebugContextDto;
    const canonical = QueryPreprocessingService.process(query);
    const understanding = await QueryUnderstandingService.understand(canonical);
    const retrieval = await ChatRetrievalService.retrieve(canonical, understanding, {
      ...(topK === undefined ? {} : { topN: topK }),
    });
    const result = await ContextAssemblyEngine.assemble(
      canonical,
      understanding,
      {
        retrieval,
        ...(conversation === undefined ? {} : { conversation }),
        ...(statistics === undefined ? {} : { statistics }),
        ...(metadata === undefined ? {} : { metadata }),
      },
      maximumTokens === undefined ? {} : { maximumTokens },
    );

    return success(res, {
      contextSources: defaultContextSources.map(({ name }) => name),
      totalBlocks: result.totalBlocks,
      estimatedTokens: result.estimatedTokens,
      processingTimeMs: result.processingTimeMs,
    });
  }

  static async prompt(req: Request, res: Response) {
    const { query, topK, conversation, statistics, metadata, maximumTokens } =
      req.body as DebugPromptDto;
    const canonical = QueryPreprocessingService.process(query);
    const understanding = await QueryUnderstandingService.understand(canonical);
    const retrieval = await ChatRetrievalService.retrieve(canonical, understanding, {
      ...(topK === undefined ? {} : { topN: topK }),
    });
    const context = await ContextAssemblyEngine.assemble(
      canonical,
      understanding,
      {
        retrieval,
        ...(conversation === undefined ? {} : { conversation }),
        ...(statistics === undefined ? {} : { statistics }),
        ...(metadata === undefined ? {} : { metadata }),
      },
      maximumTokens === undefined ? {} : { maximumTokens },
    );
    const result = PromptAssemblyEngine.debug(canonical, understanding, context);

    return success(res, {
      template: result.result.template,
      estimatedTokens: result.result.estimatedTokens,
      contextChunks: result.contextChunks,
      sectionsIncluded: result.sectionsIncluded,
      processingTimeMs: result.processingTimeMs,
    });
  }

  static async generate(req: Request, res: Response) {
    const prompt = req.body as DebugGenerateDto;
    const result = await LLMGenerationEngine.generate(prompt);

    return success(res, {
      model: result.model,
      provider: result.provider,
      generationTimeMs: result.generationTimeMs,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
    });
  }

  static async postprocess(req: Request, res: Response) {
    const input = req.body as DebugPostprocessDto;
    const result = ResponsePostProcessingEngine.debug({
      generation: input.generation,
      ...(input.sources === undefined
        ? {}
        : {
            sources: input.sources.map(({ id, source, section }) => ({
              id,
              source,
              ...(section === undefined ? {} : { section }),
            })),
          }),
      ...(input.citationIds === undefined ? {} : { citationIds: input.citationIds }),
      ...(input.metadata === undefined ? {} : { metadata: input.metadata }),
    });

    return success(res, {
      responseLength: result.responseLength,
      citationsAdded: result.citationsAdded,
      processingTimeMs: result.processingTimeMs,
    });
  }
}
