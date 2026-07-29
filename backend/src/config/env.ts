import 'dotenv/config';
import { z } from 'zod';

const providerSchema = z.enum(['ollama', 'groq', 'gemini', 'openrouter']);
const optionalSecret = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z.string().min(1).optional(),
);

export const environmentSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(4000),
    DATABASE_URL: z.string().url(),
    REDIS_URL: z.string().url(),
    JWT_ACCESS_SECRET: z.string().min(32),
    JWT_REFRESH_SECRET: z.string().min(32),
    ACCESS_TOKEN_TTL: z.string().default('15m'),
    DEVELOPMENT_ADMIN_ACCESS_TOKEN_TTL: z.string().default('24h'),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),
    PREPROCESSING_DISABLED_PROCESSORS: z.string().default(''),
    DEBUG_PIPELINE: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
  DEBUG_API_ENABLED: z
      .enum(['true', 'false'])
      .default('false')
    .transform((value) => value === 'true'),
  QUERY_ANALYSIS_NEURAL_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),
  MODEL_ROOT: z.string().min(1).default('./models'),
  INTENT_MODEL_PATH: z.string().min(1).default('intent'),
  EMOTION_MODEL_PATH: z.string().min(1).default('emotion'),
  INTENT_HIGH_CONFIDENCE: z.coerce.number().min(0).max(1).default(0.7),
  INTENT_MEDIUM_CONFIDENCE: z.coerce.number().min(0).max(1).default(0.45),
  INTENT_LOW_CONFIDENCE: z.coerce.number().min(0).max(1).default(0.25),
    CORS_ORIGINS: z.string().default('http://localhost:3000,http://localhost:3001'),
    LLM_PLANNER_TIMEOUT_MS: z.coerce.number().int().min(500).max(60_000).default(10_000),
    PLANNER_PROVIDER: providerSchema,
    PLANNER_MODEL: z.string().min(1),
    ANSWER_PROVIDER: providerSchema,
    ANSWER_MODEL: z.string().min(1),
    OLLAMA_BASE_URL: z.string().url().default('http://localhost:11434'),
    OLLAMA_PLANNER_TIMEOUT_MS: z.coerce.number().int().min(500).max(600_000).optional(),
    OLLAMA_ANSWER_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(500)
      .max(600_000)
      .default(120_000),
    OLLAMA_HEALTH_TIMEOUT_MS: z.coerce.number().int().min(500).max(60_000).default(5_000),
    OLLAMA_READINESS_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(500)
      .max(600_000)
      .default(120_000),
    OLLAMA_KEEP_ALIVE: z.string().min(1).default('5m'),
    OLLAMA_CONTEXT_LENGTH: z.coerce.number().int().min(512).max(1_048_576).optional(),
    GROQ_API_KEY: optionalSecret,
    GROQ_BASE_URL: z.string().url().default('https://api.groq.com/openai/v1'),
    GEMINI_API_KEY: optionalSecret,
    OPENROUTER_API_KEY: optionalSecret,
    OPENROUTER_BASE_URL: z.string().url().default('https://openrouter.ai/api/v1'),
    LOCAL_EMBEDDING_MODEL: z.string().default('Xenova/all-MiniLM-L6-v2'),
    EMBEDDING_DIMENSIONS: z.coerce.number().int().positive().default(1536),
    TMDB_API_TOKEN: z.string().optional(),
    TMDB_BASE_URL: z.string().url().default('https://api.themoviedb.org/3'),
    SEARXNG_BASE_URL: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.string().url().default('https://searx.be'),
    ),
    SEARXNG_ENGINES: z.string().default(''),
    SEARXNG_TIMEOUT_MS: z.coerce.number().int().min(500).max(30_000).default(8_000),
    SEARXNG_MAX_RESULTS: z.coerce.number().int().min(1).max(10).default(6),
    SEARXNG_RETRIES: z.coerce.number().int().min(0).max(5).default(2),
    MEDIAWIKI_API_URL: z.string().url(),
    MEDIAWIKI_USER_AGENT: z.string().min(10),
    MEDIAWIKI_MAXLAG: z.coerce.number().int().min(1).max(30),
    MEDIAWIKI_MAX_RETRIES: z.coerce.number().int().min(0).max(10),
    MEDIAWIKI_BACKOFF_MS: z.coerce.number().int().min(100),
    MEDIAWIKI_CACHE_TTL_SECONDS: z.coerce.number().int().min(60),
    ETL_LIVE_SYNC_ENABLED: z.coerce.boolean().default(true),
    ETL_LIVE_SYNC_CRON: z.string().default('0 0 */6 * * *'),
    ETL_LIVE_SYNC_PAGES: z.coerce.number().int().min(1).max(20).default(2),
    ETL_LIVE_SYNC_LANGUAGE: z.string().min(2).default('en-US'),
    ETL_WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(8).default(1),
    LOG_LEVEL: z.string().default('info'),
    LOG_FILE_ENABLED: z
      .enum(['true', 'false'])
      .default('true')
      .transform((value) => value === 'true'),
    LOG_FILE_PATH: z.string().min(1).default('./logs/chat.jsonl'),
  })
  .superRefine((value, context) => {
    if (
      !(
        value.INTENT_LOW_CONFIDENCE
        < value.INTENT_MEDIUM_CONFIDENCE
        && value.INTENT_MEDIUM_CONFIDENCE < value.INTENT_HIGH_CONFIDENCE
      )
    )
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['INTENT_MEDIUM_CONFIDENCE'],
        message:
          'Intent confidence thresholds must satisfy LOW < MEDIUM < HIGH',
      });
    const configured = new Set([value.PLANNER_PROVIDER, value.ANSWER_PROVIDER]);
    if (configured.has('groq') && !value.GROQ_API_KEY)
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['GROQ_API_KEY'],
        message: 'GROQ_API_KEY is required when planner or answer provider is groq',
      });
    if (configured.has('gemini') && !value.GEMINI_API_KEY)
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['GEMINI_API_KEY'],
        message: 'GEMINI_API_KEY is required when planner or answer provider is gemini',
      });
    if (configured.has('openrouter') && !value.OPENROUTER_API_KEY)
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['OPENROUTER_API_KEY'],
        message:
          'OPENROUTER_API_KEY is required when planner or answer provider is openrouter',
      });
  });

export const parseEnvironment = (value: NodeJS.ProcessEnv) => {
  const parsed = environmentSchema.safeParse(value);
  if (!parsed.success)
    throw new Error(
      `Invalid environment: ${parsed.error.issues
        .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
        .join('; ')}`,
    );

  return parsed.data;
};

export const env = parseEnvironment(process.env);
export type Environment = typeof env;
