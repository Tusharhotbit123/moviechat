import type { ContextAssemblyResult, ContextBlockType } from '@/interfaces/context';
import type {
  PromptAssemblyDiagnostics,
  PromptAssemblyResult,
  PromptTemplate,
} from '@/interfaces/prompt';
import type { QueryAnalysisResult } from '@/interfaces/query-understanding';
import type { CanonicalQuery } from '@/services/chat/preprocessing';
import { TokenEstimator } from '@/services/chat/context-assembly';
import { PromptTemplateRegistry } from './prompt-templates.js';

export class PromptTemplateRouter {
  static select(
    _query: CanonicalQuery,
    analysis: QueryAnalysisResult,
    _context: ContextAssemblyResult,
  ): PromptTemplate {
    const templates: Readonly<Record<QueryAnalysisResult['task'], PromptTemplate>> = {
      GREETING: 'GREETING',
      CASUAL_CONVERSATION: 'CASUAL_CONVERSATION',
      MOVIE_RECOMMENDATION: 'MOVIE_RECOMMENDATION',
      MOVIE_COMPARISON: 'MOVIE_COMPARISON',
      DATABASE_STATISTICS: 'DATABASE_STATISTICS',
      METADATA_QUERY: 'METADATA_QUERY',
      FOLLOW_UP_CONVERSATION: 'FOLLOW_UP_CONVERSATION',
      RAG_QUESTION: 'RAG_QUESTION',
      UNKNOWN_QUERY: 'UNKNOWN_QUERY',
    };

    return templates[analysis.task];
  }
}

const renderBlocks = (
  context: ContextAssemblyResult,
  acceptedTypes: readonly ContextBlockType[],
): string =>
  context.blocks
    .filter(({ type }) => acceptedTypes.includes(type))
    .map(
      (block) =>
        `<context type="${block.type}" source="${block.source}">\n${block.content}\n</context>`,
    )
    .join('\n\n');

const renderType = (
  context: ContextAssemblyResult,
  type: ContextBlockType,
): string => renderBlocks(context, [type]);

const renderTemplate = (
  value: string,
  placeholders: Readonly<Record<string, string>>,
): string =>
  value
    .replace(/\{\{([a-z]+)\}\}/gu, (_placeholder, name: string) => placeholders[name] ?? '')
    .replace(/\n{3,}/gu, '\n\n')
    .trim();

export class PromptAssemblyEngine {
  static assemble(
    query: CanonicalQuery,
    analysis: QueryAnalysisResult,
    context: ContextAssemblyResult,
  ): PromptAssemblyResult {
    return PromptAssemblyEngine.debug(query, analysis, context).result;
  }

  static debug(
    query: CanonicalQuery,
    analysis: QueryAnalysisResult,
    context: ContextAssemblyResult,
  ): PromptAssemblyDiagnostics {
    const startedAt = performance.now();
    const selected = PromptTemplateRouter.select(query, analysis, context);
    const template = PromptTemplateRegistry.get(selected);
    const filteredContext = renderBlocks(context, template.acceptedContextTypes);
    const placeholders = {
      question: query.originalQuery,
      context: filteredContext,
      statistics: renderType(context, 'statistics'),
      metadata: renderType(context, 'metadata'),
      conversation: renderType(context, 'conversation'),
    };
    const systemPrompt = renderTemplate(template.system, placeholders);
    const userPrompt = renderTemplate(template.user, placeholders);
    const included = context.blocks.filter(({ type }) =>
      template.acceptedContextTypes.includes(type),
    );
    const result = Object.freeze({
      template: selected,
      systemPrompt,
      userPrompt,
      estimatedTokens:
        TokenEstimator.estimateText(systemPrompt) + TokenEstimator.estimateText(userPrompt),
      evidenceIds: Object.freeze(included.flatMap(({ type, evidenceId }) =>
        type === 'retrieval' && evidenceId ? [evidenceId] : [])),
      conversationBlocks: included.filter(({ type }) => type === 'conversation').length,
    });

    return Object.freeze({
      result,
      contextChunks: included.filter(({ type }) => type === 'retrieval').length,
      conversationBlocks: result.conversationBlocks,
      evidenceIds: result.evidenceIds,
      sectionsIncluded: Object.freeze([...new Set(included.map(({ type }) => type))]),
      processingTimeMs: performance.now() - startedAt,
    });
  }
}
