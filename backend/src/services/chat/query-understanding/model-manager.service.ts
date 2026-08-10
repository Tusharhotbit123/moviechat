import path from 'node:path';
import {
  env as transformersEnvironment,
  pipeline,
  type TextClassificationPipeline,
  type ZeroShotClassificationPipeline,
} from '@huggingface/transformers';
import { env } from '@/config/env.js';
import { INTENT_CANDIDATE_HYPOTHESES } from '@/interfaces/query-understanding';
import { validateLocalModelDirectory } from '@/utils/local-model-files.js';

export type ModelKind = 'intent' | 'emotion';

export type ModelManagerHealth = Readonly<{
  offline: true;
  modelRoot: string;
  intent: Readonly<{ path: string; exists: boolean; loaded: boolean }>;
  emotion: Readonly<{ path: string; exists: boolean; loaded: boolean }>;
}>;

type ModelLoaders = Readonly<{
  intent: (modelPath: string) => Promise<ZeroShotClassificationPipeline>;
  emotion: (modelPath: string) => Promise<TextClassificationPipeline>;
}>;

type ModelConfiguration = Readonly<{
  modelRoot: string;
  intentModelPath: string;
  emotionModelPath: string;
  loaders: ModelLoaders;
}>;

export type ModelManagerOverrides = Partial<
  Omit<ModelConfiguration, 'loaders'>
> & Readonly<{ loaders?: Partial<ModelLoaders> }>;

const localLoader = {
  intent: (modelPath: string) =>
    pipeline('zero-shot-classification', modelPath, {
      local_files_only: true,
      dtype: 'q8',
    }),
  emotion: (modelPath: string) =>
    pipeline('text-classification', modelPath, {
      local_files_only: true,
      dtype: 'q8',
    }),
} satisfies ModelLoaders;

const configuredModelPath = (value: string, name: string): string => {
  if (path.isAbsolute(value) || /^[a-z][a-z\d+.-]*:/iu.test(value))
    throw new Error(
      `${name} must be a relative local path beneath MODEL_ROOT; received "${value}"`,
    );

  const normalized = path.normalize(value);
  if (normalized === '..' || normalized.startsWith(`..${path.sep}`))
    throw new Error(`${name} must remain beneath MODEL_ROOT`);

  return normalized;
};

const defaultConfiguration = (): ModelConfiguration => ({
  modelRoot: path.resolve(env.MODEL_ROOT),
  intentModelPath: configuredModelPath(env.INTENT_MODEL_PATH, 'INTENT_MODEL_PATH'),
  emotionModelPath: configuredModelPath(env.EMOTION_MODEL_PATH, 'EMOTION_MODEL_PATH'),
  loaders: localLoader,
});

let configuration = defaultConfiguration();
let intentModel: Promise<ZeroShotClassificationPipeline> | undefined;
let emotionModel: Promise<TextClassificationPipeline> | undefined;

const applyOfflineEnvironment = (): void => {
  transformersEnvironment.allowLocalModels = true;
  transformersEnvironment.allowRemoteModels = false;
  transformersEnvironment.localModelPath = `${configuration.modelRoot}${path.sep}`;
};

const absoluteModelPath = (kind: ModelKind): string =>
  path.join(
    configuration.modelRoot,
    kind === 'intent'
      ? configuration.intentModelPath
      : configuration.emotionModelPath,
  );

const assertDirectory = async (kind: ModelKind): Promise<void> => {
  const modelPath = absoluteModelPath(kind);
  const validation = await validateLocalModelDirectory(modelPath);
  if (validation.valid) return;
  const label = kind === 'intent' ? 'intent' : 'emotion';
  throw new Error(
    `Missing local ${label} model.\n\n`
    + 'Run:\n\n'
    + 'pnpm download-models\n\n'
    + `Expected location:\n\n${modelPath}\n\n`
    + `Missing required files: ${validation.missingFiles.join(', ') || 'model directory'}.\n`
    + 'Remote model downloads are disabled.',
  );
};

