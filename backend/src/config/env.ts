import 'dotenv/config';
import { z } from 'zod';

const provider = z.enum(['cloudflare', 'sarvam', 'groq']);
const secret = z.preprocess((value) => (value === '' ? undefined : value), z.string().optional());
const flag = z.enum(['true', 'false']).default('false').transform((value) => value === 'true');
const int = z.coerce.number().int();

/** Every setting the backend reads, loaded from `backend/.env`; a missing or bad value stops startup. */
const parsed = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: int.positive().default(4000),
  DATABASE_URL: z.string().url(),
  CORS_ORIGINS: z.string().default('http://localhost:3000'),
  MODEL_ROOT: z.string().default('./models'),
  PREPROCESSING_DISABLED_PROCESSORS: z.string().default(''),
  DEBUG_PIPELINE: flag,

  // Answer model, optional fallback, and the reply budget (reasoning tokens count against it).
  ANSWER_PROVIDER: provider,
  ANSWER_MODEL: z.string().min(1),
  ANSWER_FALLBACK_PROVIDER: provider.optional(),
  ANSWER_FALLBACK_MODEL: z.string().min(1).optional(),
  ANSWER_MAX_TOKENS: int.min(100).max(32_000).default(1_500),
  GROQ_API_KEY: secret,
  GROQ_BASE_URL: z.string().url().default('https://api.groq.com/openai/v1'),
  SARVAM_API_KEY: secret,
  SARVAM_BASE_URL: z.string().url().default('https://api.sarvam.ai/v2'),
  // Keep 'none': on ~2k-token prompts even 'low' can spend the whole budget thinking.
  SARVAM_REASONING_EFFORT: z.enum(['none', 'low', 'medium', 'high']).default('none'),
  CLOUDFLARE_API_TOKEN: secret,
  CLOUDFLARE_ACCOUNT_ID: secret,
  CLOUDFLARE_BASE_URL: z.string().default('https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/v1'),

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
  LOG_REQUEST_CYCLE_ONLY: flag,
}).safeParse(process.env);

if (!parsed.success)
  throw new Error(`Invalid environment: ${parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`);

export const env = parsed.data;
