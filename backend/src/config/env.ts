import 'dotenv/config';
import { z } from 'zod';

const providerSchema = z.enum(['cloudflare', 'sarvam', 'groq']);
const optionalSecret = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z.string().min(1).optional(),
);

export const environmentSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(4000),
    DATABASE_URL: z.string().url(),
    PREPROCESSING_DISABLED_PROCESSORS: z.string().default(''),
    DEBUG_PIPELINE: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
    MODEL_ROOT: z.string().min(1).default('./models'),
    CORS_ORIGINS: z
      .string()
      .default(
        'http://localhost:3000,http://localhost:3001,https://admin.moviechatdev.hotbit.tusharsharma.me,https://moviechatdev.hotbit.tusharsharma.me',
      ),
    ANSWER_PROVIDER: providerSchema,
    ANSWER_MODEL: z.string().min(1),
    /** Optional backup answer model, used when the main one fails or is rate limited. */
    ANSWER_FALLBACK_PROVIDER: providerSchema.optional(),
    ANSWER_FALLBACK_MODEL: z.string().min(1).optional(),
    /** Reply token budget. Reasoning tokens count against it, so raise it when reasoning is on. */
    ANSWER_MAX_TOKENS: z.coerce.number().int().min(100).max(32_000).default(1_500),
    GROQ_API_KEY: optionalSecret,
    GROQ_BASE_URL: z.string().url().default('https://api.groq.com/openai/v1'),
    SARVAM_API_KEY: optionalSecret,
    SARVAM_BASE_URL: z.string().url().default('https://api.sarvam.ai/v2'),
    /**
     * sarvam-105b thinking before answering. Keep 'none': on our ~2k-token
     * prompts even 'low' spends the whole 1,500-token budget thinking and
     * returns an empty answer.
     */
    SARVAM_REASONING_EFFORT: z.enum(['none', 'low', 'medium', 'high']).default('none'),
    CLOUDFLARE_API_TOKEN: optionalSecret,
    CLOUDFLARE_ACCOUNT_ID: optionalSecret,
    /** Workers AI OpenAI-compatible endpoint; {account_id} is filled from CLOUDFLARE_ACCOUNT_ID. */
    CLOUDFLARE_BASE_URL: z
      .string()
      .default('https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/v1'),
    LOCAL_EMBEDDING_MODEL: z.string().default('Xenova/all-MiniLM-L6-v2'),
    EMBEDDING_DIMENSIONS: z.coerce.number().int().positive().default(384),
    MEDIAWIKI_API_URL: z.string().url(),
    MEDIAWIKI_USER_AGENT: z.string().min(10),
    MEDIAWIKI_MAXLAG: z.coerce.number().int().min(1).max(30),
    MEDIAWIKI_MAX_RETRIES: z.coerce.number().int().min(0).max(10),
    MEDIAWIKI_BACKOFF_MS: z.coerce.number().int().min(100),
    MEDIAWIKI_CACHE_TTL_SECONDS: z.coerce.number().int().min(60),
    MEDIAWIKI_REQUEST_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(1_000)
      .max(300_000)
      .default(30_000),
    KB_TRANSFER_STORAGE_PATH: z.string().min(1).default('./storage/kb-transfers'),
    KB_TRANSFER_MAX_BYTES: z.coerce
      .number()
      .int()
      .min(1_048_576)
      .max(10_737_418_240)
      .default(2_147_483_648),
    KB_TRANSFER_MAX_EXPANDED_BYTES: z.coerce
      .number()
      .int()
      .min(1_048_576)
      .max(68_719_476_736)
      .default(4_294_967_296),
    KB_TRANSFER_TOOL_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(10_000)
      .max(86_400_000)
      .default(1_800_000),
    KB_TRANSFER_USE_DOCKER_POSTGRES_TOOLS: z
      .enum(['true', 'false'])
      .default('true')
      .transform((value) => value === 'true'),
    LOG_LEVEL: z.string().default('info'),
    LOG_PRETTY: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
    LOG_REQUEST_CYCLE_ONLY: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
    LOG_SERVICE_NAME: z.string().min(1).optional(),
    LOG_SERVICE_PORT: z.string().min(1).optional(),
  })
  .superRefine((value, context) => {
    if (value.ANSWER_PROVIDER === 'groq' && !value.GROQ_API_KEY)
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['GROQ_API_KEY'],
        message: 'GROQ_API_KEY is required when answer provider is groq',
      });
    if (value.ANSWER_PROVIDER === 'sarvam' && !value.SARVAM_API_KEY)
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['SARVAM_API_KEY'],
        message: 'SARVAM_API_KEY is required when answer provider is sarvam',
      });
    if (
      value.ANSWER_PROVIDER === 'cloudflare' &&
      (!value.CLOUDFLARE_API_TOKEN || !value.CLOUDFLARE_ACCOUNT_ID)
    )
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['CLOUDFLARE_API_TOKEN'],
        message:
          'CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID are required when answer provider is cloudflare',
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
