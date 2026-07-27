import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import type { SmokeScenario } from './smoke.types.js';

const expectationSchema = z.object({
  intent: z.string().optional(),
  entities: z.array(z.string()).optional(),
  operationTypes: z.array(z.string()).optional(),
  minimumChunks: z.number().int().nonnegative().optional(),
  maximumChunks: z.number().int().nonnegative().optional(),
  activeMovie: z.string().optional(),
  activeTopic: z.string().optional(),
  minimumRecommendations: z.number().int().nonnegative().optional(),
  comparedMovies: z.array(z.string()).optional(),
  usesRecommendationContext: z.boolean().optional(),
  answerMustNotFallback: z.boolean().optional(),
  fallbackOrClarification: z.boolean().optional(),
  answerContainsAny: z.array(z.string()).optional(),
  answerExcludes: z.array(z.string()).optional(),
}).strict();

const scenarioSchema = z.object({
  id: z.string().min(1),
  description: z.string().min(1),
  turns: z.array(z.string().min(1)).min(1),
  expect: expectationSchema,
}).strict();

export const loadSmokeScenarios = async (path: string): Promise<SmokeScenario[]> =>
  z.array(scenarioSchema).length(10).parse(JSON.parse(await readFile(path, 'utf8')));
