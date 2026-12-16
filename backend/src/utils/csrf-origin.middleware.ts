import { NextFunction, Request, Response } from 'express';
import { isAllowedOrigin } from './allowed-origins';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function originFromReferer(referer: string): string | null {
  try {
    return new URL(referer).origin;
  } catch {
    return null;
  }
}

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

  const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin : '';
  const refererHeader = typeof req.headers.referer === 'string' ? req.headers.referer : '';
  const suppliedOrigin = originHeader || (refererHeader ? originFromReferer(refererHeader) : null);

  if (suppliedOrigin) {
    if (!isAllowedOrigin(suppliedOrigin)) {
      res.status(403).json({ message: 'Request rejected: untrusted origin.' });
      return;
    }
    next();
    return;
  }

  const cookieHeader = typeof req.headers.cookie === 'string' ? req.headers.cookie : '';
  const hasAuthCookie = /(?:^|;\s*)(?:accessToken|refreshToken)=/.test(cookieHeader);
  if (hasAuthCookie) {
    res.status(403).json({ message: 'Request rejected: missing origin.' });
    return;
  }
  next();
}
