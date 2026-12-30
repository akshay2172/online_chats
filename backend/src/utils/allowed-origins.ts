import type { IncomingHttpHeaders, IncomingMessage } from 'node:http';

// An Origin is a single scheme, host and optional port. Only Referer may
// contain a path or query. Use URL for case, IDNA and default-port handling.
function parseOrigin(value: string): string | null {
  if (!/^https?:\/\/[^\s/?#@\\*]+\/?$/i.test(value)) return null;
  try {
    const url = new URL(value);
    return url.hostname.includes('*') ? null : url.origin;
  } catch {
    return null;
  }
}

export function getAllowedOrigins(env: NodeJS.ProcessEnv = process.env): string[] {
  const configured = (env.ALLOWED_ORIGINS ?? '').split(',').map(s => s.trim()).filter(Boolean);
  const production = env.NODE_ENV === 'production';
  if (!configured.length) {
    if (production) throw new Error('ALLOWED_ORIGINS is required in production.');
    return ['http://localhost:3000'];
  }
  const origins = new Set<string>();
  for (const entry of configured) {
    const origin = parseOrigin(entry);
    if (!origin || (production && !origin.startsWith('https://'))) {
      throw new Error('ALLOWED_ORIGINS must contain exact web origins, using HTTPS in production.');
    }
    origins.add(origin);
  }
  return [...origins];
}

export function isAllowedOrigin(origin: string, allowed = getAllowedOrigins()): boolean {
  const normalized = typeof origin === 'string' ? parseOrigin(origin) : null;
  return normalized !== null && allowed.includes(normalized);
}

// Only fall back to Referer when Origin was completely absent.
export function hasTrustedSource(headers: IncomingHttpHeaders, allowed = getAllowedOrigins()): boolean {
  if (headers.origin !== undefined) return isAllowedOrigin(headers.origin, allowed);
  if (typeof headers.referer !== 'string') return false;
  try {
    const url = new URL(headers.referer);
    return (url.protocol === 'http:' || url.protocol === 'https:') &&
      !url.username && !url.password && allowed.includes(url.origin);
  } catch {
    return false;
  }
}

export function socketOriginGuard(allowed: string[], production: boolean) {
  return (req: IncomingMessage, done: (error: string | null, success: boolean) => void): void => {
    const { headers } = req;
    // Same-origin polling can send just Referer. Local CLI clients can
    // omit both headers if they have no browser cookies.
    const localClient = !production && headers.origin === undefined &&
      headers.referer === undefined && !headers.cookie;
    done(null, localClient || hasTrustedSource(headers, allowed));
  };
}
