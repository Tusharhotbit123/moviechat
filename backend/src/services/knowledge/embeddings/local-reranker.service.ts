import path from 'node:path';
import {
  AutoModelForSequenceClassification,
  AutoTokenizer,
  env as transformersEnvironment,
  type PreTrainedModel,
  type PreTrainedTokenizer,
} from '@huggingface/transformers';
import { env } from '@/config/env.js';
import { validateLocalModelDirectory } from '@/utils/local-model-files.js';

/**
 * Local cross-encoder (ms-marco-MiniLM-L-6-v2). Unlike the embedding model,
 * it reads the query and a passage together, so it can tell which of the
 * retrieved chunks actually answers the question.
 */

const modelRoot = path.resolve(env.MODEL_ROOT);
/** Query plus a ~700-character chunk and header (~200 tokens) fits. */
const MAX_TOKENS = 256;

const configuredModelPath = (value: string): string => {
  const normalized = path.normalize(value);
  if (
    path.isAbsolute(value) ||
    /^[a-z][a-z\d+.-]*:/iu.test(value) ||
    normalized === '..' ||
    normalized.startsWith(`..${path.sep}`)
  )
    throw new Error(
      `LOCAL_RERANKER_MODEL must be a relative local path beneath MODEL_ROOT; received "${value}"`,
    );

  return normalized;
};

type Loaded = Readonly<{ tokenizer: PreTrainedTokenizer; model: PreTrainedModel }>;

const sigmoid = (value: number): number => 1 / (1 + Math.exp(-value));

export class LocalRerankerService {
  static readonly model = configuredModelPath(env.LOCAL_RERANKER_MODEL);
  private static loaded: Promise<Loaded> | undefined;

  static get enabled(): boolean {
    return env.RERANKER_ENABLED;
  }

  /** True when the model files are installed locally. */
  static async available(): Promise<boolean> {
    if (!LocalRerankerService.enabled) return false;

    return (
      await validateLocalModelDirectory(path.join(modelRoot, LocalRerankerService.model))
    ).valid;
  }

  /** Relevance of each passage to the query, from 0 (unrelated) to 1. */
  static async score(query: string, passages: readonly string[]): Promise<number[]> {
    if (!passages.length) return [];
    const { tokenizer, model } = await LocalRerankerService.load();
    const inputs = tokenizer(
      passages.map(() => query),
      {
        text_pair: [...passages],
        padding: true,
        truncation: true,
        max_length: MAX_TOKENS,
      },
    );
    const output = (await model(inputs)) as { logits: { data: ArrayLike<number> } };

    return Array.from(output.logits.data, sigmoid);
  }

  static warmup(): Promise<unknown> {
    return LocalRerankerService.score('warmup', ['warmup']);
  }

  private static load(): Promise<Loaded> {
    transformersEnvironment.allowLocalModels = true;
    transformersEnvironment.allowRemoteModels = false;
    transformersEnvironment.localModelPath = `${modelRoot}${path.sep}`;
    LocalRerankerService.loaded ??= (async () => {
      const validation = await validateLocalModelDirectory(
        path.join(modelRoot, LocalRerankerService.model),
      );
      if (!validation.valid)
        throw new Error(
          `Missing local reranker model (${validation.missingFiles.join(', ')}). Run: pnpm download-models`,
        );
      const [tokenizer, model] = await Promise.all([
        AutoTokenizer.from_pretrained(LocalRerankerService.model, {
          local_files_only: true,
        }),
        AutoModelForSequenceClassification.from_pretrained(LocalRerankerService.model, {
          dtype: 'q8',
          local_files_only: true,
        }),
      ]);

      return { tokenizer, model };
    })().catch((error: unknown) => {
      LocalRerankerService.loaded = undefined;
      throw error;
    });

    return LocalRerankerService.loaded;
  }
}
