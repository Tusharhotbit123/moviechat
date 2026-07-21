import type {
  AdaptiveRetrievalOutcome,
  RetrievalLayer,
  RetrievalProvider,
  RetrievalResult,
} from '@/interfaces/rag';
import { logger } from '@/logger';
import { ContextMergerService } from './context-merger.service.js';
import { IntentClassifierService } from './intent-classifier.service.js';
import {
  LocalKnowledgeProvider,
  SearxngProvider,
  TmdbAssetsProvider,
  TmdbProvider,
} from './providers/index.js';

const LOCAL_THRESHOLD = 0.85;
const ENRICHED_THRESHOLD = 0.9;

export class AdaptiveRetrievalService {
  private static providers: RetrievalProvider[] = [
    LocalKnowledgeProvider,
    TmdbProvider,
    SearxngProvider,
    TmdbAssetsProvider,
  ];

  static register(provider: RetrievalProvider): void {
    AdaptiveRetrievalService.providers = [
      ...AdaptiveRetrievalService.providers.filter((item) => item.id !== provider.id),
      provider,
    ].sort((a, b) => a.layer - b.layer);
  }

  static resetProviders(providers?: RetrievalProvider[]): void {
    AdaptiveRetrievalService.providers = providers ?? [
      LocalKnowledgeProvider,
      TmdbProvider,
      SearxngProvider,
      TmdbAssetsProvider,
    ];
  }

  static async retrieve(
    query: string,
    onStage?: (stage: 'database' | 'tmdb' | 'web' | 'assets') => void,
  ): Promise<AdaptiveRetrievalOutcome> {
    const intent = IntentClassifierService.classify(query);
    const results: RetrievalResult[] = [];
    let stoppedAfterLayer: RetrievalLayer = 1;
    await AdaptiveRetrievalService.runLayer(1, query, intent, results, onStage);
    let merged = ContextMergerService.merge(intent, results);

    const needsDeepResearch = intent.type === 'deep_research';
    const needsLiveInformation = intent.type === 'live_information';
    const needsAssets = intent.type === 'assets';
    const localIsSufficient = merged.confidence >= LOCAL_THRESHOLD;

    if (needsAssets) {
      stoppedAfterLayer = 4;
      await AdaptiveRetrievalService.runLayer(4, query, intent, results, onStage);
    } else {
      const needsTmdb =
        intent.requiresMetadata || needsDeepResearch || !localIsSufficient;
      if (needsTmdb) {
        stoppedAfterLayer = 2;
        await AdaptiveRetrievalService.runLayer(2, query, intent, results, onStage);
        merged = ContextMergerService.merge(intent, results);
      }
      const needsWeb =
        needsDeepResearch ||
        needsLiveInformation ||
        (merged.confidence < ENRICHED_THRESHOLD && !localIsSufficient);
      if (needsWeb) {
        stoppedAfterLayer = 3;
        await AdaptiveRetrievalService.runLayer(3, query, intent, results, onStage);
      }
    }

    merged = ContextMergerService.merge(intent, results);
    logger.info(
      {
        intent: intent.type,
        providers: results.map((result) => result.provider),
        confidence: merged.confidence,
        stoppedAfterLayer,
      },
      'Adaptive retrieval completed',
    );

    return { ...merged, stoppedAfterLayer };
  }

  private static async runLayer(
    layer: RetrievalLayer,
    query: string,
    intent: ReturnType<typeof IntentClassifierService.classify>,
    results: RetrievalResult[],
    onStage?: (stage: 'database' | 'tmdb' | 'web' | 'assets') => void,
  ): Promise<void> {
    const providers = AdaptiveRetrievalService.providers.filter(
      (provider) => provider.layer === layer && provider.supports(intent),
    );
    if (!providers.length) return;
    onStage?.(({ 1: 'database', 2: 'tmdb', 3: 'web', 4: 'assets' } as const)[layer]);
    for (const provider of providers) {
      try {
        results.push(await provider.search({ query, intent, priorResults: results }));
      } catch (error) {
        logger.warn({ error, provider: provider.id }, 'Retrieval provider failed');
      }
    }
  }
}
