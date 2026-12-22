import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  MONGODB_URI: z
    .string()
    .min(1, 'MONGODB_URI is required')
    .refine(
      (val) => val.startsWith('mongodb://') || val.startsWith('mongodb+srv://'),
      'MONGODB_URI must start with mongodb:// or mongodb+srv://'
    ),
  JWT_ACCESS_SECRET: z
    .string()
    .min(32, 'JWT_ACCESS_SECRET must be at least 32 characters long'),
  JWT_REFRESH_SECRET: z
    .string()
    .min(32, 'JWT_REFRESH_SECRET must be at least 32 characters long'),
  JWT_ACCESS_EXPIRES_IN: z.string().min(2).default('15m'),
  JWT_REFRESH_EXPIRES_IN: z.string().min(2).default('7d'),
  FRONTEND_URL: z
    .string()
    .min(1, 'FRONTEND_URL is required')
    .default('http://localhost:5173')
    .refine((value) => {
      const origins = value
        .split(',')
        .map((o) => o.trim())
        .filter(Boolean);
      if (origins.length === 0) return false;
      return origins.every((origin) => {
        if (origin === '*') return false;
        try {
          const url = new URL(origin);
          if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
          return origin.replace(/\/+$/, '') === url.origin;
        } catch {
          return false;
        }
      });
    }, 'FRONTEND_URL must be one or more comma-separated http(s) origins (no wildcards)'),
  COOKIE_SECURE: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true')),
  TRUST_PROXY: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),

  // Phase 3 real-time voice providers (validated as required when voice sessions start)
  DEEPGRAM_API_KEY: z.string().trim().min(1).optional(),
  DEEPGRAM_STT_MODEL: z.string().trim().min(1).default('nova-3'),
  DEEPGRAM_TTS_MODEL: z.string().trim().min(1).default('flux-anjali-hi'),
  GROQ_API_KEY: z.string().trim().min(1).optional(),
  GROQ_MODEL: z.string().trim().min(1).default('openai/gpt-oss-120b'),
  VOICE_SESSION_MAX_MS: z.coerce.number().int().min(60_000).max(3_600_000).default(15 * 60_000),
  VOICE_IDLE_TIMEOUT_MS: z.coerce.number().int().min(30_000).max(600_000).default(2 * 60_000),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const details = parsed.error.issues
    .map((issue) => `  - ${issue.path.join('.') || 'ENV'}: ${issue.message}`)
    .join('\n');
  throw new Error(`Invalid environment configuration:\n${details}`);
}

if (parsed.data.JWT_ACCESS_SECRET === parsed.data.JWT_REFRESH_SECRET) {
  throw new Error(
    'Invalid environment configuration:\n  - JWT_REFRESH_SECRET must be different from JWT_ACCESS_SECRET'
  );
}

const allowedOrigins = parsed.data.FRONTEND_URL.split(',')
  .map((origin) => origin.trim().replace(/\/+$/, ''))
  .filter(Boolean);

export const env = {
  ...parsed.data,
  allowedOrigins,
  isProduction: parsed.data.NODE_ENV === 'production',
  cookieSecure: parsed.data.COOKIE_SECURE ?? parsed.data.NODE_ENV === 'production',
};
