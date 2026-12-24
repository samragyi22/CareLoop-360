import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

// Values copied unchanged from .env.example are not real keys, so treat them as missing.
const optionalApiKey = z
  .string()
  .trim()
  .optional()
  .transform((v) => (!v || /^replace-with/i.test(v) ? undefined : v));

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

  // Voice providers (checked when a call starts; the rest of the API runs without them)
  DEEPGRAM_API_KEY: optionalApiKey,
  DEEPGRAM_STT_MODEL: z.string().trim().min(1).default('nova-3'),
  DEEPGRAM_TTS_MODEL: z.string().trim().min(1).default('flux-anjali-hi'),
  GROQ_API_KEY: optionalApiKey,
  GROQ_MODEL: z.string().trim().min(1).default('openai/gpt-oss-120b'),
  // Smaller model for routing, and the backup when GROQ_MODEL is rate limited (limits are per model).
  GROQ_FAST_MODEL: z.string().trim().min(1).default('openai/gpt-oss-20b'),
  // Further models to fall back on, comma-separated. Each has its own daily request allowance.
  GROQ_FALLBACK_MODELS: z.string().trim().default('qwen/qwen3.8-27b'),
  // Runs reminders and follow-up scheduling inside the API process.
  RUN_SCHEDULER: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v !== 'false'),
  // Phone calls through Twilio. All four are needed before CareLoop will dial anyone.
  TWILIO_ACCOUNT_SID: optionalApiKey,
  TWILIO_AUTH_TOKEN: optionalApiKey,
  TWILIO_PHONE_NUMBER: z.string().trim().optional(),
  // The public https address Twilio can reach this API on (a tunnel in development).
  PUBLIC_BASE_URL: z.string().trim().optional(),
  // CareLoop only ever dials numbers on this comma-separated list. Empty means no phone calls.
  CALL_ALLOWED_NUMBERS: z.string().trim().default(''),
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

// "+91 98450 11223", "9845011223" and "+919845011223" are one number. Ten bare digits are read as
// Indian, since that is where CareLoop is being run.
export function normalizePhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length >= 11 && digits.length <= 15) return `+${digits}`;
  return null;
}

const publicBaseUrl = (parsed.data.PUBLIC_BASE_URL ?? '').replace(/\/+$/, '');
const allowedNumbers = parsed.data.CALL_ALLOWED_NUMBERS.split(',')
  .map((n) => normalizePhone(n))
  .filter((n): n is string => n !== null);
const twilioNumber = normalizePhone(parsed.data.TWILIO_PHONE_NUMBER);

const allowedOrigins = parsed.data.FRONTEND_URL.split(',')
  .map((origin) => origin.trim().replace(/\/+$/, ''))
  .filter(Boolean);

export const env = {
  ...parsed.data,
  allowedOrigins,
  phone: {
    ready: Boolean(
      parsed.data.TWILIO_ACCOUNT_SID &&
        parsed.data.TWILIO_AUTH_TOKEN &&
        twilioNumber &&
        /^https:\/\//.test(publicBaseUrl) &&
        allowedNumbers.length > 0
    ),
    from: twilioNumber,
    publicBaseUrl,
    allowedNumbers,
  },
  groqFallbackModels: parsed.data.GROQ_FALLBACK_MODELS.split(',')
    .map((m) => m.trim())
    .filter(Boolean),
  isProduction: parsed.data.NODE_ENV === 'production',
  cookieSecure: parsed.data.COOKIE_SECURE ?? parsed.data.NODE_ENV === 'production',
};
