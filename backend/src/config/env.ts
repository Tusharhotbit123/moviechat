import { config } from 'dotenv';

// Local settings; in production the host provides the environment and this file doesn't exist.
config({ path: '.env.local', quiet: true });
import { z } from 'zod';

const optional = <T extends z.ZodTypeAny>(schema: T) => z.preprocess((value) => (value === '' ? undefined : value), schema.optional());
const secret = optional(z.string());
const flag = z.enum(['true', 'false']).default('false').transform((value) => value === 'true');
const int = z.coerce.number().int();

/** Every setting the backend reads, loaded from `backend/.env`; a missing or bad value stops startup. */
const parsed = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: int.positive().default(4000),
  DATABASE_URL: z.string().url(),
  CORS_ORIGINS: z.string().default('http://localhost:3000'),
  MODEL_ROOT: z.string().default('./models'),

  ANSWER_URL: z.string().url(),
  ANSWER_API_KEY: z.string().min(1),
  ANSWER_MODEL: z.string().min(1),
  FALLBACK_URL: optional(z.string().url()),
  FALLBACK_API_KEY: secret,
  FALLBACK_MODEL: secret,
  REASONING_EFFORT: optional(z.enum(['none', 'low', 'medium', 'high'])),
  ANSWER_MAX_TOKENS: int.min(100).max(32_000).default(1_500),

  // Local embeddings and Wikipedia ingestion.
  LOCAL_EMBEDDING_MODEL: z.string().default('Xenova/all-MiniLM-L6-v2'),
  EMBEDDING_DIMENSIONS: int.positive().default(384),
  MEDIAWIKI_API_URL: z.string().url(),
  MEDIAWIKI_USER_AGENT: z.string().min(10),
  MEDIAWIKI_MAXLAG: int.min(1).max(30),
  MEDIAWIKI_MAX_RETRIES: int.min(0).max(10),
  MEDIAWIKI_BACKOFF_MS: int.min(100),
  MEDIAWIKI_CACHE_TTL_SECONDS: int.min(60),
  MEDIAWIKI_REQUEST_TIMEOUT_MS: int.min(1_000).max(300_000).default(30_000),

  LOG_LEVEL: z.string().default('info'),
  LOG_PRETTY: flag,
}).safeParse(process.env);

if (!parsed.success)
  throw new Error(`Invalid environment: ${parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`);

export const env = parsed.data;
