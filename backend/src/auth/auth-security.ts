import { createHash, timingSafeEqual } from 'crypto';

export const PASSWORD_MIN_LENGTH = 12;
// bcrypt ignores input after 72 bytes. Reject longer inputs instead of silently
// truncating them so two different passphrases can never share a hash.
export const PASSWORD_MAX_BYTES = 72;
export const DEV_LOGIN_MIN_SECRET_LENGTH = 32;

export function getPasswordPolicyError(password: unknown): string | null {
  if (typeof password !== 'string' || password.length < PASSWORD_MIN_LENGTH) {
    return `Password must be at least ${PASSWORD_MIN_LENGTH} characters long.`;
  }
  if (Buffer.byteLength(password, 'utf8') > PASSWORD_MAX_BYTES) {
    return `Password must be at most ${PASSWORD_MAX_BYTES} bytes long.`;
  }
  return null;
}

/**
 * Refuse to start production with developer login enabled but no strong secret.
 * Called from AuthService construction so a misconfigured deployment fails fast.
 */
export function assertDevLoginConfiguration(env: NodeJS.ProcessEnv = process.env): void {
  if (env.DEV_LOGIN_ENABLED !== 'true') return;
  const secret = env.DEV_LOGIN_SECRET;
  if (env.NODE_ENV === 'production') {
    if (!secret || secret.length < DEV_LOGIN_MIN_SECRET_LENGTH) {
      throw new Error(
        `DEV_LOGIN_ENABLED=true in production requires DEV_LOGIN_SECRET with at least ${DEV_LOGIN_MIN_SECRET_LENGTH} characters.`,
      );
    }
    return;
  }
  if (!secret || secret.length < 16) {
    throw new Error('DEV_LOGIN_ENABLED=true requires a non-empty DEV_LOGIN_SECRET.');
  }
}

/** Constant-time comparison of two secrets of any length. */
export function secretsMatch(expected: string, provided: unknown): boolean {
  if (typeof provided !== 'string' || !provided) return false;
  const expectedHash = createHash('sha256').update(expected, 'utf8').digest();
  const providedHash = createHash('sha256').update(provided, 'utf8').digest();
  return timingSafeEqual(expectedHash, providedHash);
}
