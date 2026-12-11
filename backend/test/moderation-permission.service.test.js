require('ts-node/register/transpile-only');

const assert = require('node:assert/strict');
const { after, test } = require('node:test');
const { ModerationPermissionService } = require('../src/chat/moderation-permission.service');
const { SecurityLogger } = require('../src/utils/security-logger');

after(() => {
  const logger = SecurityLogger.getLogger();
  logger.close();
  for (const transport of logger.transports) transport.close?.();
});

function createPermissionService(overrides = {}) {
  const weights = {
    roomOwner: 40,
    roomMod: 20,
    otherMod: 20,
    regular: 0,
    target: 0,
  };
  const registeredUsers = {
    roomOwner: { isVerified: true },
    roomMod: { isVerified: true },
    otherMod: { isVerified: true },
    regular: { isVerified: true },
    target: { isVerified: true },
  };
  const chatService = {
    isOwner: username => username === 'platformOwner',
    getUserHierarchyWeight: async username => weights[username] || 0,
    getUserByUsername: async username => registeredUsers[username] || null,
    getUsersInRoom: async () => [{ name: 'regular' }, { name: 'target' }],
    isGlobalModOrAdmin: async () => false,
    isPlatformBanned: async () => false,
    isUserBanned: async () => false,
    getRoomMutes: async () => [],
    getRoomBans: async () => [],
    ...overrides.chatService,
  };

  return {
    service: new ModerationPermissionService(chatService),
    chatService,
    weights,
    registeredUsers,
  };
}

const room = {
  name: 'lobby',
  createdBy: 'roomOwner',
  members: ['roomOwner', 'roomMod', 'otherMod', 'regular', 'target'],
};

test('regular users cannot kick another room participant', async () => {
  const { service } = createPermissionService();
  const result = await service.canKick('regular', 'target', room);
  assert.equal(result.allowed, false);
  assert.equal(result.code, 'insufficient_rank');
});

test('room moderators can kick regular users', async () => {
  const { service } = createPermissionService();
  const result = await service.canKick('roomMod', 'regular', room);
  assert.equal(result.allowed, true);
});

test('room moderators cannot kick the room owner', async () => {
  const { service } = createPermissionService();
  const result = await service.canKick('roomMod', 'roomOwner', room);
  assert.equal(result.allowed, false);
});

test('Global Admin and Global Moderator cannot kick the Platform Owner', async () => {
  const { service } = createPermissionService({
    chatService: { getUsersInRoom: async () => [{ name: 'platformOwner' }] },
  });
  for (const actor of ['globalAdmin', 'globalModerator']) {
    const result = await service.canKick(actor, 'platformOwner', room);
    assert.equal(result.allowed, false);
    assert.equal(result.code, 'target_not_eligible');
  }
});

test('Platform Owner cannot be room-banned or muted', async () => {
  const { service } = createPermissionService();
  const ban = await service.canBan('roomOwner', 'platformOwner', room);
  const mute = await service.canMute('roomOwner', 'platformOwner', room);
  assert.equal(ban.allowed, false);
  assert.equal(mute.allowed, false);
  assert.equal(ban.code, 'target_not_eligible');
  assert.equal(mute.code, 'target_not_eligible');
});

test('room owners can ban room moderators', async () => {
  const { service } = createPermissionService();
  const result = await service.canBan('roomOwner', 'roomMod', room);
  assert.equal(result.allowed, true);
});

test('room moderators cannot ban another room moderator', async () => {
  const { service } = createPermissionService();
  const result = await service.canBan('roomMod', 'otherMod', room);
  assert.equal(result.allowed, false);
  assert.equal(result.code, 'hierarchy_violation');
});

test('room moderators can mute regular users', async () => {
  const { service } = createPermissionService();
  const result = await service.canMute('roomMod', 'regular', room);
  assert.equal(result.allowed, true);
});

test('room owners can ban a member who is offline', async () => {
  const { service } = createPermissionService({
    chatService: { getUsersInRoom: async () => [{ name: 'roomOwner' }] },
  });
  const result = await service.canBan('roomOwner', 'target', room);
  assert.equal(result.allowed, true);
});

