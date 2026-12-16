import { lookup as dnsLookup } from 'dns/promises';
import { isIP } from 'net';

export const MAX_PREVIEW_URL_LENGTH = 2048;

export interface PinnedTarget {
  address: string;
  family: 4 | 6;
}

function parseIPv4(address: string): number[] | null {
  const parts = address.split('.');
  if (parts.length !== 4) return null;
  const octets = parts.map((part) => (/^\d{1,3}$/.test(part) ? Number(part) : NaN));
  if (octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) return null;
  return octets;
}

export function isPublicIPv4(address: string): boolean {
  const octets = parseIPv4(address);
  if (!octets) return false;
  const [a, b, c] = octets;
  if (a === 0 || a === 10 || a === 127) return false; // unspecified, private, loopback
  if (a === 100 && b >= 64 && b <= 127) return false; // carrier-grade NAT
  if (a === 169 && b === 254) return false; // link-local and cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return false; // private
  if (a === 192 && b === 168) return false; // private
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false; // IETF protocol / documentation
  if (a === 192 && b === 88 && c === 99) return false; // 6to4 relay anycast
  if (a === 198 && (b === 18 || b === 19)) return false; // benchmarking
  if (a === 198 && b === 51 && c === 100) return false; // documentation
  if (a === 203 && b === 0 && c === 113) return false; // documentation
  if (a >= 224) return false; // multicast, reserved, broadcast
  return true;
}

function parseIPv6(address: string): number[] | null {
  let value = address.toLowerCase();
  const zoneIndex = value.indexOf('%');
  if (zoneIndex !== -1) value = value.slice(0, zoneIndex);

  if (value.includes('.')) {
    const lastColon = value.lastIndexOf(':');
    if (lastColon === -1) return null;
    const v4 = parseIPv4(value.slice(lastColon + 1));
    if (!v4) return null;
    const high = ((v4[0] << 8) | v4[1]).toString(16);
    const low = ((v4[2] << 8) | v4[3]).toString(16);
    value = `${value.slice(0, lastColon + 1)}${high}:${low}`;
  }

  const doubleColon = value.indexOf('::');
  let groups: string[];
  if (doubleColon !== -1) {
    if (value.indexOf('::', doubleColon + 2) !== -1) return null;
    const head = value.slice(0, doubleColon).split(':').filter(Boolean);
    const tail = value.slice(doubleColon + 2).split(':').filter(Boolean);
    if (head.length + tail.length > 7) return null;
    groups = [...head, ...new Array(8 - head.length - tail.length).fill('0'), ...tail];
  } else {
    groups = value.split(':');
  }
  if (groups.length !== 8) return null;
  const hextets = groups.map((group) => (/^[0-9a-f]{1,4}$/.test(group) ? parseInt(group, 16) : NaN));
  if (hextets.some((hextet) => Number.isNaN(hextet))) return null;
  return hextets;
}

export function isPublicIPv6(address: string): boolean {
  const groups = parseIPv6(address);
  if (!groups) return false;
  const [g0, g1, g2, g3, g4, g5, g6, g7] = groups;

  const isZeroPrefix = (count: number) => groups.slice(0, count).every((group) => group === 0);

  // Unspecified :: and loopback ::1
  if (isZeroPrefix(8)) return false;
  if (isZeroPrefix(7) && g7 === 1) return false;
  // IPv4-mapped ::ffff:0:0/96 and IPv4-compatible ::/96
  if (isZeroPrefix(5) && g5 === 0xffff) return false;
  if (isZeroPrefix(6) && (g6 !== 0 || g7 > 1)) return false;

  // Only global unicast 2000::/3 is allowed.
  if ((g0 & 0xe000) !== 0x2000) return false;

  // Documentation, Teredo, benchmarking, ORCHID, 6to4 and related special ranges.
  if (g0 === 0x2001 && g1 === 0x0db8) return false; // documentation
  if (g0 === 0x2001 && g1 === 0x0002) return false; // benchmarking
  if (g0 === 0x2001 && (g1 === 0x0000 || g1 === 0x0010 || g1 === 0x0020)) return false;
  if (g0 === 0x2002) return false; // 6to4 can embed private IPv4 addresses
  if (g0 === 0x3fff && (g1 & 0xf000) === 0) return false; // documentation
  // 2001:0000::/32, 64:ff9b::/96 and 100::/64 are outside 2000::/3 here.
  // Unique-local fc00::/7, link-local fe80::/10, site-local fec0::/10 and
  // multicast ff00::/8 are also outside 2000::/3.
  return true;
}