const wrapLoadError = (kind: ModelKind, error: unknown): Error =>
  new Error(
    `Failed to load local ${kind} model from "${absoluteModelPath(kind)}": ${
      error instanceof Error ? error.message : 'unknown model error'
    }. Remote model downloads are disabled.`,
    { cause: error },
  );

export class ModelManager {
  static configure(overrides: ModelManagerOverrides = {}): void {
    if (intentModel || emotionModel)
      throw new Error('ModelManager cannot be reconfigured after models are loaded');
    configuration = {
      modelRoot: path.resolve(overrides.modelRoot ?? configuration.modelRoot),
      intentModelPath: configuredModelPath(
        overrides.intentModelPath ?? configuration.intentModelPath,
        'INTENT_MODEL_PATH',
      ),
      emotionModelPath: configuredModelPath(
        overrides.emotionModelPath ?? configuration.emotionModelPath,
        'EMOTION_MODEL_PATH',
      ),
      loaders: {
        intent: overrides.loaders?.intent ?? configuration.loaders.intent,
        emotion: overrides.loaders?.emotion ?? configuration.loaders.emotion,
      },
    };
    applyOfflineEnvironment();
  }

  static async validateConfiguration(): Promise<void> {
    applyOfflineEnvironment();
    await Promise.all([assertDirectory('intent'), assertDirectory('emotion')]);
  }

  static async getIntentModel(): Promise<ZeroShotClassificationPipeline> {
    applyOfflineEnvironment();
    await assertDirectory('intent');
    intentModel ??= configuration.loaders
      .intent(configuration.intentModelPath)
      .catch((error: unknown) => {
        throw wrapLoadError('intent', error);
      });

    return intentModel;
  }

  static async getEmotionModel(): Promise<TextClassificationPipeline> {
    applyOfflineEnvironment();
    await assertDirectory('emotion');
    emotionModel ??= configuration.loaders
      .emotion(configuration.emotionModelPath)
      .catch((error: unknown) => {
        throw wrapLoadError('emotion', error);
      });

    return emotionModel;
  }

  static async warmup(): Promise<void> {
    const [intent, emotion] = await Promise.all([
      ModelManager.getIntentModel(),
      ModelManager.getEmotionModel(),
    ]);
    await intent('warmup', [...INTENT_CANDIDATE_HYPOTHESES], {
      hypothesis_template: 'This user request is about {}.',
    });
    await emotion('warmup');
  }

  static async healthCheck(): Promise<ModelManagerHealth> {
    const exists = async (kind: ModelKind) => {
      try {
        await assertDirectory(kind);

        return true;
      } catch {
        return false;
      }
    };
    const [intentExists, emotionExists] = await Promise.all([
      exists('intent'),
      exists('emotion'),
    ]);

    return Object.freeze({
      offline: true,
      modelRoot: configuration.modelRoot,
      intent: Object.freeze({
        path: absoluteModelPath('intent'),
        exists: intentExists,
        loaded: intentModel !== undefined,
      }),
      emotion: Object.freeze({
        path: absoluteModelPath('emotion'),
        exists: emotionExists,
        loaded: emotionModel !== undefined,
      }),
    });
  }

  static async dispose(): Promise<void> {
    const loaded = await Promise.allSettled([
      intentModel,
      emotionModel,
    ].filter(
      (model): model is
        | Promise<ZeroShotClassificationPipeline>
        | Promise<TextClassificationPipeline> => model !== undefined,
    ));
    await Promise.all(
      loaded
        .filter(
          (
            item,
          ): item is PromiseFulfilledResult<
            ZeroShotClassificationPipeline | TextClassificationPipeline
          > => item.status === 'fulfilled',
        )
        .map(({ value }) => value.dispose()),
    );
    intentModel = undefined;
    emotionModel = undefined;
  }

  static async reset(overrides: ModelManagerOverrides = {}): Promise<void> {
    await ModelManager.dispose();
    configuration = defaultConfiguration();
    ModelManager.configure(overrides);
  }
}

applyOfflineEnvironment();
