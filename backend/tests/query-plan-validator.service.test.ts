import { describe, expect, it } from 'vitest';
import {
  Intent,
  type QueryPlan,
} from '@/interfaces/query-understanding';
import {
  QueryPlanValidationError,
  QueryPlanValidator,
} from '@/services/query-understanding';

const valid: QueryPlan = {
  intent: Intent.SECTION_QUERY,
  entities: ['Arrival'],
  section: 'themes',
  filters: {},
  retrievalStrategy: 'SECTION',
  needsClarification: false,
  rewrittenQuery: 'Themes in Arrival',
  executionPlan: {
    operations: [
      { type: 'ENTITY_LOOKUP', entity: 'Arrival' },
      { type: 'VECTOR_SEARCH' },
    ],
  },
};

const rejects = (plan: QueryPlan, message: RegExp): void => {
  try {
    QueryPlanValidator.validate(plan);
    throw new Error('expected validation to fail');
  } catch (error) {
    expect(error).toBeInstanceOf(QueryPlanValidationError);
    expect(String(error)).toMatch(message);
    expect((error as QueryPlanValidationError).issues.length).toBeGreaterThan(0);
  }
};

describe('QueryPlanValidator', () => {
  it('accepts a consistent entity-scoped section plan', () => {
    expect(QueryPlanValidator.validate(valid)).toEqual(valid);
  });

  it.each([
    ['GENERAL_CHAT operations', {
      ...valid, intent: Intent.GENERAL_CHAT, entities: [], section: null,
      retrievalStrategy: 'NONE', executionPlan: { operations: [{ type: 'VECTOR_SEARCH' }] },
    }, /GENERAL_CHAT cannot contain executable operations/],
    ['CLARIFICATION operations', {
      ...valid, intent: Intent.CLARIFICATION, section: null, retrievalStrategy: 'NONE',
      needsClarification: true,
    }, /CLARIFICATION cannot contain executable operations/],
    ['empty retrieval plan', {
      ...valid, executionPlan: { operations: [] },
    }, /requires executable operations/],
    ['single-entity comparison', {
      ...valid, intent: Intent.COMPARISON, section: null, retrievalStrategy: 'COMPARISON',
    }, /at least two unique entities/],
    ['unsupported section', {
      ...valid, section: 'whatever',
    }, /supported evidence section/],
    ['section on non-section intent', {
      ...valid, intent: Intent.MOVIE_FACT, retrievalStrategy: 'HYBRID',
    }, /cannot contain a section/],
    ['multiple vector searches', {
      ...valid,
      executionPlan: {
        operations: [
          { type: 'ENTITY_LOOKUP', entity: 'Arrival' },
          { type: 'VECTOR_SEARCH' },
          { type: 'VECTOR_SEARCH' },
        ],
      },
    }, /Only one VECTOR_SEARCH/],
    ['missing lookup', {
      ...valid,
      executionPlan: { operations: [{ type: 'VECTOR_SEARCH' }] },
    }, /missing: arrival/],
    ['extra lookup', {
      ...valid,
      executionPlan: {
        operations: [
          { type: 'ENTITY_LOOKUP', entity: 'Arrival' },
          { type: 'ENTITY_LOOKUP', entity: 'Contact' },
          { type: 'VECTOR_SEARCH' },
        ],
      },
    }, /extra: contact/],
    ['lookup after vector', {
      ...valid,
      entities: ['Arrival', 'Contact'],
      executionPlan: {
        operations: [
          { type: 'ENTITY_LOOKUP', entity: 'Arrival' },
          { type: 'VECTOR_SEARCH' },
          { type: 'ENTITY_LOOKUP', entity: 'Contact' },
        ],
      },
    }, /must precede VECTOR_SEARCH/],
    ['NONE with operations', {
      ...valid, intent: Intent.CLARIFICATION, section: null, needsClarification: true,
      retrievalStrategy: 'NONE',
    }, /NONE retrieval strategy/],
    ['CATALOG with vector', {
      ...valid, intent: Intent.RECOMMENDATION, entities: [], section: null,
      retrievalStrategy: 'CATALOG', executionPlan: { operations: [{ type: 'VECTOR_SEARCH' }] },
    }, /CATALOG retrieval strategy cannot contain VECTOR_SEARCH/],
    ['filters without operation', {
      ...valid, filters: { genre: 'science fiction' },
    }, /filters must match/],
    ['unscoped sort', {
      ...valid, intent: Intent.DISCOVERY, entities: [], section: null,
      retrievalStrategy: 'CATALOG', executionPlan: {
        operations: [{ type: 'SORT', field: 'title', direction: 'asc' }],
      },
    }, /SORT requires a preceding scope/],
  ] as Array<[string, QueryPlan, RegExp]>)('rejects %s', (_name, plan, message) => {
    rejects(plan, message);
  });

  it('normalizes duplicate entities, lookup order, strategy, and filters', () => {
    const normalized = QueryPlanValidator.normalize({
      ...valid,
      entities: [' Arrival ', 'arrival'],
      filters: { stale: true },
      retrievalStrategy: 'NONE',
      executionPlan: {
        operations: [
          { type: 'VECTOR_SEARCH' },
          { type: 'METADATA_FILTER', genre: 'Drama' },
        ],
      },
    });

    expect(normalized).toMatchObject({
      entities: ['Arrival'],
      filters: { genre: 'Drama' },
      retrievalStrategy: 'SECTION',
      executionPlan: {
        operations: [
          { type: 'ENTITY_LOOKUP', entity: 'Arrival' },
          { type: 'METADATA_FILTER', genre: 'Drama' },
          { type: 'VECTOR_SEARCH' },
        ],
      },
    });
  });
});