test('room moderators can mute a member who is offline', async () => {
  const { service } = createPermissionService({
    chatService: { getUsersInRoom: async () => [{ name: 'roomMod' }] },
  });
  const result = await service.canMute('roomMod', 'target', room);
  assert.equal(result.allowed, true);
});

test('room owners can promote a verified member who is offline', async () => {
  const { service } = createPermissionService({
    chatService: { getUsersInRoom: async () => [{ name: 'roomOwner' }] },
  });
  const result = await service.canPromote('roomOwner', 'target', room);
  assert.equal(result.allowed, true);
});

test('room admins can demote a lower-ranked room moderator', async () => {
  const { service, weights } = createPermissionService();
  weights.target = 20;
  const result = await service.canDemote('roomOwner', 'target', {
    ...room,
    moderators: ['target'],
  });
  assert.equal(result.allowed, true);
});

test('room moderators cannot demote another moderator at the same level', async () => {
  const { service, weights } = createPermissionService();
  weights.otherMod = 20;
  weights.target = 20;
  const result = await service.canDemote('otherMod', 'target', {
    ...room,
    moderators: ['otherMod', 'target'],
  });
  assert.equal(result.allowed, false);
  assert.equal(result.code, 'insufficient_rank');
});

test('Platform Owner cannot be promoted or demoted as a room moderator', async () => {
  const { service } = createPermissionService();
  const promotion = await service.canPromote('roomOwner', 'platformOwner', room);
  const demotion = await service.canDemote('roomOwner', 'platformOwner', { ...room, moderators: ['platformOwner'] });
  assert.equal(promotion.allowed, false);
  assert.equal(demotion.allowed, false);
  assert.equal(promotion.code, 'target_not_eligible');
  assert.equal(demotion.code, 'target_not_eligible');
});

test('Global Admin retains permission against an eligible lower-ranked user', async () => {
  const { service } = createPermissionService({
    chatService: {
      getUserHierarchyWeight: async username => username === 'globalAdmin' ? 80 : 0,
      getUsersInRoom: async () => [{ name: 'regular' }],
      isGlobalModOrAdmin: async username => username === 'globalAdmin',
    },
  });
  const result = await service.canKick('globalAdmin', 'regular', room);
  assert.equal(result.allowed, true);
});

test('offline users cannot be kicked from a room', async () => {
  const { service } = createPermissionService({
    chatService: { getUsersInRoom: async () => [{ name: 'roomMod' }] },
  });
  const result = await service.canKick('roomMod', 'target', room);
  assert.equal(result.allowed, false);
  assert.equal(result.code, 'target_not_eligible');
});

test('room moderators cannot reverse a room owner ban', async () => {
  const { service } = createPermissionService({
    chatService: {
      getRoomBans: async () => [{
        username: 'target',
        bannedBy: 'roomOwner',
        bannedByWeight: 40,
      }],
    },
  });
  const result = await service.canUnban('roomMod', 'target', room);
  assert.equal(result.allowed, false);
  assert.equal(result.code, 'hierarchy_violation');
});

test('room owners can reverse a lower-ranked moderator ban', async () => {
  const { service } = createPermissionService({
    chatService: {
      getRoomBans: async () => [{
        username: 'target',
        bannedBy: 'roomMod',
        bannedByWeight: 20,
        _id: { toString: () => 'ban-record-id' },
      }],
    },
  });
  const result = await service.canUnban('roomOwner', 'target', room);
  assert.equal(result.allowed, true);
  assert.equal(result.relatedRecordId, 'ban-record-id');
});

test('unregistered users cannot be promoted to room moderator', async () => {
  const { service } = createPermissionService({
    chatService: {
      getUserByUsername: async () => null,
    },
  });
  const result = await service.canPromote('roomOwner', 'unregistered', {
    ...room,
    members: [...room.members, 'unregistered'],
  });
  assert.equal(result.allowed, false);
  assert.equal(result.reason, 'Target user not found.');
});
