require('ts-node/register/transpile-only');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { checkChatPacketPolicy, consumeChatQuota } = require('../src/utils/chat-policy');

const user = { type: 'access', userId: 'u-1', username: 'member', sid: 'session-1', iat: 123 };
const guest = { type: 'guest', userId: '', username: 'Guest_member', guestId: 'g-1' };
const source = '192.0.2.1';

function checks(overrides = {}) {
  return {
    consume: async () => true,
    ipBanned: async () => false,
    sessionValid: async () => true,
    userBanned: async () => false,
    guestBanned: async () => false,
    ...overrides,
  };
}

test('chat packet policy allows ordinary registered and guest activity', async () => {
  for (const identity of [user, guest, { type: 'guest', userId: '', username: null }]) {
    assert.equal(await checkChatPacketPolicy(identity, source, checks()), 'allow');
  }
});

test('persistent moderation policy rejects restricted identities', async () => {
  assert.equal(await checkChatPacketPolicy(user, source, checks({ userBanned: async () => true })), 'restricted');
  assert.equal(await checkChatPacketPolicy(guest, source, checks({ guestBanned: async () => true })), 'restricted');
  assert.equal(await checkChatPacketPolicy(user, source, checks({ ipBanned: async () => true })), 'restricted');
});

test('active registered sessions must remain valid', async () => {
  assert.equal(await checkChatPacketPolicy(user, source, checks({
    sessionValid: async identity => {
      assert.equal(identity.sid, user.sid);
      assert.equal(identity.iat, user.iat);
      return false;
    },
  })), 'restricted');
  assert.equal(await checkChatPacketPolicy(undefined, source, checks()), 'restricted');
});

test('rate-limited activity is rejected before moderation lookups', async () => {
  let queried = false;
  assert.equal(await checkChatPacketPolicy(user, source, checks({
    consume: async () => false,
    userBanned: async () => { queried = true; return false; },
  })), 'limited');
  assert.equal(queried, false);
});

test('registered and guest quotas use server-controlled identities', async () => {
  const calls = [];
  const deps = checks({ consume: async (...args) => { calls.push(args); return true; } });
  assert.equal(await checkChatPacketPolicy(user, source, deps), 'allow');
  assert.equal(await checkChatPacketPolicy(guest, source, deps), 'allow');
  assert.equal(calls.length, 3);
  assert.ok(calls[0][0].endsWith(user.userId));
  assert.ok(calls[2][0].endsWith(guest.guestId));
  assert.notEqual(calls[0][0], calls[2][0]);
});

test('moderation and quota storage errors deny chat activity', async () => {
  const fail = async () => { throw new Error('storage unavailable'); };
  assert.equal(await checkChatPacketPolicy(user, source, checks({ consume: fail })), 'unavailable');
  assert.equal(await checkChatPacketPolicy(user, source, checks({ userBanned: fail })), 'unavailable');
  assert.equal(await checkChatPacketPolicy(guest, source, checks({ guestBanned: fail })), 'unavailable');
});

test('atomic Redis quota accepts only an affirmative result and assigns unique entries', async () => {
  const calls = [];
  const redis = {
    isReady: true,
    eval: async (script, options) => {
      calls.push({ script, ...options });
      return calls.length === 1 ? 1 : 0;
    },
  };
  assert.equal(await consumeChatQuota(redis, 'test:quota', 60_000, 30), true);
  assert.equal(await consumeChatQuota(redis, 'test:quota', 60_000, 30), false);
  assert.deepEqual(calls[0].keys, ['test:quota']);
  assert.deepEqual(calls[0].arguments.slice(0, 2), ['60000', '30']);
  assert.notEqual(calls[0].arguments[2], calls[1].arguments[2]);
  assert.match(calls[0].script, /ZREMRANGEBYSCORE/);
  assert.match(calls[0].script, /PEXPIRE/);
  await assert.rejects(() => consumeChatQuota({ isReady: false }, 'test:quota', 60_000, 30));
});
