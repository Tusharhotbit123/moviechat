import path from 'node:path';
import {
  env as transformersEnvironment,
  pipeline,
  type FeatureExtractionPipeline,
} from '@huggingface/transformers';
import { env } from '@/config/env.js';
import { validateLocalModelDirectory } from '@/services/query-understanding/local-model-files.js';

const modelRoot = path.resolve(env.MODEL_ROOT);

const configuredModelPath = (value: string): string => {
  if (path.isAbsolute(value) || /^[a-z][a-z\d+.-]*:/iu.test(value))
    throw new Error(
      `LOCAL_EMBEDDING_MODEL must be a relative local path beneath MODEL_ROOT; received "${value}"`,
    );

  const normalized = path.normalize(value);
  if (normalized === '..' || normalized.startsWith(`..${path.sep}`))
    throw new Error('LOCAL_EMBEDDING_MODEL must remain beneath MODEL_ROOT');

  return normalized;
};

const modelPath = configuredModelPath(env.LOCAL_EMBEDDING_MODEL);
const absoluteModelPath = path.join(modelRoot, modelPath);

const applyOfflineEnvironment = (): void => {
  transformersEnvironment.allowLocalModels = true;
  transformersEnvironment.allowRemoteModels = false;
  transformersEnvironment.localModelPath = `${modelRoot}${path.sep}`;
};

export class LocalEmbeddingService {
  static readonly model = modelPath;
  private static extractor: Promise<FeatureExtractionPipeline> | undefined;

  static async validateConfiguration(): Promise<void> {
    applyOfflineEnvironment();
    const validation = await validateLocalModelDirectory(absoluteModelPath);
    if (validation.valid) return;

    throw new Error(
      `Missing local embedding model.\n\n` +
        'Run:\n\n' +
        'pnpm download-models\n\n' +
        `Expected location:\n\n${absoluteModelPath}\n\n` +
        `Missing required files: ${validation.missingFiles.join(', ') || 'model directory'}.\n` +
        'Remote model downloads are disabled.',
    );
  }

  static async embed(texts: string[]): Promise<number[][]> {
    if (!texts.length) return [];

    const extractor = await LocalEmbeddingService.getExtractor();
    const output = await extractor(texts, { pooling: 'mean', normalize: true });
    const vectors = output.tolist() as number[][];

    return vectors.map((vector) => {
      if (vector.length > env.EMBEDDING_DIMENSIONS)
        return vector.slice(0, env.EMBEDDING_DIMENSIONS);

      return [
        ...vector,
        ...new Array<number>(env.EMBEDDING_DIMENSIONS - vector.length).fill(0),
      ];
    });
  }

  private static getExtractor(): Promise<FeatureExtractionPipeline> {
    applyOfflineEnvironment();
    LocalEmbeddingService.extractor ??=
      LocalEmbeddingService.validateConfiguration().then(() =>
        pipeline('feature-extraction', LocalEmbeddingService.model, {
          dtype: 'q8',
          local_files_only: true,
        }),
      );

    return LocalEmbeddingService.extractor;
  }
}
