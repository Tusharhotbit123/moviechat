import {
  INTENT_CANDIDATE_HYPOTHESES,
  intentForHypothesis,
  type Intent,
  type QueryEntity,
  type QueryEntityType,
} from '@/interfaces/query-understanding';
import { PipelineTrace } from '@/logger';
import { listCatalogAliasRecords } from '@/repositories/catalog';
import { ModelManager } from './model-manager.service.js';

const ENTITY_TYPE_HYPOTHESES = ['a film', 'a person', 'a fictional character'] as const;
const ENTITY_TYPE_BY_HYPOTHESIS: Record<
  (typeof ENTITY_TYPE_HYPOTHESES)[number],
  QueryEntityType
> = {
  'a film': 'MOVIE',
  'a person': 'PERSON',
  'a fictional character': 'CHARACTER',
};

export class IntentClassificationNetwork {
  static async classify(query: string): Promise<Intent> {
    const output = await ModelManager.getIntentModel();
    const result = await output(query, [...INTENT_CANDIDATE_HYPOTHESES], {
      hypothesis_template: 'This user request is about {}.',
    });
    const rankings = Object.freeze(
      result.labels.map((hypothesis, index) =>
        Object.freeze({
          intent: intentForHypothesis(hypothesis),
          confidence: result.scores[index] ?? 0,
        }),
      ),
    );
    const top = rankings[0];
    if (!top) throw new Error('Intent model returned no candidate hypotheses');
    PipelineTrace.classifier(rankings);

    return top.intent;
  }
}

export class EntityTypeClassificationNetwork {
  static async classify(
    entities: readonly QueryEntity[],
  ): Promise<readonly QueryEntity[]> {
    if (!entities.some(({ type }) => type === 'MOVIE')) return entities;
    const records = await listCatalogAliasRecords();

    return Promise.all(
      entities.map(async (entity) => {
        if (entity.type !== 'MOVIE') return entity;
        const matches = records.filter(({ title, aliases }) =>
          [title, ...aliases].some(
            (value) =>
              value.localeCompare(entity.name, undefined, { sensitivity: 'base' }) === 0,
          ),
        );
        const types = [...new Set(matches.map(({ type }) => type))];
        const catalogType = types[0];
        if (types.length === 1 && catalogType) return { ...entity, type: catalogType };
        if (
          types.length > 1 &&
          types.every((type) => type === 'ACTOR' || type === 'DIRECTOR')
        )
          return { ...entity, type: 'PERSON' };

        const model = await ModelManager.getIntentModel();
        const result = await model(entity.name, [...ENTITY_TYPE_HYPOTHESES], {
          hypothesis_template: '{}',
        });
        const hypothesis = result.labels[0];

        return hypothesis && hypothesis in ENTITY_TYPE_BY_HYPOTHESIS
          ? {
              ...entity,
              type: ENTITY_TYPE_BY_HYPOTHESIS[
                hypothesis as keyof typeof ENTITY_TYPE_BY_HYPOTHESIS
              ],
            }
          : entity;
      }),
    );
  }
}
