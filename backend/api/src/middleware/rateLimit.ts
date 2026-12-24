import rateLimit from 'express-rate-limit';
import { env } from '../config/env';

// Local development reloads pages constantly (and React StrictMode doubles every request), so the
// production limits would lock a developer out of their own machine.
const relaxed = !env.isProduction;

export const generalRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: relaxed ? 6000 : 300,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      code: 'RATE_LIMIT_EXCEEDED',
      message: 'Too many requests. Please try again later.',
    },
  },
});

export const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: relaxed ? 600 : 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      code: 'AUTH_RATE_LIMIT_EXCEEDED',
      message: 'Too many authentication attempts. Please try again later.',
    },
  },
});
