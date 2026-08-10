import { describe, expect, it } from 'vitest';
import type { ContextAssemblyResult } from '@/interfaces/context';
import { Intent } from '@/interfaces/query-understanding';
import type { QueryAnalysisResult } from '@/interfaces/query-understanding';
import { PromptAssemblyEngine } from '@/services/chat/prompt-assembly';
import { QueryPreprocessingService } from '@/services/chat/preprocessing';

const analysis = (
  intent: Intent,
  retrievalStrategy: QueryAnalysisResult['retrievalStrategy'] = 'HYBRID',
): QueryAnalysisResult => ({
  intent,
  task: intent === Intent.GENERAL_CHAT
    ? 'GREETING'
    : intent === Intent.COMPARISON
      ? 'MOVIE_COMPARISON'
      : [Intent.RECOMMENDATION, Intent.LIST_RECOMMENDATION, Intent.SIMILAR_MOVIES]
        .includes(intent)
        ? 'MOVIE_RECOMMENDATION'
        : intent === Intent.CLARIFICATION
          ? 'FOLLOW_UP_CONVERSATION'
          : 'RAG_QUESTION',
  emotion: 'neutral',
  sentiment: 'NEUTRAL',
  entities: [],
  constraints: {},
  retrievalStrategy,
  intentConfidence: 0.9,
  emotionConfidence: 0.9,
  deterministicConfidence: 0.9,
  overallConfidence: 0.9,
  confidence: 0.9,
});

const context: ContextAssemblyResult = {
  blocks: [
    { type: 'retrieval', source: 'wiki', priority: 90, content: 'Verified plot fact.' },
    { type: 'statistics', source: 'database-statistics', priority: 95, content: '{"count":10}' },
    { type: 'metadata', source: 'verified-metadata', priority: 90, content: '{"year":2016}' },
    { type: 'conversation', source: 'conversation:user', priority: 70, content: 'Earlier preference.' },
  ],
  estimatedTokens: 30,
  totalBlocks: 4,
  processingTimeMs: 1,
};

describe('Prompt Assembly Engine', () => {
  it('selects a greeting template and injects no context', () => {
    const result = PromptAssemblyEngine.assemble(
      QueryPreprocessingService.process('Hello!'),
      analysis(Intent.GENERAL_CHAT, 'NONE'),
      context,
    );

    expect(result.template).toBe('GREETING');
    expect(result.systemPrompt).not.toContain('Verified plot fact.');
    expect(result.userPrompt).toBe('Hello!');
  });

  it('selects RAG deterministically and includes only accepted attributed blocks', () => {
    const result = PromptAssemblyEngine.assemble(
      QueryPreprocessingService.process('Explain the plot of Arrival'),
      analysis(Intent.SECTION_QUERY),
      context,
    );

    expect(result.template).toBe('RAG_QUESTION');
    expect(result.systemPrompt).toContain('source="wiki"');
    expect(result.systemPrompt).toContain('Verified plot fact.');
    expect(result.systemPrompt).toContain('{"year":2016}');
    expect(result.systemPrompt).not.toContain('{"count":10}');
    expect(result.systemPrompt).not.toContain('Earlier preference.');
  });

  it.each([
    [Intent.RECOMMENDATION, 'MOVIE_RECOMMENDATION'],
    [Intent.COMPARISON, 'MOVIE_COMPARISON'],
  ] as const)('routes %s to %s', (intent, template) => {
    const result = PromptAssemblyEngine.assemble(
      QueryPreprocessingService.process('Movie request'),
      analysis(intent),
      context,
    );

    expect(result.template).toBe(template);
  });

  it('removes empty placeholders and reports compact diagnostics', () => {
    const diagnostics = PromptAssemblyEngine.debug(
      QueryPreprocessingService.process('Who is in Arrival?'),
      analysis(Intent.MOVIE_FACT),
      { ...context, blocks: [] },
    );

    expect(diagnostics.result.systemPrompt).not.toMatch(/\{\{.+\}\}/u);
    expect(diagnostics.contextChunks).toBe(0);
    expect(diagnostics.sectionsIncluded).toEqual([]);
    expect(diagnostics.result.estimatedTokens).toBeGreaterThan(0);
  });

  it('includes attributed retrieval evidence for metadata questions', () => {
    const result = PromptAssemblyEngine.assemble(
      QueryPreprocessingService.process('Who played Batman?'),
      { ...analysis(Intent.ENTITY_INFO, 'EXACT_ENTITY'), task: 'METADATA_QUERY' },
      context,
    );

    expect(result.template).toBe('METADATA_QUERY');
    expect(result.systemPrompt).toContain('Verified plot fact.');
    expect(result.systemPrompt).toContain('source="wiki"');
    expect(result.systemPrompt).toContain('{"year":2016}');
    expect(result.systemPrompt).not.toContain('Earlier preference.');
  });
});
