import type { Request, Response } from 'express';
import type {
  DebugGenerateDto,
  DebugPostprocessDto,
  DebugPromptDto,
  DebugQueryDto,
} from '@/dto/debug';
import { ChatPipeline } from '@/services/chat/chat-pipeline.service.js';
import { RetrievalService } from '@/services/chat/retrieval/retrieval.service.js';
import { LLMGenerationEngine } from '@/services/chat/generation';
import { ResponsePostProcessingEngine } from '@/services/chat/postprocessing';
import { QueryPreprocessingService } from '@/services/chat/preprocessing';
import { success } from '@/utils';

export class DebugController {
  static async preprocess(req: Request, res: Response) {
    const { query } = req.body as DebugQueryDto;

    return success(res, QueryPreprocessingService.debug(query));
  }

  static async prompt(req: Request, res: Response) {
    const { query, conversation } = req.body as DebugPromptDto;
    const retrieval = await RetrievalService.retrieve(query);
    const prompt = await ChatPipeline.buildPrompt(query, retrieval, conversation ?? []);

    return success(res, {
      matchedMovies: retrieval.matched,
      relevant: retrieval.relevant,
      estimatedTokens: prompt.estimatedTokens,
      historyMessages: prompt.history.length,
      references: prompt.references.map(({ ref, kind, movieTitle, section }) => ({
        ref,
        kind,
        movieTitle,
        ...(section ? { section } : {}),
      })),
    });
  }

  static async generate(req: Request, res: Response) {
    const body = req.body as DebugGenerateDto;
    const result = await LLMGenerationEngine.generate({
      ...body,
      references: [],
      evidenceIds: [],
    });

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
      ...(input.metadata === undefined ? {} : { metadata: input.metadata }),
    });

    return success(res, {
      responseLength: result.responseLength,
      processingTimeMs: result.processingTimeMs,
    });
  }
}
