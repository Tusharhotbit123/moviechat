import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { operationSchema } from '@/interfaces/query-understanding';
import type { EvaluationCase } from './evaluation.types.js';

const stringList = z.array(z.string().min(1)).default([]);
const messageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().min(1),
}).strict();

const legacyCaseSchema = z.object({
  query: z.string().min(1),
  expected_movie: z.string().min(1),
  expected_sections: stringList,
  expected_contains: stringList,
  expected_not_contains: stringList,
}).strict();

const conversationalCaseSchema = z.object({
  id: z.string().min(1),
  initial_conversation: z.array(messageSchema),
  user_query: z.string().min(1),
  expected_resolved_entities: stringList,
  expected_evidence_sections: stringList,
  expected_execution_plan: z.array(operationSchema),
  expected_retrieval_scope: z.object({
    mode: z.string().min(1),
    movies: stringList,
    filters: z.record(z.unknown()).optional(),
  }).strict(),
  expected_behavior: z.object({
    outcome: z.enum(['GROUNDED_ANSWER', 'CLARIFICATION']),
    needs_clarification: z.boolean(),
    assertions: stringList,
    forbidden_claims: stringList,
  }).strict(),
}).strict();

const categorizedSchema = z.object({
  categories: z.array(z.object({
    name: z.string().min(1),
    description: z.string().optional(),
    cases: z.array(conversationalCaseSchema),
  }).strict()),
}).passthrough();

export const loadEvaluationDataset = async (path: string): Promise<EvaluationCase[]> => {
  const contents = await readFile(path, 'utf8');
  const json = JSON.parse(contents) as unknown;
  const categorized = categorizedSchema.safeParse(json);
  if (categorized.success)
    return categorized.data.categories.flatMap(({ name, cases }) =>
      cases.map((testCase) => ({ ...testCase, category: name })));
  if (json !== null && typeof json === 'object' && 'categories' in json)
    throw categorized.error;

  return z.array(legacyCaseSchema).min(1).parse(json);
};
