import { z } from 'zod';

export const queryEntityTypeSchema = z.enum([
  'MOVIE',
  'PERSON',
  'ACTOR',
  'DIRECTOR',
  'WRITER',
  'COMPOSER',
  'PRODUCER',
  'STUDIO',
  'PRODUCTION_COMPANY',
  'FRANCHISE',
  'AWARD',
  'GENRE',
  'LANGUAGE',
  'COUNTRY',
  'CHARACTER',
]);

export const queryEntitySchema = z
  .object({
    type: queryEntityTypeSchema,
    value: z.string().min(1),
    normalizedValue: z.string().min(1),
    confidence: z.number().min(0).max(1),
    resolvedId: z.string().min(1).optional(),
  })
  .strict();

export const linkedEntitySchema = z
  .object({
    id: z.string().min(1),
    type: queryEntityTypeSchema,
    title: z.string().min(1),
    aliases: z.array(z.string()),
    confidence: z.number().min(0).max(1),
    metadata: z.record(z.unknown()).optional(),
  })
  .strict();

export type QueryEntityType = z.infer<typeof queryEntityTypeSchema>;
export type QueryEntity = z.infer<typeof queryEntitySchema>;
export type LinkedEntity = z.infer<typeof linkedEntitySchema>;
