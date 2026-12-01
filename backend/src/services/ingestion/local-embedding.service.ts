import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import { env as transformersEnvironment, pipeline, type FeatureExtractionPipeline } from '@huggingface/transformers';
import { env } from '@/config/env.js';

/** Offline MiniLM embeddings for chunks (ingestion) and questions (chat). */
export class LocalEmbeddingService {

  private static readonly root = path.resolve(env.MODEL_ROOT);
  static readonly model = LocalEmbeddingService.relativeModelPath(env.LOCAL_EMBEDDING_MODEL);
  static readonly dimensions = env.EMBEDDING_DIMENSIONS;
  /** How stored vectors were made; bump the `ctx` suffix when the embedded chunk text changes. */
  static readonly fingerprint = `${LocalEmbeddingService.model}@${LocalEmbeddingService.dimensions}+ctx2`;
  private static extractor: Promise<FeatureExtractionPipeline> | undefined;

  static async validateConfiguration(): Promise<void> {

    if (LocalEmbeddingService.dimensions !== 384)
      throw new Error(`EMBEDDING_DIMENSIONS must be 384 for the database vector schema; received ${LocalEmbeddingService.dimensions}`);
    LocalEmbeddingService.offline();
    const directory = path.join(LocalEmbeddingService.root, LocalEmbeddingService.model);
    const missing: string[] = [];
    for (const file of ['config.json', 'tokenizer.json', 'tokenizer_config.json', path.join('onnx', 'model_quantized.onnx')]) {

      try {

        await access(path.join(directory, file));

      } catch {

        missing.push(file);

      }

    }

    if (!missing.includes('config.json')) {

      try {

        JSON.parse(await readFile(path.join(directory, 'config.json'), 'utf8'));

      } catch {

        missing.push('config.json (invalid JSON)');

      }

    }

    if (!missing.length) return;
    throw new Error(
      `Missing local embedding model at ${directory}. Missing files: ${missing.join(', ')}. Remote model downloads are disabled.`,
    );

  }

  static async embed(texts: string[]): Promise<number[][]> {

    if (!texts.length) return [];
    LocalEmbeddingService.offline();
    LocalEmbeddingService.extractor ??= LocalEmbeddingService.validateConfiguration().then(() =>
      pipeline('feature-extraction', LocalEmbeddingService.model, { dtype: 'q8', local_files_only: true }));
    const output = await (await LocalEmbeddingService.extractor)(texts, { pooling: 'mean', normalize: true });
    const size = LocalEmbeddingService.dimensions;

    return (output.tolist() as number[][]).map((vector) =>
      vector.length > size ? vector.slice(0, size) : [...vector, ...new Array<number>(size - vector.length).fill(0)]);

  }

  private static relativeModelPath(value: string): string {

    const normalized = path.normalize(value);
    if (path.isAbsolute(value) || /^[a-z][a-z\d+.-]*:/iu.test(value) || normalized === '..' || normalized.startsWith(`..${path.sep}`))
      throw new Error(`LOCAL_EMBEDDING_MODEL must be a relative path beneath MODEL_ROOT; received "${value}"`);

    return normalized;

  }

  private static offline(): void {

    transformersEnvironment.allowLocalModels = true;
    transformersEnvironment.allowRemoteModels = false;
    transformersEnvironment.localModelPath = `${LocalEmbeddingService.root}${path.sep}`;

  }

}
