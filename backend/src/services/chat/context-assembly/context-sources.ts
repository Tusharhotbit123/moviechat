import type {
  ContextAssemblyInput,
  ContextBlock,
  ContextSource,
} from '@/interfaces/context';
import type { QueryAnalysisResult } from '@/interfaces/query-understanding';
import type { CanonicalQuery } from '@/services/chat/preprocessing';

const stableValue = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, item]) => [key, stableValue(item)]),
    );

  return value;
};

const structuredBlock = (
  type: 'statistics' | 'metadata',
  source: string,
  priority: number,
  value: Readonly<Record<string, unknown>> | undefined,
): readonly ContextBlock[] =>
  value && Object.keys(value).length
    ? [{ type, source, priority, content: JSON.stringify(stableValue(value)) }]
    : [];

export const RetrievalContextSource: ContextSource = Object.freeze({
  name: 'retrieval',
  async getContext(
    _query: CanonicalQuery,
    analysis: QueryAnalysisResult,
    input: ContextAssemblyInput,
  ) {
    if (analysis.retrievalStrategy === 'NONE') return [];

    return input.retrieval.chunks.map((chunk) => ({
      type: 'retrieval' as const,
      source: chunk.source,
      priority: Math.round(Math.max(0, Math.min(1, chunk.score)) * 100),
      content: chunk.text,
      evidenceId: chunk.id,
    }));
  },
});

export const ConversationContextSource: ContextSource = Object.freeze({
  name: 'conversation',
  async getContext(
    _query: CanonicalQuery,
    _analysis: QueryAnalysisResult,
    input: ContextAssemblyInput,
  ) {
    return (input.conversation ?? []).map((message, index, messages) => ({
      type: 'conversation' as const,
      source: `conversation:${message.role}`,
      priority: 60 + Math.round(((index + 1) / messages.length) * 20),
      content: message.content,
    }));
  },
});

export const StatisticsContextSource: ContextSource = Object.freeze({
  name: 'statistics',
  async getContext(
    _query: CanonicalQuery,
    _analysis: QueryAnalysisResult,
    input: ContextAssemblyInput,
  ) {
    return structuredBlock('statistics', 'database-statistics', 95, input.statistics);
  },
});

export const MetadataContextSource: ContextSource = Object.freeze({
  name: 'metadata',
  async getContext(
    _query: CanonicalQuery,
    _analysis: QueryAnalysisResult,
    input: ContextAssemblyInput,
  ) {
    return structuredBlock('metadata', 'verified-metadata', 90, input.metadata);
  },
});

export const defaultContextSources: readonly ContextSource[] = Object.freeze([
  RetrievalContextSource,
  ConversationContextSource,
  StatisticsContextSource,
  MetadataContextSource,
]);
