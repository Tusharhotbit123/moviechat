import { pipeline, type FeatureExtractionPipeline } from '@huggingface/transformers';
import { env } from '@/config/env.js';

export class LocalEmbeddingService {
  static readonly model = env.LOCAL_EMBEDDING_MODEL;
  private static extractor: Promise<FeatureExtractionPipeline> | undefined;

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
    LocalEmbeddingService.extractor ??= pipeline(
      'feature-extraction',
      LocalEmbeddingService.model,
      { dtype: 'q8' },
    );

    return LocalEmbeddingService.extractor;
  }
}
