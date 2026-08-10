import type {
  ResponsePostProcessingDiagnostics,
  ResponsePostProcessingInput,
  ResponsePostProcessingResult,
  ResponseSafetyFilter,
} from '@/interfaces/postprocessing';
import {
  CitationFormatter,
  MarkdownValidator,
  ResponseCleaner,
  UnsafeMarkupFilter,
} from './response-components.js';

export type ResponsePostProcessingDependencies = Readonly<{
  safetyFilters?: readonly ResponseSafetyFilter[];
}>;

export class ResponsePostProcessingEngine {
  static process(
    input: ResponsePostProcessingInput,
    dependencies: ResponsePostProcessingDependencies = {},
  ): ResponsePostProcessingResult {
    return ResponsePostProcessingEngine.debug(input, dependencies).result;
  }

  static debug(
    input: ResponsePostProcessingInput,
    dependencies: ResponsePostProcessingDependencies = {},
  ): ResponsePostProcessingDiagnostics {
    const startedAt = performance.now();
    const cleaned = ResponseCleaner.clean(input.generation.response);
    const safe = (dependencies.safetyFilters ?? [UnsafeMarkupFilter]).reduce(
      (response, filter) => filter.apply(response),
      cleaned,
    );
    const markdown = MarkdownValidator.normalize(safe);
    const formatted = CitationFormatter.format(
      markdown,
      input.sources ?? [],
      input.citationIds ?? [],
    );
    const result = Object.freeze({
      message: formatted.message,
      citations: formatted.citations,
      sources: formatted.sources,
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
      citationsAdded: result.citations.length,
      processingTimeMs: performance.now() - startedAt,
    });
  }
}
