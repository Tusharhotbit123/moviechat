import {
  INTENT_CANDIDATE_HYPOTHESES,
  intentForHypothesis,
  type Intent,
} from '@/interfaces/query-understanding';
import { PipelineTrace } from '@/logger';
import { ModelManager } from './model-manager.service.js';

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
