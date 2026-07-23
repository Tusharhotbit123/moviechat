import type { CatalogFilters, CatalogMovie, CatalogRepository } from '@/interfaces/catalog';
import type { ExecutionResult, Executor } from '@/interfaces/execution';
import type { Operation } from '@/interfaces/query-understanding';
import { PostgresCatalogRepository, catalogMovieTitle } from '@/repositories/catalog';
import { RetrievalCacheService } from '@/services/cache';
import { EntityResolverService } from '@/services/entity-resolution';
import type { EntityResolutionResult } from '@/interfaces/entity-resolution';

const catalogOperations = new Set<Operation['type']>([
  'ENTITY_LOOKUP',
  'CATALOG_SCAN',
  'METADATA_FILTER',
  'SORT',
  'LIMIT',
  'COUNT',
  'GROUP_BY',
]);

const moviesFrom = (value: unknown): CatalogMovie[] =>
  Array.isArray(value) ? (value as CatalogMovie[]) : [];

const toDocuments = (operation: Operation, movies: CatalogMovie[]) =>
  movies.map((movie, index) => {
    const title = catalogMovieTitle(movie);
    const content = operation.type === 'CATALOG_SCAN'
      ? JSON.stringify({ id: movie.id ?? null, title })
      : JSON.stringify(movie).slice(0, 4_000);

    return {
      id: `catalog:${title}:${index}`,
      documentId: typeof movie.id === 'string' ? movie.id : `catalog:${title}`,
      title,
      content,
      sourceUri: typeof movie.wikipediaUrl === 'string' ? movie.wikipediaUrl : `catalog:${encodeURIComponent(title)}`,
      score: 1,
      metadata: { source: 'catalog', movieId: typeof movie.id === 'string' ? movie.id : null, structuredMatch: true },
    };
  });

const resultFor = (
  operation: Operation,
  movies: CatalogMovie[],
  extra: Record<string, unknown> = {},
): ExecutionResult => ({
  structuredData: { movies, ...extra },
  documents: toDocuments(operation, movies),
  metadata: { executor: 'catalog', operation: operation.type },
});

type ResolveEntity = (entity: string) => Promise<EntityResolutionResult>;

const exactRepositoryResolver = (repository: CatalogRepository): ResolveEntity => async (entity) => {
  const movie = await repository.findMovie(entity);
  if (!movie) return { resolved: false, needsClarification: false, confidence: 0, strategy: null, candidates: [] };
  const title = String(movie.title ?? entity);

  return { resolved: true, needsClarification: false, movieId: String(movie.id ?? title), title, confidence: 1, strategy: 'EXACT_TITLE', candidates: [], movie };
};

export const createCatalogExecutor = (repository: CatalogRepository, resolveEntity: ResolveEntity = exactRepositoryResolver(repository)): Executor => ({
  id: 'catalog',
  supports: (operation) => catalogOperations.has(operation.type),
  execute: async (operation, context) => {
    const startedAt = performance.now();
    const current = moviesFrom(context.accumulated.structuredData.movies);
    const cacheInput = { operation, movieIds: current.map(({ id }) => id) };
    const cached = await RetrievalCacheService.get<ExecutionResult>('catalog', cacheInput);
    if (cached) return { ...cached, metadata: { ...cached.metadata, cacheHit: true } };
    const complete = async (result: ExecutionResult): Promise<ExecutionResult> => {
      const timed = { ...result, metadata: { ...result.metadata, catalogLatencyMs: Math.round(performance.now() - startedAt), cacheHit: false } };
      await RetrievalCacheService.set('catalog', cacheInput, timed);

      return timed;
    };

    if (operation.type === 'ENTITY_LOOKUP') {
      const resolution = await resolveEntity(operation.entity);
      if (resolution.resolved)
        return complete({
          ...resultFor(operation, [resolution.movie]),
          structuredData: { movies: [resolution.movie], entityResolution: resolution },
          metadata: { executor: 'catalog', operation: operation.type, entityResolution: { confidence: resolution.confidence, strategy: resolution.strategy } },
        });

      const candidates = resolution.candidates.map(({ movie: _movie, ...candidate }) => candidate);
      const clarificationDocument = resolution.needsClarification ? [{
        id: `catalog:clarification:${operation.entity}`,
        documentId: `catalog:clarification:${operation.entity}`,
        title: 'Movie title clarification',
        content: JSON.stringify({ entity: operation.entity, needsClarification: true, candidates }),
        sourceUri: 'catalog:entity-resolution',
        score: resolution.confidence,
        metadata: { source: 'catalog', structuredMatch: true, entityResolution: true },
      }] : [];

      return complete({
        structuredData: { movies: [], entityResolution: { ...resolution, candidates } },
        documents: clarificationDocument,
        metadata: { executor: 'catalog', operation: operation.type, entityResolution: { confidence: resolution.confidence, strategy: resolution.strategy, needsClarification: resolution.needsClarification } },
      });
    }
    if (operation.type === 'CATALOG_SCAN')
      return complete(resultFor(operation, await repository.listMovies()));
    if (operation.type === 'METADATA_FILTER') {
      const filters = Object.assign({}, ...context.plan.executionPlan.operations
        .slice(0, context.operationIndex + 1)
        .filter((candidate): candidate is Extract<Operation, { type: 'METADATA_FILTER' }> => candidate.type === 'METADATA_FILTER')
        .map((candidate) => Object.fromEntries(Object.entries(candidate).filter(([key]) => key !== 'type')))) as CatalogFilters;

      return complete(resultFor(operation, await repository.filterMovies(filters)));
    }

    if (operation.type === 'SORT') {
      const ids = current.map(({ id }) => String(id)).filter(Boolean);

      return complete(resultFor(operation, await repository.sortMovies(operation.field, operation.direction, ids.length ? ids : undefined)));
    }
    if (operation.type === 'LIMIT')
      return complete(resultFor(operation, current.length ? current.slice(0, operation.limit) : await repository.limitMovies(operation.limit)));
    if (operation.type === 'COUNT') {
      const hasCurrentMovies = Object.hasOwn(context.accumulated.structuredData, 'movies');
      const count = hasCurrentMovies ? current.length : await repository.countMovies();

      return complete(resultFor(operation, current, { count }));
    }

    if (operation.type === 'GROUP_BY') {
      const groups = await repository.groupMovies(operation.field);

      return complete(resultFor(operation, current, { groups }));
    }

    return complete(resultFor(operation, current));
  },
});

export const CatalogExecutor = createCatalogExecutor(PostgresCatalogRepository, (entity) => EntityResolverService.resolve(entity));
