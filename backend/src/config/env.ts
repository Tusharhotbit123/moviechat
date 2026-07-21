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
  GROQ_API_KEY: z.string().optional(),
  GROQ_CHAT_MODEL: z.string().default('llama-3.3-70b-versatile'),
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
  ETL_LIVE_SYNC_ENABLED: z.coerce.boolean().default(true),
  ETL_LIVE_SYNC_CRON: z.string().default('0 0 */6 * * *'),
  ETL_LIVE_SYNC_PAGES: z.coerce.number().int().min(1).max(20).default(2),
  ETL_LIVE_SYNC_LANGUAGE: z.string().min(2).default('en-US'),
  LOG_LEVEL: z.string().default('info'),
});

const result = schema.safeParse(process.env);
if (!result.success) {
  throw new Error(
    `Invalid environment: ${result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
  );
}

export const env = result.data;
export type Environment = typeof env;
