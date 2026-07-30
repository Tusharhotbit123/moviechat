import { cp, mkdtemp, mkdir, rename, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  env as transformersEnvironment,
  pipeline,
  type PipelineType,
} from '@huggingface/transformers';
import { validateLocalModelDirectory } from '../src/services/query-understanding/local-model-files.js';

type ModelSetup = Readonly<{
  name: 'intent' | 'emotion' | 'embedding';
  repository: string;
  destination: string;
  task: PipelineType;
}>;

const MODELS: readonly ModelSetup[] = Object.freeze([
  {
    name: 'intent',
    repository: 'Xenova/nli-deberta-v3-xsmall',
    destination: 'intent',
    task: 'zero-shot-classification',
  },
  {
    name: 'emotion',
    repository: 'onnx-community/tanaos-emotion-detection-v1-ONNX',
    destination: 'emotion',
    task: 'text-classification',
  },
  {
    name: 'embedding',
    repository: 'Xenova/all-MiniLM-L6-v2',
    destination: path.join('Xenova', 'all-MiniLM-L6-v2'),
    task: 'feature-extraction',
  },
]);

const backendRoot = path.resolve(import.meta.dirname, '..');
const modelRoot = path.join(backendRoot, 'models');

const download = async (model: ModelSetup, temporaryRoot: string): Promise<void> => {
  const destination = path.join(modelRoot, model.destination);
  const existing = await validateLocalModelDirectory(destination);
  if (existing.valid) {
    console.log(`[models] ${model.name}: already installed at ${destination}`);

    return;
  }

  const cacheRoot = path.join(temporaryRoot, `${model.name}-cache`);
  console.log(`[models] ${model.name}: downloading ${model.repository}`);
  const loaded = await pipeline(model.task, model.repository, {
    cache_dir: cacheRoot,
    dtype: 'q8',
    local_files_only: false,
  });
  await loaded.dispose();

  const cachedModel = path.join(cacheRoot, ...model.repository.split('/'));
  const stagedModel = path.join(temporaryRoot, `${model.name}-ready`);
  await cp(cachedModel, stagedModel, { recursive: true, force: false });
  const stagedValidation = await validateLocalModelDirectory(stagedModel);
  if (!stagedValidation.valid)
    throw new Error(
      `${model.repository} download is incomplete; missing: ` +
        stagedValidation.missingFiles.join(', '),
    );

  await rm(destination, { recursive: true, force: true });
  await mkdir(path.dirname(destination), { recursive: true });
  await rename(stagedModel, destination);
  console.log(`[models] ${model.name}: installed at ${destination}`);
};

const main = async (): Promise<void> => {
  await mkdir(modelRoot, { recursive: true });
  const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), 'moviechat-models-'));
  transformersEnvironment.allowLocalModels = true;
  transformersEnvironment.allowRemoteModels = true;
  transformersEnvironment.useFSCache = true;

  try {
    for (const model of MODELS) await download(model, temporaryRoot);
    for (const model of MODELS) {
      const destination = path.join(modelRoot, model.destination);
      const validation = await validateLocalModelDirectory(destination);
      if (!validation.valid)
        throw new Error(
          `${model.name} model validation failed at ${destination}: ` +
            validation.missingFiles.join(', '),
        );
    }
    console.log('[models] Local intent, emotion, and embedding models are ready.');
  } finally {
    transformersEnvironment.allowRemoteModels = false;
    await rm(temporaryRoot, { recursive: true, force: true });
  }
};

main().catch((error: unknown) => {
  console.error(
    `[models] Download failed: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
});
