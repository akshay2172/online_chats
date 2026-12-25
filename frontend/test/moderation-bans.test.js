const assert = require('node:assert/strict');
const { test } = require('node:test');
const { banScope, isGuestPlatformBan, bannedUserUnbanPath } = require('../utils/moderation-bans');

test('guest platform ban shows as a platform ban and uses the guest unban endpoint', () => {
  const record = {
    username: 'Guest_visitor',
    recordKind: 'platform',
    targetType: 'guest',
    targetId: 'guest-123',
  };
  assert.equal(banScope(record), 'platform');
  assert.equal(isGuestPlatformBan(record), true);
  assert.equal(bannedUserUnbanPath(record), '/banned-users/guests/guest-123/unban');
});

test('registered platform ban uses the existing platform unban endpoint', () => {
  const record = { username: 'alice', recordKind: 'platform', targetType: 'user' };
  assert.equal(banScope(record), 'platform');
  assert.equal(isGuestPlatformBan(record), false);
  assert.equal(bannedUserUnbanPath(record), '/banned-users/alice/unban');
});

test('actual room ban keeps the room name and room unban endpoint', () => {
  const record = { username: 'bob', recordKind: 'room', roomName: 'lobby', targetType: 'user' };
  assert.equal(banScope(record), 'room');
  assert.equal(bannedUserUnbanPath(record), '/room-bans/lobby/bob/unban');
});

test('PLATFORM is never used as a room identifier even on legacy records', () => {
  const legacy = { username: 'Guest_old', recordKind: 'room', roomName: 'PLATFORM', targetType: 'guest', targetId: 'guest-old' };
  assert.equal(banScope(legacy), 'platform');
  assert.equal(isGuestPlatformBan(legacy), true);
  assert.equal(bannedUserUnbanPath(legacy), '/banned-users/guests/guest-old/unban');
});

test('suspensions still use the unsuspend endpoint', () => {
  assert.equal(bannedUserUnbanPath({ username: 'carol' }, false), '/suspended-users/carol/unsuspend');
});