export function isPublicAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 4) return isPublicIPv4(address);
  if (version === 6) return isPublicIPv6(address);
  return false;
}

export function normalizeHostname(hostname: string): string {
  let value = String(hostname || '').trim().toLowerCase();
  if (value.startsWith('[') && value.endsWith(']')) value = value.slice(1, -1);
  while (value.endsWith('.')) value = value.slice(0, -1);
  return value;
}

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
]);

export function isProhibitedHostname(hostname: string): boolean {
  const value = normalizeHostname(hostname);
  if (!value) return true;
  if (BLOCKED_HOSTNAMES.has(value)) return true;
  if (
    value.endsWith('.localhost') ||
    value.endsWith('.local') ||
    value.endsWith('.internal') ||
    value.endsWith('.lan') ||
    value.endsWith('.home.arpa')
  ) {
    return true;
  }
  if (isIP(value)) return !isPublicAddress(value);
  // Single-label hostnames can resolve through internal search domains.
  if (!value.includes('.')) return true;
  return false;
}

export function validatePreviewUrl(raw: string): URL | null {
  if (typeof raw !== 'string' || !raw || raw.length > MAX_PREVIEW_URL_LENGTH) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;
  if (isProhibitedHostname(parsed.hostname)) return null;
  if (parsed.port) {
    const allowed = (parsed.protocol === 'http:' && parsed.port === '80') ||
      (parsed.protocol === 'https:' && parsed.port === '443');
    if (!allowed) return null;
  }
  return parsed;
}

type Resolver = (
  hostname: string,
  options: { all: true; verbatim: true },
) => Promise<Array<{ address: string; family: number }>>;

export async function resolvePinnedTarget(
  url: URL,
  resolver: Resolver = dnsLookup as unknown as Resolver,
): Promise<PinnedTarget | null> {
  const host = normalizeHostname(url.hostname);
  const literalVersion = isIP(host);
  if (literalVersion) {
    if (!isPublicAddress(host)) return null;
    return { address: host, family: literalVersion === 4 ? 4 : 6 };
  }

  try {
    const records = await resolver(host, { all: true, verbatim: true });
    if (!Array.isArray(records) || records.length === 0) return null;
    // Reject the hostname if ANY returned address is not globally routable.
    if (records.some((record) => !record || !isPublicAddress(record.address))) return null;
    const first = records[0];
    const family = isIP(first.address);
    if (family !== 4 && family !== 6) return null;
    return { address: first.address, family };
  } catch {
    return null;
  }
}

/**
 * Node `http`/`https` lookup hook that always returns the already-validated IP.
 * This prevents a second DNS lookup at connect time (DNS rebinding).
 */
export function createPinnedLookup(target: PinnedTarget): any {
  return (_hostname: string, options: any, callback?: any) => {
    const cb = typeof options === 'function' ? options : callback;
    if (typeof cb !== 'function') return;
    if (options && typeof options === 'object' && options.all) {
      cb(null, [{ address: target.address, family: target.family }]);
      return;
    }
    const requestedFamily = options && typeof options === 'object' &&
      (options.family === 4 || options.family === 6)
      ? options.family
      : undefined;
    if (requestedFamily && requestedFamily !== target.family) {
      const error: any = new Error('No matching address family');
      error.code = 'ENOTFOUND';
      cb(error);
      return;
    }
    cb(null, target.address, target.family);
  };
}
