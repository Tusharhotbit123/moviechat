import { afterEach, describe, expect, it, vi } from 'vitest';
import { Intent, type QueryPlan } from '@/interfaces/query-understanding';
import type { LLMGateway } from '@/interfaces/llm';
import { LLMFactory } from '@/services/llm';
import { QueryPlannerService } from '@/services/query-understanding';
import {
  EvidenceCoverageValidator,
  ExecutionGraphBuilder,
  LogicalPlanBuilder,
  LogicalPlanValidator,
  PhysicalPlanValidator,
  PromptBudgeter,
  QueryNormalizer,
  QueryOptimizer,
  SemanticFrameService,
  StructuredGenerationService,
} from '@/services/pipeline';

const plan: QueryPlan = {
  intent: Intent.COMPARISON,
  entities: ['Interstellar', 'Arrival'],
  section: null,
  filters: {},
  retrievalStrategy: 'COMPARISON',
  needsClarification: false,
  rewrittenQuery: 'Compare Interstellar and Arrival',
  executionPlan: {
    operations: [
      { type: 'ENTITY_LOOKUP', entity: 'Interstellar' },
      { type: 'ENTITY_LOOKUP', entity: 'Arrival' },
      { type: 'VECTOR_SEARCH' },
    ],
  },
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('next-generation execution pipeline', () => {
  it('normalizes input without changing its meaning', () => {
    expect(QueryNormalizer.normalize('  Compare   Interstellar and Arrival  ').value)
      .toBe('Compare Interstellar and Arrival');
  });

  it('separates semantic, logical, physical, and graph contracts', () => {
    const frame = SemanticFrameService.fromLegacyPlan(plan);
    const logical = LogicalPlanValidator.validate(LogicalPlanBuilder.build(frame));
    const physical = PhysicalPlanValidator.validate(QueryOptimizer.optimize(logical, plan));
    const graph = ExecutionGraphBuilder.build(physical);

    expect(frame).not.toHaveProperty('executionPlan');
    expect(logical.requirements.filter(({ kind }) => kind === 'ENTITY')).toHaveLength(2);
    expect(physical.operations).toEqual(plan.executionPlan.operations);
    expect(graph.nodes[2]?.dependencies).toEqual(['operation:1']);
  });

  it('deduplicates operations and applies mandatory limits', () => {
    const discovery: QueryPlan = {
      ...plan,
      intent: Intent.DISCOVERY,
      entities: [],
      filters: { genre: 'Science Fiction' },
      retrievalStrategy: 'CATALOG',
      executionPlan: {
        operations: [
          { type: 'METADATA_FILTER', genre: 'Science Fiction' },
          { type: 'LIMIT', limit: 500 },
        ],
      },
    };
    const frame = SemanticFrameService.fromLegacyPlan(discovery);
    const physical = QueryOptimizer.optimize(LogicalPlanBuilder.build(frame), discovery);

    expect(physical.operations).toContainEqual({ type: 'LIMIT', limit: 50 });
    expect(physical.estimates.resultSize).toBe(50);
  });

  it('uses recommendation retrieval without entity lookup when no title is present', () => {
    const recommendation: QueryPlan = {
      ...plan,
      intent: Intent.RECOMMENDATION,
      entities: [],
      retrievalStrategy: 'HYBRID',
      rewrittenQuery: 'Recommend something with a happy ending',
      executionPlan: { operations: [{ type: 'VECTOR_SEARCH' }] },
    };
    const frame = SemanticFrameService.fromLegacyPlan(recommendation);
    const physical = QueryOptimizer.optimize(
      LogicalPlanBuilder.build(frame),
      recommendation,
    );

    expect(physical.operations).toEqual([{ type: 'CATALOG_SCAN' }]);
    expect(physical.operations).not.toContainEqual(
      expect.objectContaining({ type: 'ENTITY_LOOKUP' }),
    );
  });

  it('rejects incomplete comparison evidence before generation', () => {
    const logical = LogicalPlanBuilder.build(SemanticFrameService.fromLegacyPlan(plan));
    const coverage = EvidenceCoverageValidator.validate(logical, {
      structuredData: { movies: [{ id: '1', title: 'Interstellar' }] },
      documents: [],
      metadata: {},
      evidence: { items: [], confidence: 0, structuredData: {}, metadata: {} },
    });

    expect(coverage.valid).toBe(false);
    expect(coverage.missingEntities).toContain('Arrival');
  });

  it('budgets the complete prompt and drops overflowing evidence', () => {
    const evidence = Array.from({ length: 10 }, (_, index) => ({
      source: 'test',
      movieId: 'movie',
      section: 'SUMMARY',
      score: 1,
      confidence: 1 - index / 100,
      text: 'x'.repeat(1_000),
      metadata: {},
      provenance: {
        title: 'Movie',
        wikipediaUrl: 'test',
        chunkId: String(index),
        documentId: 'document',
        retrievalScore: 1,
      },
    }));
    const budget = PromptBudgeter.budget({
      model: 'test',
      messages: [{ role: 'system', content: 'x'.repeat(1_000) }],
      evidence,
      maxInputTokens: 1_000,
      reservedCompletionTokens: 250,
    });

    expect(budget.truncated).toBe(true);
    expect(budget.estimatedTokens).toBeLessThanOrEqual(750);
  });

  it('requires structured generation metadata', () => {
    expect(StructuredGenerationService.parse(JSON.stringify({
      answer: 'Interstellar is worth considering.',
      mentionedMovieIds: ['movie-1'],
      recommendedMovieIds: [],
      citations: ['chunk-1'],
      confidence: 0.9,
    }))).toMatchObject({ confidence: 0.9 });
    expect(() => StructuredGenerationService.parse('plain prose')).toThrow();
  });

  it('compiles semantic LLM output into a deterministic physical plan', async () => {
    vi.spyOn(LLMFactory, 'getPlannerGateway').mockReturnValue({
      model: 'test-planner',
      plannerModel: 'test-planner',
      jsonChat: vi.fn().mockResolvedValue({
        content: JSON.stringify({
          intent: 'SECTION_QUERY',
          requestedEntities: ['The Matrix'],
          requestedEvidence: ['themes'],
          constraints: { filters: {} },
          comparisonTargets: [],
          followUpReferences: [],
          aggregation: null,
          sorting: null,
          needsClarification: false,
          rewrittenQuery: 'themes of The Matrix',
        }),
        usage: {},
      }),
    } as unknown as LLMGateway);

    const result = await QueryPlannerService.plan('Give me the themes of The Matrix');

    expect(result.executionPlan.operations).toEqual([
      { type: 'ENTITY_LOOKUP', entity: 'The Matrix' },
      { type: 'VECTOR_SEARCH' },
    ]);
  });
});
