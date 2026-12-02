import rateLimit from 'express-rate-limit';
import { config } from './config.js';

// Per-IP limits on endpoints that send SMS, check codes or check passwords,
// to slow down brute force and SMS abuse. Each call creates its own counter;
// `name` only documents what is limited. failuresOnly: answers under 400 (a correct password)
// don't count, so only wrong guesses use up the tries.
export function limiter(name, max, windowMinutes = 15, message = 'Too many attempts. Please wait a few minutes and try again.', { failuresOnly = false } = {}) {
  if (!config.rateLimit) return (_req, _res, next) => next();
  return rateLimit({
    windowMs: windowMinutes * 60 * 1000,
    limit: max,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skipSuccessfulRequests: failuresOnly,
    handler: (_req, res) => res.status(429).json({
      error: { code: 'rate_limited', message },
    }),
  });
}
