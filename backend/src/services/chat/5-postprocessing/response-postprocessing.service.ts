import type {
  ResponsePostProcessingDiagnostics,
  ResponsePostProcessingInput,
  ResponsePostProcessingResult,
} from '@/services/chat/5-postprocessing/response-postprocessing.interface.js';
import { MarkdownValidator, ResponseCleaner, UnsafeMarkupFilter } from './response-components.js';

export class ResponsePostProcessingEngine {

  static process(input: ResponsePostProcessingInput): ResponsePostProcessingResult {

    return ResponsePostProcessingEngine.debug(input).result;

  }

  static debug(input: ResponsePostProcessingInput): ResponsePostProcessingDiagnostics {

    const startedAt = performance.now();
    const cleaned = ResponseCleaner.clean(input.generation.response);
    const safe = UnsafeMarkupFilter.apply(cleaned);
    const result = Object.freeze({
      message: MarkdownValidator.normalize(safe),
      metadata: Object.freeze({
        ...(input.metadata ?? {}),
        model: input.generation.model,
        provider: input.generation.provider,
        inputTokens: input.generation.inputTokens,
        outputTokens: input.generation.outputTokens,
        generationTimeMs: input.generation.generationTimeMs,
        finishReason: input.generation.finishReason,
      }),
    });

    return Object.freeze({
      result,
      responseLength: result.message.length,
      processingTimeMs: performance.now() - startedAt,
    });

  }

}
