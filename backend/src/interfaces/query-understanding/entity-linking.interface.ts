import { z } from 'zod';
import {
  linkedEntitySchema,
  movieQueryEntitySchema,
  movieQueryRelationshipSchema,
} from './movie-query-ir.interface.js';
import { activeContextSchema } from './context-resolution.interface.js';

export { linkedEntitySchema } from './movie-query-ir.interface.js';

export const entityLinkingInputSchema = z.object({
  originalQuery: z.string(),
  resolvedQuery: z.string(),
  extractedEntities: z.array(movieQueryEntitySchema),
  conversationContext: activeContextSchema,
}).strict();

export const entityLinkingResultSchema = z.object({
  entities: z.array(linkedEntitySchema),
  relationships: z.array(movieQueryRelationshipSchema),
  confidence: z.number().min(0).max(1),
}).strict();

export type LinkedEntity = z.infer<typeof linkedEntitySchema>;
export type EntityLinkingInput = z.infer<typeof entityLinkingInputSchema>;
export type EntityLinkingResult = z.infer<typeof entityLinkingResultSchema>;
