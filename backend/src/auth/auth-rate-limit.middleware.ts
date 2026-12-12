import { rateLimit } from 'express-rate-limit';

// Keep the production default strict. CI runs several independent live suites
// against one server/IP, so it opts into a larger test-only budget.
const configuredLimit = Number.parseInt(process.env.AUTH_RATE_LIMIT_MAX || '', 10);
const authAttemptLimit = Number.isInteger(configuredLimit) && configuredLimit > 0
  ? configuredLimit
  : 45;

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
