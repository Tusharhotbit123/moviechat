import { z } from 'zod';
import { linkedEntitySchema } from '@/interfaces/query-understanding';
import { queryPlanShapeSchema } from '@/interfaces/query-understanding';

export const answerTypeSchema = z.enum([
  'SUMMARY',
  'PLOT',
  'ENDING',
  'FACT',
  'FACT_COLLECTION',
  'TRIVIA',
  'CAST',
  'DIRECTOR',
  'TIMELINE',
  'COMPARISON',
  'RECOMMENDATION',
  'SEARCH_RESULTS',
  'GENERAL_CHAT',
  'INTRODUCTION',
  'UNKNOWN',
]);

export const answerLengthSchema = z.enum(['SHORT', 'MEDIUM', 'LONG']);
export const spoilerPreferenceSchema = z.enum(['AVOID', 'ALLOW', 'ASKED_ONLY']);
export const explanationDepthSchema = z.enum(['SIMPLE', 'STANDARD', 'DETAILED']);
export const recommendationStyleSchema = z.enum([
  'BALANCED',
  'CONCISE',
  'DIVERSE',
  'DETAILED',
]);

export const answerPreferencesSchema = z.object({
  answerLength: answerLengthSchema,
  spoilerPreference: spoilerPreferenceSchema,
  recommendationStyle: recommendationStyleSchema,
  preferredGenres: z.array(z.string()),
  explanationDepth: explanationDepthSchema,
}).strict();

export const structuredEvidenceSchema = z.object({
  movie: z.string().nullable(),
  movieId: z.string().nullable(),
  section: z.string().nullable(),
  importance: z.enum(['HIGH', 'MEDIUM', 'LOW']),
  evidence: z.string().min(1),
  source: z.object({
    chunkId: z.string().min(1),
    documentId: z.string().min(1),
    title: z.string().min(1),
    uri: z.string(),
  }).strict(),
  confidence: z.number().min(0).max(1),
}).strict();

export const answerContextSchema = z.object({
  answerType: answerTypeSchema,
  answerGoal: z.string().min(1),
  primaryMovie: linkedEntitySchema.optional(),
  relatedMovies: z.array(linkedEntitySchema),
  evidence: z.array(structuredEvidenceSchema),
  relevantFacts: z.array(z.string()),
  metadata: z.record(z.unknown()).optional(),
  recommendations: z.array(z.record(z.unknown())).optional(),
  conversationContext: z.object({
    summary: z.string().nullable(),
    activeMovie: z.string().nullable(),
    activeTopic: z.string(),
    recentTurns: z.array(z.object({
      role: z.enum(['user', 'assistant']),
      content: z.string(),
    }).strict()),
    preferences: answerPreferencesSchema,
  }).strict(),
  constraints: queryPlanShapeSchema.shape.filters,
  suggestedResponseStructure: z.array(z.string()),
  promptStrategy: z.string().min(1),
  allowGeneralKnowledge: z.boolean(),
}).strict();

export type AnswerType = z.infer<typeof answerTypeSchema>;
export type AnswerLength = z.infer<typeof answerLengthSchema>;
export type AnswerPreferences = z.infer<typeof answerPreferencesSchema>;
export type StructuredEvidence = z.infer<typeof structuredEvidenceSchema>;
export type AnswerContext = z.infer<typeof answerContextSchema>;
