import { z } from 'zod';

/** Number of bytes a hex or base64 secret decodes to, or 0 if it is neither. */
function secretBytes(value: string): number {
  if (/^(?:[0-9a-f]{2})+$/i.test(value)) return value.length / 2;
  if (/^[A-Za-z0-9+/_-]+={0,2}$/.test(value)) return Buffer.from(value, 'base64').length;
  return 0;
}

const looksRandom = (value: string) => new Set(value).size >= 10;

const strongSecret = z
  .string('is missing')
  .refine(
    (value) => secretBytes(value) >= 32 && looksRandom(value),
    'must be at least 32 random bytes, written as hex or base64',
  );

const postgresUrl = z
  .string('is missing')
  .regex(/^postgres(?:ql)?:\/\/\S+$/, 'must be a postgres:// URL');

const envSchema = z
  .object({
    VERCEL_ENV: z.enum(['production', 'preview', 'development']).optional(),
    DATABASE_URL: postgresUrl,
    JWT_SECRET: strongSecret,
    PUBLIC_URL: z
      .string('is missing')
      .regex(/^https?:\/\/[^\s/?#]+$/, 'must be like https://api.example.com, without a path'),
    EMAIL_PROVIDER: z.enum(['log', 'gmail', 'resend'], 'must be one of: log, gmail, resend'),
    GMAIL_USER: z
      .string()
      .regex(/^[^\s<>@]+@[^\s<>@]+$/, 'must be an email address')
      .optional(),
    // Google shows the password in groups of four letters.
    GMAIL_APP_PASSWORD: z
      .string()
      .transform((value) => value.replace(/\s/g, ''))
      .pipe(z.string().regex(/^[a-z]{16}$/, 'must be the 16 letters of a Google app password'))
      .optional(),
    RESEND_API_KEY: z
      .string()
      .regex(/^re_\S+$/, 'must start with re_')
      .optional(),
    EMAIL_FROM: z
      .string()
      .regex(
        /^(?:[^<>\r\n]+ <[^\s<>@]+@[^\s<>@]+>|[^\s<>@]+@[^\s<>@]+)$/,
        'must be like GharKhata <hello@example.com>',
      )
      .optional(),
    EMAIL_DAILY_LIMIT: z.coerce
      .number('must be a whole number')
      .int('must be a whole number')
      .positive('must be above 0')
      .default(200),
    BLOB_STORE_ID: z.string().optional(),
    BLOB_READ_WRITE_TOKEN: z.string().optional(),
    CRON_SECRET: z
      .string('is missing')
      .regex(/^[\x21-\x7e]{16,}$/, 'must be at least 16 characters without spaces')
      .refine((value) => new Set(value).size >= 8, 'must be random'),
  })
  .superRefine((env, ctx) => {
    const fail = (name: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [name], message });
    const deployed = env.VERCEL_ENV === 'production' || env.VERCEL_ENV === 'preview';
    if (deployed && env.EMAIL_PROVIDER === 'log') {
      fail('EMAIL_PROVIDER', 'must not be "log" in production or preview');
    }
    if (deployed && !env.PUBLIC_URL.startsWith('https://')) {
      fail('PUBLIC_URL', 'must use https in production and preview');
    }
    if (env.EMAIL_PROVIDER === 'gmail') {
      if (!env.GMAIL_USER) fail('GMAIL_USER', 'is missing');
      if (!env.GMAIL_APP_PASSWORD) fail('GMAIL_APP_PASSWORD', 'is missing');
    }
    if (env.EMAIL_PROVIDER === 'resend') {
      if (!env.RESEND_API_KEY) fail('RESEND_API_KEY', 'is missing');
      if (!env.EMAIL_FROM) fail('EMAIL_FROM', 'is missing');
    }
    if (deployed && !env.BLOB_STORE_ID && !env.BLOB_READ_WRITE_TOKEN) {
      fail('BLOB_STORE_ID', 'is missing, connect a private Blob store to the project');
    }
  });

export class ConfigError extends Error {
  override name = 'ConfigError';
}

/** Validates the environment. Errors name the variables, but never show their values. */
export function loadConfig(source: NodeJS.ProcessEnv) {
  // An empty line in .env means "not set".
  const present = Object.fromEntries(Object.entries(source).filter(([, value]) => value !== ''));
  const result = envSchema.safeParse(present);
  if (!result.success) {
    const lines = result.error.issues.map((issue) => `- ${issue.path.join('.')} ${issue.message}`);
    throw new ConfigError(`Invalid environment variables:\n${lines.join('\n')}`);
  }
  const env = result.data;
  return {
    databaseUrl: env.DATABASE_URL,
    jwtSecret: env.JWT_SECRET,
    publicUrl: env.PUBLIC_URL,
    // Without gmail and resend, emails are written to the log.
    gmail:
      env.EMAIL_PROVIDER === 'gmail'
        ? { user: env.GMAIL_USER!, appPassword: env.GMAIL_APP_PASSWORD! }
        : undefined,
    resend:
      env.EMAIL_PROVIDER === 'resend'
        ? { apiKey: env.RESEND_API_KEY!, from: env.EMAIL_FROM! }
        : undefined,
    emailDailyLimit: env.EMAIL_DAILY_LIMIT,
    // Vercel sets X-Forwarded-For itself. Anywhere else a client could fake it.
    trustProxy: env.VERCEL_ENV === 'production' || env.VERCEL_ENV === 'preview',
    hasBlobStore: Boolean(env.BLOB_STORE_ID ?? env.BLOB_READ_WRITE_TOKEN),
    cronSecret: env.CRON_SECRET,
  };
}

export type Config = ReturnType<typeof loadConfig>;
