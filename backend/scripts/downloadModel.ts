import { mkdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

// Fetches the embedding model files from Hugging Face into MODEL_ROOT (models/ is gitignored, so hosts download it at build).
const model = process.env.LOCAL_EMBEDDING_MODEL || 'Xenova/all-MiniLM-L6-v2';
const directory = path.resolve(process.env.MODEL_ROOT || './models', model);
const files = ['config.json', 'tokenizer.json', 'tokenizer_config.json', 'onnx/model_quantized.onnx'];

for (const file of files) {

  const target = path.join(directory, file);
  const present = await stat(target).then((info) => info.size > 0, () => false);
  if (present) continue;
  const response = await fetch(`https://huggingface.co/${model}/resolve/main/${file}`);
  if (!response.ok) throw new Error(`Downloading ${model}/${file} failed: HTTP ${response.status}`);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, Buffer.from(await response.arrayBuffer()));
  console.log(`Downloaded ${model}/${file}`);

}

console.log(`Embedding model ready at ${directory}`);
