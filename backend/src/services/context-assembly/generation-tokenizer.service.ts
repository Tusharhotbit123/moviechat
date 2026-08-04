import path from 'node:path';
import { access } from 'node:fs/promises';
import { AutoTokenizer, env as transformersEnvironment } from '@huggingface/transformers';
import { env } from '@/config/env.js';

const root = path.resolve(env.MODEL_ROOT);
const configured = path.normalize(env.GENERATION_TOKENIZER_PATH);
if (path.isAbsolute(configured) || configured === '..' || configured.startsWith(`..${path.sep}`))
  throw new Error('GENERATION_TOKENIZER_PATH must remain beneath MODEL_ROOT');
const tokenizerPath = path.join(root, configured);

export class GenerationTokenizerService {
  private static tokenizer: ReturnType<typeof AutoTokenizer.from_pretrained> | undefined;

  static async validateConfiguration(): Promise<void> {
    await Promise.all([
      access(path.join(tokenizerPath, 'tokenizer.json')),
      access(path.join(tokenizerPath, 'tokenizer_config.json')),
    ]).catch(() => {
      throw new Error(
        `Missing local Qwen generation tokenizer at ${tokenizerPath}. Run pnpm download-models.`,
      );
    });
  }

  static async count(value: string): Promise<number> {
    if (!value) return 0;
    const tokenizer = await GenerationTokenizerService.get();

    return tokenizer.encode(value, { add_special_tokens: false }).length;
  }

  static async truncate(value: string, maximumTokens: number): Promise<string> {
    if (await GenerationTokenizerService.count(value) <= maximumTokens) return value;
    let low = 0;
    let high = value.length;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (await GenerationTokenizerService.count(value.slice(0, middle)) <= maximumTokens)
        low = middle;
      else high = middle - 1;
    }

    return value.slice(0, low).replace(/\s+\S*$/u, '').trimEnd();
  }

  private static get() {
    transformersEnvironment.allowLocalModels = true;
    transformersEnvironment.allowRemoteModels = false;
    GenerationTokenizerService.tokenizer ??= GenerationTokenizerService
      .validateConfiguration()
      .then(() => AutoTokenizer.from_pretrained(tokenizerPath, {
        local_files_only: true,
      }));

    return GenerationTokenizerService.tokenizer;
  }
}
