import { z } from 'zod';
import { movieQueryEntitySchema } from './movie-query-ir.interface.js';
import { activeContextSchema } from './context-resolution.interface.js';

export const entityExtractionInputSchema = z.object({
  originalQuery: z.string(),
  resolvedQuery: z.string(),
  resolvedContextEntities: z.array(z.string()),
  conversationContext: activeContextSchema,
}).strict();

export const entityExtractionResultSchema = z.object({
  entities: z.array(movieQueryEntitySchema),
  confidence: z.number().min(0).max(1),
  matches: z.array(z.object({
    rawText: z.string(),
    normalizedText: z.string(),
    candidateEntities: z.array(z.object({
      type: z.string(),
      value: z.string(),
      confidence: z.number().min(0).max(1),
    }).strict()),
    confidence: z.number().min(0).max(1),
    matchedAlias: z.string().nullable(),
    matchingRule: z.enum([
      'EXACT', 'ALIAS', 'FUZZY', 'CAPITALIZED_PHRASE', 'CONVERSATION_CONTEXT',
    ]),
  }).strict()).default([]),
}).strict();

export type ExtractedEntity = z.infer<typeof movieQueryEntitySchema>;
export type EntityExtractionInput = z.infer<typeof entityExtractionInputSchema>;
export type EntityExtractionResult = z.infer<typeof entityExtractionResultSchema>;
