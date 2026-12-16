export type SessionRevocationReason = 'unavailable' | 'deleted' | 'invalidated' | 'revoked';

export interface SessionRevocationResult {
  ok: boolean;
  reason?: SessionRevocationReason;
}

/**
 * Shared HTTP/Socket.IO session-revocation policy.
 * Fails closed when Redis is unavailable so a logged-out, password-changed, or
 * deleted account cannot keep using an unexpired access token.
 */
export async function checkSessionRevocation(
  redis: any,
  payload: { sid?: string; userId?: string; iat?: number },
): Promise<SessionRevocationResult> {
  if (!payload?.userId) {
    return { ok: false, reason: 'invalidated' };
  }
  if (!redis || !redis.isOpen) {
    return { ok: false, reason: 'unavailable' };
  }
  try {
    const keys = [
      `account_deleted:${payload.userId}`,
      `session_invalidated:${payload.userId}`,
      ...(payload.sid ? [`session_revoked:${payload.sid}`] : []),
    ];
    const values = await Promise.all(keys.map((key) => redis.get(key)));
    const deleted = values[0];
    const invalidatedAt = Number(values[1] || 0);
    const revoked = payload.sid ? values[2] : null;

    if (deleted) return { ok: false, reason: 'deleted' };
    if (invalidatedAt && Number(payload.iat || 0) * 1000 <= invalidatedAt) {
      return { ok: false, reason: 'invalidated' };
    }
    if (payload.sid && revoked) return { ok: false, reason: 'revoked' };
    return { ok: true };
  } catch {
    return { ok: false, reason: 'unavailable' };
  }
}
