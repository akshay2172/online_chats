function normalizeOrigin(origin: string): string {
  return origin.trim().replace(/\/+$/, '').toLowerCase();
}

export function getAllowedOrigins(): string[] {
  const configured = process.env.ALLOWED_ORIGINS
    ?.split(',')
    .map((origin) => normalizeOrigin(origin))
    .filter(Boolean);
  if (configured?.length) return configured;
  return ['http://localhost:3000'];
}

export function isAllowedOrigin(origin: string): boolean {
  if (!origin) return false;
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  const normalized = normalizeOrigin(parsed.origin);
  return getAllowedOrigins().includes(normalized);
}
