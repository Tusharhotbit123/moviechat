import { access, readFile } from 'node:fs/promises';
import path from 'node:path';

export const LOCAL_MODEL_REQUIRED_FILES = Object.freeze([
  'config.json',
  'tokenizer.json',
  'tokenizer_config.json',
  path.join('onnx', 'model_quantized.onnx'),
]);

export type LocalModelValidation = Readonly<{
  valid: boolean;
  missingFiles: readonly string[];
}>;

export const validateLocalModelDirectory = async (modelPath: string): Promise<LocalModelValidation> => {

  const missingFiles: string[] = [];
  for (const filename of LOCAL_MODEL_REQUIRED_FILES) {

    try {

      await access(path.join(modelPath, filename));

    } catch {

      missingFiles.push(filename);

    }

  }

  if (!missingFiles.includes('config.json')) {

    try {

      JSON.parse(await readFile(path.join(modelPath, 'config.json'), 'utf8'));

    } catch {

      missingFiles.push('config.json (invalid JSON)');

    }

  }

  return Object.freeze({
    valid: missingFiles.length === 0,
    missingFiles: Object.freeze(missingFiles),
  });

};
