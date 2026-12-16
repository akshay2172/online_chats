import { rateLimit } from 'express-rate-limit';

// Keep the production default strict. GitHub Actions runs several independent
// live suites against one backend process/IP, so CI gets a larger test budget.
const configuredLimit = Number.parseInt(process.env.AUTH_RATE_LIMIT_MAX || '', 10);
const authAttemptLimit = Number.isInteger(configuredLimit) && configuredLimit > 0
  ? configuredLimit
  : process.env.GITHUB_ACTIONS === 'true'
    ? 300
    : 45;

export const devLoginRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  statusCode: 429,
  handler: (_request, response) => {
    response.status(429).json({
      message: 'Too many attempts, please try again later',
    });
  },
});

export const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: authAttemptLimit,
  standardHeaders: true,
  legacyHeaders: false,
  statusCode: 429,
  handler: (_request, response) => {
    response.status(429).json({
      message: 'Too many attempts, please try again later',
    });
  },
});
