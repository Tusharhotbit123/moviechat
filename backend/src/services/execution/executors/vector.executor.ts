import type { Executor } from '@/interfaces/execution';
import type {
  AdaptiveRetrievalOutcome,
  IntentClassification,
} from '@/interfaces/rag';
import { Intent, type QueryPlan } from '@/interfaces/query-understanding';
import { ContextMergerService } from '@/services/rag/context-merger.service.js';
import { searchLocalKnowledge } from '@/services/rag/providers/local-knowledge.provider.js';
import { RetrievalCacheService } from '@/services/cache';

const toRetrievalIntent = (plan: QueryPlan): IntentClassification => {
  const metadataIntents = new Set<Intent>([Intent.MOVIE_FACT, Intent.DISCOVERY]);

  return {
    type: metadataIntents.has(plan.intent) ? 'metadata' : 'knowledge',
    preferredLayers: [1],
    requiresMetadata: metadataIntents.has(plan.intent),
    requiresFreshness: plan.intent === Intent.DISCOVERY,
    requestedAssets: [],
  };
};

export const executeVectorRetrieval = async (
  plan: QueryPlan,
  onStage?: (stage: 'database' | 'tmdb' | 'web' | 'assets') => void,
  movieIds?: string[],
  sections?: string[],
): Promise<AdaptiveRetrievalOutcome> => {
  const intent = toRetrievalIntent(plan);
  onStage?.('database');
  const local = await searchLocalKnowledge({
    query: plan.rewrittenQuery,
    intent,
    priorResults: [],
  }, movieIds?.length || sections?.length ? { ...(movieIds?.length ? { movieIds } : {}), ...(sections?.length ? { sections } : {}) } : undefined);

  return { ...ContextMergerService.merge(intent, [local]), stoppedAfterLayer: 1 };
};

export const VectorExecutor: Executor = {
  id: 'vector',
  supports: (operation) => operation.type === 'VECTOR_SEARCH',
  execute: async (operation, context) => {
    const startedAt = performance.now();
    const movies = Array.isArray(context.accumulated.structuredData.movies)
      ? context.accumulated.structuredData.movies as Array<Record<string, unknown>> : [];
    const movieIds = movies.map(({ id }) => String(id ?? '')).filter(Boolean);
    const restrictedByCatalog = Object.hasOwn(context.accumulated.structuredData, 'movies');
    const summarySections = /^(?:summary|overview|synopsis|plot|ending)$/i.test(context.plan.section ?? '') ? ['Lead', 'Plot'] : undefined;
    if (restrictedByCatalog && !movieIds.length)
      return { structuredData: {}, documents: [], metadata: { executor: 'vector', operation: operation.type, vectorLatencyMs: Math.round(performance.now() - startedAt), restrictedByCatalog: true, candidateMovieCount: 0 } };
    const cacheInput = { query: context.plan.rewrittenQuery, movieIds, sections: summarySections, operation };
    const cached = await RetrievalCacheService.get<Awaited<ReturnType<typeof executeVectorRetrieval>>>('vector', cacheInput);
    if (cached) return { structuredData: cached.structuredData, documents: cached.chunks, metadata: { executor: 'vector', operation: operation.type, confidence: cached.confidence, stoppedAfterLayer: cached.stoppedAfterLayer, vectorLatencyMs: Math.round(performance.now() - startedAt), restrictedByCatalog, candidateMovieCount: movieIds.length, cacheHit: true } };
    const outcome = await executeVectorRetrieval(context.plan, undefined, movieIds, summarySections);
    await RetrievalCacheService.set('vector', cacheInput, outcome);

    return {
      structuredData: outcome.structuredData,
      documents: outcome.chunks,
      metadata: {
        executor: 'vector',
        operation: operation.type,
        confidence: outcome.confidence,
        stoppedAfterLayer: outcome.stoppedAfterLayer,
        vectorLatencyMs: Math.round(performance.now() - startedAt),
        restrictedByCatalog,
        candidateMovieCount: movieIds.length,
        cacheHit: false,
      },
    };
  },
};
