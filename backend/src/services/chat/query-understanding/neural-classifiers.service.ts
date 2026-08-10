import { env } from '@/config/env.js';
import {
  INTENT_CANDIDATE_HYPOTHESES,
  intentForHypothesis,
  type Intent,
} from '@/interfaces/query-understanding';
import { PipelineTrace } from '@/logger';
import { ModelManager } from './model-manager.service.js';

export type Classification = Readonly<{ label: string; confidence: number }>;
export type IntentRanking = Readonly<{
  intent: Intent;
  confidence: number;
}>;
export type NeuralIntentClassification = Readonly<{
  label: Intent;
  confidence: number;
  rankings: readonly IntentRanking[];
}>;

export class IntentClassificationNetwork {
  static readonly model = env.INTENT_MODEL_PATH;

  static async classify(query: string): Promise<NeuralIntentClassification> {
    const output = await ModelManager.getIntentModel();
    const result = await output(query, [...INTENT_CANDIDATE_HYPOTHESES], {
      hypothesis_template: 'This user request is about {}.',
    });
    const rankings = Object.freeze(
      result.labels.map((hypothesis, index) => Object.freeze({
        intent: intentForHypothesis(hypothesis),
        confidence: result.scores[index] ?? 0,
      })),
    );
    const top = rankings[0];
    if (!top) throw new Error('Intent model returned no candidate hypotheses');
    PipelineTrace.classifier(rankings);

    return Object.freeze({
      label: top.intent,
      confidence: top.confidence,
      rankings,
    });
  }
}

export class EmotionClassificationNetwork {
  static readonly model = env.EMOTION_MODEL_PATH;

  static async classify(query: string): Promise<Classification> {
    const output = await ModelManager.getEmotionModel();
    const [result] = await output(query);

    return {
      label: result?.label.toLocaleLowerCase() ?? 'neutral',
      confidence: result?.score ?? 0,
    };
  }
}
