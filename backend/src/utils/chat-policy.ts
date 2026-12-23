import { randomUUID } from 'node:crypto';
import type { RedisClientType } from 'redis';

// Keep the decision and write in one operation, using Redis time across workers.
// Only accepted entries are retained, so a sustained flood cannot grow the set.
const CONSUME_QUOTA = `
local clock = redis.call('TIME')
local now = tonumber(clock[1]) * 1000 + math.floor(tonumber(clock[2]) / 1000)
local window = tonumber(ARGV[1])
local limit = tonumber(ARGV[2])
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now - window)
if redis.call('ZCARD', KEYS[1]) >= limit then return 0 end
redis.call('ZADD', KEYS[1], now, ARGV[3])
redis.call('PEXPIRE', KEYS[1], window)
return 1
`;

export async function consumeChatQuota(
  redis: RedisClientType,
  key: string,
  windowMs: number,
  limit: number,
): Promise<boolean> {
  if (!redis?.isReady) throw new Error('Chat policy storage unavailable');
  const allowed = await redis.eval(CONSUME_QUOTA, {
    keys: [key],
    arguments: [String(windowMs), String(limit), randomUUID()],
  });
  return allowed === 1;
}

type ChatIdentity = {
  type: 'access' | 'guest';
  userId: string;
  username: string | null;
  guestId?: string;
  sid?: string;
  iat?: number;
};

type PolicyChecks = {
  consume: (key: string, windowMs: number, max: number) => Promise<boolean>;
  ipBanned: (ip: string) => Promise<boolean>;
  sessionValid: (identity: ChatIdentity) => Promise<boolean>;
  userBanned: (username: string) => Promise<boolean>;
  guestBanned: (guestId: string) => Promise<boolean>;
};

export type ChatPolicyDecision = 'allow' | 'limited' | 'restricted' | 'unavailable';

export async function checkChatPacketPolicy(
  identity: ChatIdentity | undefined,
  ip: string,
  checks: PolicyChecks,
): Promise<ChatPolicyDecision> {
  try {
    if (!identity) return 'restricted';
    if (identity.type === 'access') {
      if (!identity.userId || !identity.username) return 'restricted';
      if (!await checks.consume(`chat:packets:user:${identity.userId}`, 60_000, 300)) return 'limited';
    } else {
      // A generous aggregate guest quota also covers guests awaiting room entry.
      // Registered users get their own quota, including users sharing a network.
      if (!await checks.consume(`chat:packets:guest-source:${ip}`, 60_000, 1200)) return 'limited';
      if (identity.guestId &&
          !await checks.consume(`chat:packets:guest:${identity.guestId}`, 60_000, 300)) return 'limited';
    }

    if (await checks.ipBanned(ip)) return 'restricted';
    if (identity.type === 'access') {
      if (!await checks.sessionValid(identity)) return 'restricted';
      if (await checks.userBanned(identity.username!)) return 'restricted';
    } else if (identity.guestId && await checks.guestBanned(identity.guestId)) {
      return 'restricted';
    }
    return 'allow';
  } catch {
    return 'unavailable';
  }
}
