import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { env as transformersEnvironment } from '@huggingface/transformers';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { env } from '@/config/env.js';
import {
  INTENT_CANDIDATE_HYPOTHESES,
  INTENT_HYPOTHESES,
  Intent,
} from '@/interfaces/query-understanding';
import {
  EmotionClassificationNetwork,
  IntentClassificationNetwork,
  ModelManager,
} from '@/services/query-understanding';

const createModelFixture = async (directory: string): Promise<void> => {
  await mkdir(path.join(directory, 'onnx'), { recursive: true });
  await Promise.all([
    writeFile(path.join(directory, 'config.json'), '{}'),
    writeFile(path.join(directory, 'tokenizer.json'), '{}'),
    writeFile(path.join(directory, 'tokenizer_config.json'), '{}'),
    writeFile(path.join(directory, 'onnx', 'model_quantized.onnx'), 'fixture'),
  ]);
};

type CallableModel = {
  (...arguments_: unknown[]): Promise<unknown>;
  dispose: () => Promise<void>;
};

const classifier = (output: unknown): CallableModel => {
  const callable = vi.fn().mockResolvedValue(output) as unknown as CallableModel;
  callable.dispose = vi.fn().mockResolvedValue(undefined);

  return callable;
};

describe('ModelManager', () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'moviechat-models-'));
    await Promise.all([
      createModelFixture(path.join(root, 'intent')),
      createModelFixture(path.join(root, 'emotion')),
    ]);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await ModelManager.reset();
    await rm(root, { recursive: true, force: true });
  });

  it('loads exclusively from local paths and caches singleton model instances', async () => {
    const intent = classifier({
      labels: [INTENT_HYPOTHESES[1]?.hypothesis],
      scores: [0.9],
    });
    const emotion = classifier([{ label: 'neutral', score: 0.8 }]);
    const loadIntent = vi.fn().mockResolvedValue(intent);
    const loadEmotion = vi.fn().mockResolvedValue(emotion);
    await ModelManager.reset({
      modelRoot: root,
      intentModelPath: 'intent',
      emotionModelPath: 'emotion',
      loaders: {
        intent: loadIntent,
        emotion: loadEmotion,
      },
    });

    const [first, second] = await Promise.all([
      ModelManager.getIntentModel(),
      ModelManager.getIntentModel(),
    ]);
    await ModelManager.getEmotionModel();

    expect(first).toBe(second);
    expect(loadIntent).toHaveBeenCalledOnce();
    expect(loadIntent).toHaveBeenCalledWith('intent');
    expect(loadEmotion).toHaveBeenCalledWith('emotion');
    expect(transformersEnvironment.allowRemoteModels).toBe(false);
    expect(transformersEnvironment.allowLocalModels).toBe(true);
    expect(transformersEnvironment.localModelPath).toBe(`${root}${path.sep}`);
  });

  it('warms both models and exposes immutable health information', async () => {
    const intent = classifier({
      labels: [INTENT_HYPOTHESES[1]?.hypothesis],
      scores: [0.9],
    });
    const emotion = classifier([{ label: 'neutral', score: 0.8 }]);
    await ModelManager.reset({
      modelRoot: root,
      loaders: {
        intent: vi.fn().mockResolvedValue(intent),
        emotion: vi.fn().mockResolvedValue(emotion),
      },
    });

    await ModelManager.warmup();
    const health = await ModelManager.healthCheck();

    expect(intent).toHaveBeenCalledOnce();
    expect(intent).toHaveBeenCalledWith(
      'warmup',
      [...INTENT_CANDIDATE_HYPOTHESES],
      { hypothesis_template: 'This user request is about {}.' },
    );
    expect(emotion).toHaveBeenCalledOnce();
    expect(health).toMatchObject({
      offline: true,
      modelRoot: root,
      intent: { exists: true, loaded: true },
      emotion: { exists: true, loaded: true },
    });
    expect(Object.isFrozen(health)).toBe(true);
  });

  it('fails meaningfully when a configured model is missing', async () => {
    await ModelManager.reset({
      modelRoot: root,
      emotionModelPath: 'missing-emotion',
    });

    await expect(ModelManager.validateConfiguration()).rejects.toThrow(
      /Missing local emotion model.*pnpm download-models.*Remote model downloads are disabled/su,
    );
  });

  it('rejects remote URLs and paths escaping MODEL_ROOT', async () => {
    await expect(
      ModelManager.reset({ intentModelPath: 'https://huggingface.co/model' }),
    ).rejects.toThrow('INTENT_MODEL_PATH must be a relative local path');
    await expect(
      ModelManager.reset({ intentModelPath: '../outside' }),
    ).rejects.toThrow('INTENT_MODEL_PATH must remain beneath MODEL_ROOT');
  });

  it('is the sole model source for both neural classifiers', async () => {
    const neuralEnabled = env.QUERY_ANALYSIS_NEURAL_ENABLED;
    env.QUERY_ANALYSIS_NEURAL_ENABLED = true;
    const intent = classifier({
      labels: [INTENT_HYPOTHESES[5]?.hypothesis],
      scores: [0.91],
    });
    const emotion = classifier([{ label: 'JOY', score: 0.87 }]);
    const getIntentModel = vi.spyOn(ModelManager, 'getIntentModel').mockResolvedValue(
      intent as Awaited<ReturnType<typeof ModelManager.getIntentModel>>,
    );
    const getEmotionModel = vi.spyOn(ModelManager, 'getEmotionModel').mockResolvedValue(
      emotion as Awaited<ReturnType<typeof ModelManager.getEmotionModel>>,
    );

    try {
      await expect(IntentClassificationNetwork.classify('suggest a film')).resolves.toEqual({
        label: Intent.RECOMMENDATION,
        confidence: 0.91,
        rankings: [{ intent: Intent.RECOMMENDATION, confidence: 0.91 }],
      });
      await expect(EmotionClassificationNetwork.classify('great')).resolves.toEqual({
        label: 'joy',
        confidence: 0.87,
      });
      expect(getIntentModel).toHaveBeenCalledOnce();
      expect(intent).toHaveBeenCalledWith(
        'suggest a film',
        [...INTENT_CANDIDATE_HYPOTHESES],
        { hypothesis_template: 'This user request is about {}.' },
      );
      expect(getEmotionModel).toHaveBeenCalledOnce();
    } finally {
      env.QUERY_ANALYSIS_NEURAL_ENABLED = neuralEnabled;
    }
  });
});
