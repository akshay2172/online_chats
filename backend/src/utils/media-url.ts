// GIF and sticker URLs are shown to every viewer, so clients must only load
// images from known GIF providers over HTTPS. Arbitrary hosts are refused.

const ALLOWED_MEDIA_HOST_SUFFIXES = ['giphy.com', 'tenor.com'];

export function sanitizeMediaUrl(url: unknown): string {
  if (typeof url !== 'string') {
    throw new Error('Invalid URL');
  }
  const trimmed = url.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Invalid URL');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Media URL must use https');
  }
  const host = parsed.hostname.toLowerCase();
  const allowed = ALLOWED_MEDIA_HOST_SUFFIXES.some(
    (suffix) => host === suffix || host.endsWith(`.${suffix}`),
  );
  if (!allowed) {
    throw new Error('Media URL host is not allowed');
  }
  return parsed.href;
}

export function isAllowedMediaUrl(url: unknown): boolean {
  try {
    sanitizeMediaUrl(url);
    return true;
  } catch {
    return false;
  }
}
