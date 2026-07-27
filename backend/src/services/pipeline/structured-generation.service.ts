import { z } from 'zod';
import type { StructuredGeneration } from '@/interfaces/pipeline';

const schema = z.object({
  answer: z.string().min(1),
  mentionedMovieIds: z.array(z.string()).default([]),
  recommendedMovieIds: z.array(z.string()).default([]),
  citations: z.array(z.string()).default([]),
  confidence: z.number().min(0).max(1),
}).strict();

export class StructuredGenerationService {
  static parse(value: string): StructuredGeneration {
    const trimmed = value.trim();
    const parsed = schema.safeParse(JSON.parse(trimmed));
    if (!parsed.success) throw new Error('Answer generator returned invalid structured JSON');

    return parsed.data;
  }
}
