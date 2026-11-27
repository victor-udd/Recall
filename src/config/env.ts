import { z } from 'zod';

const logLevelSchema = z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']);
const providerModeSchema = z.enum(['fake', 'gemini']);

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    HOST: z
      .string()
      .min(1)
      .refine(
        (host) => host === '127.0.0.1' || host === 'localhost' || host === '::1',
        { message: 'HOST must be a loopback address because Recall has no authentication' },
      )
      .default('127.0.0.1'),
    PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
    LOG_LEVEL: logLevelSchema.default('info'),
    DATABASE_URL: z.string().min(1).default('postgresql://recall:recall@localhost:5432/recall'),
    PROVIDER_MODE: providerModeSchema.default('fake'),

    MAX_UPLOAD_BYTES: z.coerce.number().int().positive().default(2_097_152),
    CHUNK_SIZE_TOKENS: z.coerce.number().int().positive().default(500),
    CHUNK_OVERLAP_TOKENS: z.coerce.number().int().nonnegative().default(75),
    TOP_K: z.coerce.number().int().min(1).max(10).default(5),
    MIN_SIMILARITY: z.coerce.number().min(0).max(1).default(0.65),
    APP_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(60),

    GEMINI_API_KEY: z.string().min(1).optional(),
    EMBEDDING_MODEL: z.literal('gemini-embedding-2').default('gemini-embedding-2'),
    EMBEDDING_DIMENSIONS: z.coerce.number().int().refine((value) => value === 768, {
      message: 'EMBEDDING_DIMENSIONS must be 768',
    }).default(768),
    EMBEDDING_BATCH_SIZE: z.coerce.number().int().positive().default(16),
    LLM_MODEL: z.literal('gemini-3.5-flash-lite').default('gemini-3.5-flash-lite'),
    LLM_MAX_OUTPUT_TOKENS: z.coerce.number().int().positive().default(512),
    PROVIDER_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),
    PROVIDER_MAX_RETRIES: z.coerce.number().int().nonnegative().default(2),
    RETRY_BASE_DELAY_MS: z.coerce.number().int().nonnegative().default(500),

    EMBEDDING_RPM: z.coerce.number().int().positive().default(60),
    EMBEDDING_TPM: z.coerce.number().int().positive().default(20_000),
    EMBEDDING_RPD: z.coerce.number().int().positive().default(1_000),
    LLM_RPM: z.coerce.number().int().positive().default(5),
    LLM_TPM: z.coerce.number().int().positive().default(25_000),
    LLM_RPD: z.coerce.number().int().positive().default(100),
  })
  .superRefine((value, ctx) => {
    if (value.PROVIDER_MODE === 'gemini' && value.GEMINI_API_KEY === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['GEMINI_API_KEY'],
        message: 'GEMINI_API_KEY is required when PROVIDER_MODE=gemini',
      });
    }

    if (value.CHUNK_OVERLAP_TOKENS >= value.CHUNK_SIZE_TOKENS) {
      ctx.addIssue({
        code: 'custom',
        path: ['CHUNK_OVERLAP_TOKENS'],
        message: 'CHUNK_OVERLAP_TOKENS must be smaller than CHUNK_SIZE_TOKENS',
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

export function parseEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(source);

  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.join('.') || 'config'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }

  return result.data;
}
