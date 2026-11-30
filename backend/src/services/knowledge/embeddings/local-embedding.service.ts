import path from 'node:path';
import {
  env as transformersEnvironment,
  pipeline,
  type FeatureExtractionPipeline,
} from '@huggingface/transformers';
import { env } from '@/config/env.js';
import { validateLocalModelDirectory } from '@/services/knowledge/embeddings/local-model-files.js';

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
const DATABASE_VECTOR_DIMENSIONS = 384;

const applyOfflineEnvironment = (): void => {
  transformersEnvironment.allowLocalModels = true;
  transformersEnvironment.allowRemoteModels = false;
  transformersEnvironment.localModelPath = `${modelRoot}${path.sep}`;
};

/**
 * ctx1: ~700-character chunks embedded with a "Title (Year) — Section" header.
 * ctx2: as ctx1, without reference-list sections, poster/layout infobox fields
 * or photo captions; decimals and file names kept whole; short tails merged.
 */
export const CHUNK_FORMAT = 'ctx2';

export class LocalEmbeddingService {
  static readonly model = modelPath;
  static readonly dimensions = env.EMBEDDING_DIMENSIONS;
  /**
   * Identifies how stored vectors were produced. Bump CHUNK_FORMAT when the
   * embedded text changes, so retrieval never mixes old and new vectors and
   * ingestion re-embeds unchanged pages.
   */
  static readonly fingerprint = `${LocalEmbeddingService.model}@${LocalEmbeddingService.dimensions}+${CHUNK_FORMAT}`;
  private static extractor: Promise<FeatureExtractionPipeline> | undefined;

  static async validateConfiguration(): Promise<void> {
    if (LocalEmbeddingService.dimensions !== DATABASE_VECTOR_DIMENSIONS)
      throw new Error(
        `EMBEDDING_DIMENSIONS must be ${DATABASE_VECTOR_DIMENSIONS} for the current database vector schema; received ${LocalEmbeddingService.dimensions}`,
      );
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
      if (vector.length > LocalEmbeddingService.dimensions)
        return vector.slice(0, LocalEmbeddingService.dimensions);

      return [
        ...vector,
        ...new Array<number>(LocalEmbeddingService.dimensions - vector.length).fill(0),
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
