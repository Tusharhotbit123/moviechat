import path from 'node:path';
import {
  env as transformersEnvironment,
  pipeline,
  type ZeroShotClassificationPipeline,
} from '@huggingface/transformers';
import { env } from '@/config/env.js';
import { INTENT_CANDIDATE_HYPOTHESES } from '@/interfaces/query-understanding';
import { validateLocalModelDirectory } from '@/utils/local-model-files.js';

type ModelLoader = (modelPath: string) => Promise<ZeroShotClassificationPipeline>;

export type ModelManagerOverrides = Readonly<{
  modelRoot?: string;
  intentModelPath?: string;
  loader?: ModelLoader;
}>;

const localLoader: ModelLoader = (modelPath) =>
  pipeline('zero-shot-classification', modelPath, {
    local_files_only: true,
    dtype: 'q8',
  });

const configuredPath = (value: string): string => {
  if (path.isAbsolute(value) || /^[a-z][a-z\d+.-]*:/iu.test(value))
    throw new Error(
      `INTENT_MODEL_PATH must be relative to MODEL_ROOT; received "${value}"`,
    );
  const normalized = path.normalize(value);
  if (normalized === '..' || normalized.startsWith(`..${path.sep}`))
    throw new Error('INTENT_MODEL_PATH must remain beneath MODEL_ROOT');

  return normalized;
};

let configuration = {
  modelRoot: path.resolve(env.MODEL_ROOT),
  intentModelPath: configuredPath(env.INTENT_MODEL_PATH),
  loader: localLoader,
};
let intentModel: Promise<ZeroShotClassificationPipeline> | undefined;

const applyOfflineEnvironment = (): void => {
  transformersEnvironment.allowLocalModels = true;
  transformersEnvironment.allowRemoteModels = false;
  transformersEnvironment.localModelPath = `${configuration.modelRoot}${path.sep}`;
};

const modelPath = (): string =>
  path.join(configuration.modelRoot, configuration.intentModelPath);

const assertModel = async (): Promise<void> => {
  const validation = await validateLocalModelDirectory(modelPath());
  if (!validation.valid)
    throw new Error(
      `Missing local intent model. Run pnpm download-models. Expected ${modelPath()}. ` +
        `Missing: ${validation.missingFiles.join(', ') || 'model directory'}. Remote downloads are disabled.`,
    );
};

export class ModelManager {
  static configure(overrides: ModelManagerOverrides = {}): void {
    if (intentModel)
      throw new Error('ModelManager cannot be reconfigured after the model is loaded');
    configuration = {
      modelRoot: path.resolve(overrides.modelRoot ?? configuration.modelRoot),
      intentModelPath: configuredPath(
        overrides.intentModelPath ?? configuration.intentModelPath,
      ),
      loader: overrides.loader ?? configuration.loader,
    };
    applyOfflineEnvironment();
  }

  static async validateConfiguration(): Promise<void> {
    applyOfflineEnvironment();
    await assertModel();
  }

  static async getIntentModel(): Promise<ZeroShotClassificationPipeline> {
    applyOfflineEnvironment();
    await assertModel();
    intentModel ??= configuration
      .loader(configuration.intentModelPath)
      .catch((error: unknown) => {
        throw new Error(
          `Failed to load local intent model from "${modelPath()}": ${error instanceof Error ? error.message : 'unknown error'}. Remote downloads are disabled.`,
          { cause: error },
        );
      });

    return intentModel;
  }

  static async warmup(): Promise<void> {
    const model = await ModelManager.getIntentModel();
    await model('warmup', [...INTENT_CANDIDATE_HYPOTHESES], {
      hypothesis_template: 'This user request is about {}.',
    });
  }

  static async healthCheck() {
    let exists = true;
    try {
      await assertModel();
    } catch {
      exists = false;
    }

    return Object.freeze({
      offline: true,
      modelRoot: configuration.modelRoot,
      intent: Object.freeze({
        path: modelPath(),
        exists,
        loaded: intentModel !== undefined,
      }),
    });
  }

  static async dispose(): Promise<void> {
    const model = intentModel ? await intentModel.catch(() => undefined) : undefined;
    await model?.dispose();
    intentModel = undefined;
  }

  static async reset(overrides: ModelManagerOverrides = {}): Promise<void> {
    await ModelManager.dispose();
    configuration = {
      modelRoot: path.resolve(env.MODEL_ROOT),
      intentModelPath: configuredPath(env.INTENT_MODEL_PATH),
      loader: localLoader,
    };
    ModelManager.configure(overrides);
  }
}

applyOfflineEnvironment();
