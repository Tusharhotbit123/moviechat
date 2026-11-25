import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { env as transformersEnvironment } from '@huggingface/transformers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  INTENT_CANDIDATE_HYPOTHESES,
  INTENT_HYPOTHESES,
  Intent,
} from '@/interfaces/query-understanding';
import * as CatalogRepository from '@/repositories/catalog';
import { ModelManager } from '@/services/chat/query-understanding/model-manager.service.js';
import {
  EntityTypeClassificationNetwork,
  IntentClassificationNetwork,
} from '@/services/chat/query-understanding/neural-classifiers.service.js';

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
    await createModelFixture(path.join(root, 'intent'));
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
    const loadIntent = vi.fn().mockResolvedValue(intent);
    await ModelManager.reset({
      modelRoot: root,
      intentModelPath: 'intent',
      loader: loadIntent,
    });

    const [first, second] = await Promise.all([
      ModelManager.getIntentModel(),
      ModelManager.getIntentModel(),
    ]);

    expect(first).toBe(second);
    expect(loadIntent).toHaveBeenCalledOnce();
    expect(loadIntent).toHaveBeenCalledWith('intent');
    expect(transformersEnvironment.allowRemoteModels).toBe(false);
    expect(transformersEnvironment.allowLocalModels).toBe(true);
    expect(transformersEnvironment.localModelPath).toBe(`${root}${path.sep}`);
  });

  it('warms the intent model and exposes immutable health information', async () => {
    const intent = classifier({
      labels: [INTENT_HYPOTHESES[1]?.hypothesis],
      scores: [0.9],
    });
    await ModelManager.reset({
      modelRoot: root,
      loader: vi.fn().mockResolvedValue(intent),
    });

    await ModelManager.warmup();
    const health = await ModelManager.healthCheck();

    expect(intent).toHaveBeenCalledOnce();
    expect(intent).toHaveBeenCalledWith('warmup', [...INTENT_CANDIDATE_HYPOTHESES], {
      hypothesis_template: 'This user request is about {}.',
    });
    expect(health).toMatchObject({
      offline: true,
      modelRoot: root,
      intent: { exists: true, loaded: true },
    });
    expect(Object.isFrozen(health)).toBe(true);
  });

  it('fails meaningfully when a configured model is missing', async () => {
    await ModelManager.reset({
      modelRoot: root,
      intentModelPath: 'missing-intent',
    });

    await expect(ModelManager.validateConfiguration()).rejects.toThrow(
      /Missing local intent model.*pnpm download-models.*Remote downloads are disabled/su,
    );
  });

  it('rejects remote URLs and paths escaping MODEL_ROOT', async () => {
    await expect(
      ModelManager.reset({ intentModelPath: 'https://huggingface.co/model' }),
    ).rejects.toThrow('INTENT_MODEL_PATH must be relative to MODEL_ROOT');
    await expect(ModelManager.reset({ intentModelPath: '../outside' })).rejects.toThrow(
      'INTENT_MODEL_PATH must remain beneath MODEL_ROOT',
    );
  });

  it('is the sole model source for intent classification', async () => {
    const intent = classifier({
      labels: [INTENT_HYPOTHESES[5]?.hypothesis],
      scores: [0.91],
    });
    const getIntentModel = vi
      .spyOn(ModelManager, 'getIntentModel')
      .mockResolvedValue(
        intent as Awaited<ReturnType<typeof ModelManager.getIntentModel>>,
      );

    try {
      await expect(IntentClassificationNetwork.classify('suggest a film')).resolves.toBe(
        Intent.RECOMMENDATION,
      );
      expect(getIntentModel).toHaveBeenCalledOnce();
      expect(intent).toHaveBeenCalledWith(
        'suggest a film',
        [...INTENT_CANDIDATE_HYPOTHESES],
        { hypothesis_template: 'This user request is about {}.' },
      );
    } finally {
      getIntentModel.mockRestore();
    }
  });

  it('uses catalog entity types before model classification', async () => {
    vi.spyOn(CatalogRepository, 'listCatalogAliasRecords').mockResolvedValue([
      { id: 'movie', type: 'MOVIE', title: 'The Dark Knight', aliases: [], metadata: {} },
      {
        id: 'person',
        type: 'DIRECTOR',
        title: 'Christopher Nolan',
        aliases: [],
        metadata: {},
      },
    ]);
    const model = vi.spyOn(ModelManager, 'getIntentModel');

    await expect(
      EntityTypeClassificationNetwork.classify([
        { type: 'MOVIE', name: 'The Dark Knight' },
        { type: 'MOVIE', name: 'Christopher Nolan' },
      ]),
    ).resolves.toEqual([
      { type: 'MOVIE', name: 'The Dark Knight' },
      { type: 'DIRECTOR', name: 'Christopher Nolan' },
    ]);
    expect(model).not.toHaveBeenCalled();
  });

  it('uses the local classifier when the catalog cannot type an entity', async () => {
    vi.spyOn(CatalogRepository, 'listCatalogAliasRecords').mockResolvedValue([]);
    const entityModel = classifier({
      labels: ['a fictional character', 'a film', 'a person'],
      scores: [0.8, 0.15, 0.05],
    });
    vi.spyOn(ModelManager, 'getIntentModel').mockResolvedValue(
      entityModel as Awaited<ReturnType<typeof ModelManager.getIntentModel>>,
    );

    await expect(
      EntityTypeClassificationNetwork.classify([{ type: 'MOVIE', name: 'Wolverine' }]),
    ).resolves.toEqual([{ type: 'CHARACTER', name: 'Wolverine' }]);
    expect(entityModel).toHaveBeenCalledWith(
      'Wolverine',
      ['a film', 'a person', 'a fictional character'],
      { hypothesis_template: '{}' },
    );
  });
});
