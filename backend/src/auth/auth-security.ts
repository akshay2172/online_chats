import { createHash, timingSafeEqual } from 'crypto';

export const PASSWORD_MIN_LENGTH = 12;
// bcrypt ignores input after 72 bytes. Reject longer inputs instead of silently
// truncating them so two different passphrases can never share a hash.
export const PASSWORD_MAX_BYTES = 72;
export const DEV_LOGIN_MIN_SECRET_LENGTH = 16;

export function getPasswordPolicyError(password: unknown): string | null {
  if (typeof password !== 'string' || password.length < PASSWORD_MIN_LENGTH) {
    return `Password must be at least ${PASSWORD_MIN_LENGTH} characters long.`;
  }
  if (Buffer.byteLength(password, 'utf8') > PASSWORD_MAX_BYTES) {
    return `Password must be at most ${PASSWORD_MAX_BYTES} bytes long.`;
  }
  return null;
}

export function assertDevLoginConfiguration(env: NodeJS.ProcessEnv = process.env): void {
  if (env.DEV_LOGIN_ENABLED !== 'true') return;
  if (env.NODE_ENV === 'production') {
    throw new Error('Developer login must be disabled in production.');
  }
  if ((env.DEV_LOGIN_SECRET?.trim().length ?? 0) < DEV_LOGIN_MIN_SECRET_LENGTH) {
    throw new Error(`DEV_LOGIN_ENABLED=true requires DEV_LOGIN_SECRET with at least ${DEV_LOGIN_MIN_SECRET_LENGTH} characters.`);
  }
}

export function assertProductionSecrets(env: NodeJS.ProcessEnv = process.env): void {
  if (env.NODE_ENV !== 'production') return;
  const secrets = new Set<string>();
  for (const name of ['JWT_SECRET', 'JWT_REFRESH_SECRET', 'OTP_SECRET']) {
    const value = env[name]?.trim();
    if (!value || Buffer.byteLength(value, 'utf8') < 32) {
      throw new Error(`${name} must contain at least 32 bytes in production.`);
    }
    if (secrets.has(value)) {
      throw new Error('JWT_SECRET, JWT_REFRESH_SECRET and OTP_SECRET must be distinct.');
    }
    secrets.add(value);
  }
}

/** Constant-time comparison of two secrets of any length. */
export function secretsMatch(expected: string, provided: unknown): boolean {
  if (typeof provided !== 'string' || !provided) return false;
  const expectedHash = createHash('sha256').update(expected, 'utf8').digest();
  const providedHash = createHash('sha256').update(provided, 'utf8').digest();
  return timingSafeEqual(expectedHash, providedHash);
}
