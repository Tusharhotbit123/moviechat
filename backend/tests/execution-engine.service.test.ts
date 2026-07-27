import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CatalogRepository } from '@/interfaces/catalog';
import type { ExecutionContext, ExecutionResult, Executor } from '@/interfaces/execution';
import { Intent, type QueryPlan } from '@/interfaces/query-understanding';
import {
  createCatalogExecutor,
  createHybridExecutor,
  ExecutionEngine,
} from '@/services/execution';

const plan = (operations: QueryPlan['executionPlan']['operations']): QueryPlan => ({
  intent: Intent.MOVIE_FACT,
  entities: ['Interstellar'],
  section: null,
  filters: {},
  retrievalStrategy: 'HYBRID',
  needsClarification: false,
  rewrittenQuery: 'Interstellar',
  executionPlan: { operations },
});

const result = (title: string, executor: string): ExecutionResult => ({
  structuredData: {},
  documents: [
    {
      id: title,
      documentId: title,
      title,
      content: `${title} evidence`,
      sourceUri: `test:${title}`,
      score: 1,
      metadata: {},
    },
  ],
  metadata: { executor },
});

const contextFor = (queryPlan: QueryPlan): ExecutionContext => ({
  plan: queryPlan,
  operationIndex: 0,
  accumulated: { structuredData: {}, documents: [], metadata: {} },
  handledOperationIndexes: new Set<number>(),
});

afterEach(() => {
  vi.restoreAllMocks();
  ExecutionEngine.resetExecutors();
  ExecutionEngine.resetReranker();
});

describe('ExecutionEngine', () => {
  it('dispatches operations through injected executors and merges evidence', async () => {
    const calls: string[] = [];
    const catalog: Executor = {
      id: 'catalog',
      supports: (operation) => operation.type === 'ENTITY_LOOKUP',
      execute: async (operation) => {
        calls.push(operation.type);

        return {
          ...result('Catalog', 'catalog'),
          structuredData: {
            movies: [{ id: 'interstellar', title: 'Interstellar' }],
            entityResolution: {
              resolved: true,
              needsClarification: false,
              title: 'Interstellar',
              movieId: 'interstellar',
            },
          },
        };
      },
    };
    const vector: Executor = {
      id: 'test-vector',
      supports: (operation) => operation.type === 'VECTOR_SEARCH',
      execute: async (operation) => {
        calls.push(operation.type);

        return result('Vector', 'vector');
      },
    };
    ExecutionEngine.useExecutors([catalog, vector]);

    const output = await ExecutionEngine.execute(
      plan([
        { type: 'ENTITY_LOOKUP', entity: 'Interstellar' },
        { type: 'VECTOR_SEARCH' },
      ]),
    );

    expect(calls).toEqual(['ENTITY_LOOKUP', 'VECTOR_SEARCH']);
    expect(output.documents.map(({ title }) => title)).toEqual(['Catalog', 'Vector']);
  });

  it('fails clearly when no executor supports an operation', async () => {
    ExecutionEngine.useExecutors([]);

    await expect(ExecutionEngine.execute({
      intent: Intent.RECOMMENDATION,
      entities: [],
      section: null,
      filters: {},
      retrievalStrategy: 'HYBRID',
      needsClarification: false,
      rewrittenQuery: 'Recommend a movie',
      executionPlan: { operations: [{ type: 'VECTOR_SEARCH' }] },
    })).rejects.toThrow(
      /No executor supports operation VECTOR_SEARCH/,
    );
  });

  it('stops before retrieval when any required comparison entity is unresolved', async () => {
    const vector = vi.fn();
    const catalog: Executor = {
      id: 'catalog',
      supports: (operation) => operation.type === 'ENTITY_LOOKUP',
      execute: async (operation) => {
        if (operation.type !== 'ENTITY_LOOKUP') throw new Error('unexpected operation');
        const resolved = operation.entity === 'Interstellar';

        return {
          structuredData: {
            movies: resolved
              ? [{ id: 'interstellar', title: 'Interstellar' }]
              : [],
            entityResolution: resolved
              ? {
                resolved: true,
                needsClarification: false,
                movieId: 'interstellar',
                title: 'Interstellar',
              }
              : {
                resolved: false,
                needsClarification: false,
                confidence: 0,
                candidates: [],
              },
          },
          documents: [],
          metadata: {},
        };
      },
    };
    const vectorExecutor: Executor = {
      id: 'vector',
      supports: (operation) => operation.type === 'VECTOR_SEARCH',
      execute: async (...args) => {
        vector(...args);

        return { structuredData: {}, documents: [], metadata: {} };
      },
    };
    ExecutionEngine.useExecutors([catalog, vectorExecutor]);
    const output = await ExecutionEngine.execute({
      intent: Intent.COMPARISON,
      entities: ['Interstellar', 'Missing Movie'],
      section: null,
      filters: {},
      retrievalStrategy: 'COMPARISON',
      needsClarification: false,
      rewrittenQuery: 'Compare Interstellar and Missing Movie',
      executionPlan: {
        operations: [
          { type: 'ENTITY_LOOKUP', entity: 'Interstellar' },
          { type: 'ENTITY_LOOKUP', entity: 'Missing Movie' },
          { type: 'VECTOR_SEARCH' },
        ],
      },
    });

    expect(vector).not.toHaveBeenCalled();
    expect(output.metadata.entityResolutionStatus).toBe('NO_ENTITY_MATCH');
    expect(output.structuredData.entityResolutions).toHaveLength(2);
    expect(output.structuredData.movies).toEqual([]);
  });
});

