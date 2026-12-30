import type { NextFunction, Request, Response } from 'express';
import { hasTrustedSource } from './allowed-origins';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CSRF defense for cookie-authenticated unsafe requests.
 * CORS alone does not stop simple form or text/plain requests from being sent.
 * Requests with an Origin (or Referer fallback) must match the exact allowlist.
 * Cookie-bearing mutations with no origin information are rejected.
 * Non-browser clients that authenticate with a Bearer token and send no
 * cookies keep working.
 */
export function csrfOriginProtection(req: Request, res: Response, next: NextFunction): void {
  if (SAFE_METHODS.has(String(req.method || '').toUpperCase())) {
    next();
    return;
  }

  if (req.headers.origin !== undefined || req.headers.referer !== undefined) {
    if (!hasTrustedSource(req.headers)) {
      res.status(403).json({ message: 'Request rejected: untrusted origin.' });
      return;
    }
    next();
    return;
  }

  const cookieHeader = typeof req.headers.cookie === 'string' ? req.headers.cookie : '';
  const hasAuthCookie = /(?:^|;\s*)(?:accessToken|refreshToken)=/.test(cookieHeader);
  if (hasAuthCookie || req.cookies?.accessToken || req.cookies?.refreshToken) {
    res.status(403).json({ message: 'Request rejected: missing origin.' });
    return;
  }
  next();
}
