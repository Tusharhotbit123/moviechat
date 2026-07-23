import 'dotenv/config';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url(),
  JWT_ACCESS_SECRET: z.string().min(32),
  JWT_REFRESH_SECRET: z.string().min(32),
  ACCESS_TOKEN_TTL: z.string().default('15m'),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),
  CORS_ORIGINS: z.string().default('http://localhost:3000,http://localhost:3001'),
  GROQ_API_KEY: z.string().min(1).optional(),
  GROQ_CHAT_MODEL: z.string().default('llama-3.3-70b-versatile'),
  GROQ_PLANNER_MODEL: z.string().min(1).default('llama-3.1-8b-instant'),
  GROQ_PLANNER_TIMEOUT_MS: z.coerce.number().int().min(500).max(60_000).default(10_000),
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
}).superRefine((value, context) => {
  if (!value.GROQ_API_KEY)
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['GROQ_API_KEY'], message: 'GROQ_API_KEY is required' });
  if (value.GROQ_PLANNER_MODEL === value.GROQ_CHAT_MODEL)
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['GROQ_PLANNER_MODEL'],
      message: 'GROQ_PLANNER_MODEL must be separate from GROQ_CHAT_MODEL',
    });
});

const result = schema.safeParse(process.env);
if (!result.success) {
  throw new Error(
    `Invalid environment: ${result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
  );
}

export const env = result.data;
export type Environment = typeof env;