describe('CatalogExecutor', () => {
  const repository: CatalogRepository = {
    findMovie: async (entity) => ({ title: entity }),
    findMovies: async (entities) => entities.map((title) => ({ title })),
    countMovies: async () => 2,
    filterMovies: async () => [{ title: 'Arrival', year: 2016 }],
    listMovies: async () => [{ title: 'Arrival' }, { title: 'Interstellar' }],
    groupMovies: async () => ({ '2010s': [{ title: 'Arrival' }] }),
    sortMovies: async () => [{ title: 'Arrival' }, { title: 'Interstellar' }],
    limitMovies: async () => [{ title: 'Arrival' }],
  };

  it('turns structured catalog rows into common evidence documents', async () => {
    const executor = createCatalogExecutor(repository);
    const output = await executor.execute(
      { type: 'CATALOG_SCAN' },
      contextFor(plan([{ type: 'CATALOG_SCAN' }])),
    );

    expect(output.structuredData.movies).toHaveLength(2);
    expect(output.documents.map(({ title }) => title)).toEqual(['Arrival', 'Interstellar']);
    expect(output.documents.map(({ content }) => content)).toEqual([
      '{"id":null,"title":"Arrival"}',
      '{"id":null,"title":"Interstellar"}',
    ]);
  });

  it('supports entity lookup, count, and catalog scan without semantic retrieval', async () => {
    const executor = createCatalogExecutor(repository);
    const entity = await executor.execute({ type: 'ENTITY_LOOKUP', entity: 'Arrival' }, contextFor(plan([{ type: 'ENTITY_LOOKUP', entity: 'Arrival' }])));
    const count = await executor.execute({ type: 'COUNT' }, contextFor(plan([{ type: 'COUNT' }])));

    expect(entity.documents[0]?.title).toBe('Arrival');
    expect(count.structuredData.count).toBe(2);
  });
});

describe('HybridExecutor', () => {
  it('runs catalog lookup before vector retrieval and merges both results', async () => {
    const calls: string[] = [];
    const catalog: Executor = {
      id: 'catalog',
      supports: () => true,
      execute: async () => {
        calls.push('catalog');

        return result('Catalog', 'catalog');
      },
    };
    const vector: Executor = {
      id: 'vector',
      supports: () => true,
      execute: async () => {
        calls.push('vector');

        return result('Vector', 'vector');
      },
    };
    const executor = createHybridExecutor(catalog, vector);
    const queryPlan = plan([
      { type: 'ENTITY_LOOKUP', entity: 'Interstellar' },
      { type: 'VECTOR_SEARCH' },
    ]);

    const output = await executor.execute(
      queryPlan.executionPlan.operations[0]!,
      contextFor(queryPlan),
    );

    expect(calls).toEqual(['catalog', 'vector']);
    expect(output.documents.map(({ title }) => title)).toEqual(['Catalog', 'Vector']);
  });

  it('waits for every entity lookup before running one scoped vector search', async () => {
    const vectorMovieSets: string[][] = [];
    const catalog: Executor = {
      id: 'catalog',
      supports: () => true,
      execute: async (operation) => ({
        structuredData: {
          movies: operation.type === 'ENTITY_LOOKUP'
            ? [{ id: operation.entity.toLowerCase(), title: operation.entity }]
            : [],
        },
        documents: [],
        metadata: {},
      }),
    };
    const vector: Executor = {
      id: 'vector',
      supports: () => true,
      execute: async (_operation, context) => {
        vectorMovieSets.push(
          (context.accumulated.structuredData.movies as Array<{ id: string }>)
            .map(({ id }) => id),
        );

        return { structuredData: {}, documents: [], metadata: {} };
      },
    };
    const executor = createHybridExecutor(catalog, vector);
    const queryPlan = plan([
      { type: 'ENTITY_LOOKUP', entity: 'Interstellar' },
      { type: 'ENTITY_LOOKUP', entity: 'Arrival' },
      { type: 'VECTOR_SEARCH' },
    ]);
    const first = await executor.execute(
      queryPlan.executionPlan.operations[0]!,
      contextFor(queryPlan),
    );
    expect(vectorMovieSets).toEqual([]);
    const secondContext = contextFor(queryPlan);
    secondContext.operationIndex = 1;
    secondContext.accumulated = first;
    secondContext.handledOperationIndexes.add(0);
    await executor.execute(queryPlan.executionPlan.operations[1]!, secondContext);

    expect(vectorMovieSets).toEqual([['interstellar', 'arrival']]);
  });
});
