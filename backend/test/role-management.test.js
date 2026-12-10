require('ts-node/register/transpile-only');
require('reflect-metadata');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { ChatGatewayModerationHandlers } = require('../src/chat/gateway/chat.gateway-moderation');
const { ChatService } = require('../src/chat/chat.service');

function makeGlobalRoleGateway({ actor, target }) {
  const events = [];
  const logs = [];
  const gateway = Object.create(ChatGatewayModerationHandlers.prototype);
  gateway.chatService = {
    getUserById: async () => actor,
    getUserByUsername: async () => target,
    isOwner: username => username === 'platform-owner',
    updateUserProfile: async (username, updates) => Object.assign(target, updates),
    logModerationAction: async (...args) => logs.push(args),
    getRoomsByUser: async () => [],
  };
  gateway.notificationService = {
    createPromotedNotification: async (...args) => events.push({ event: 'notification', args }),
  };
  gateway.server = { emit: (event, payload) => events.push({ event, payload }) };
  const acknowledgements = [];
  const client = {
    data: { user: { type: 'access', userId: 'actor-id', username: actor.username } },
    emit: (event, payload) => events.push({ event, payload }),
  };
  return { gateway, client, events, logs, acknowledgements };
}

test('only the platform owner can assign a global role', async () => {
  const actor = { username: 'site-admin', globalRole: 'admin' };
  const target = { username: 'target-user', globalRole: 'user', isVerified: true };
  for (const globalRole of ['admin', 'global_mod', 'user']) {
    const { gateway, client, events } = makeGlobalRoleGateway({ actor, target });
    let ack;
    await gateway.handleSetGlobalRole({ username: target.username, globalRole }, client, value => { ack = value; });
    assert.deepEqual(ack, { success: false, message: 'Only the platform owner can change global roles.' });
    assert.equal(target.globalRole, 'user');
    assert.equal(events.some(item => item.event === 'userPromoted'), false);
  }
});

test('the platform owner can grant and remove Global Moderator status', async () => {
  process.env.OWNER_ID = 'platform-owner';
  const actor = { username: 'platform-owner', globalRole: 'user' };
  const target = { username: 'target-user', globalRole: 'user', isVerified: true };
  const { gateway, client, events, logs } = makeGlobalRoleGateway({ actor, target });
  const acknowledgements = [];

  await gateway.handleSetGlobalRole({ username: target.username, globalRole: 'global_mod' }, client, value => acknowledgements.push(value));
  assert.equal(target.globalRole, 'global_mod');
  await gateway.handleSetGlobalRole({ username: target.username, globalRole: 'user' }, client, value => acknowledgements.push(value));
  assert.equal(target.globalRole, 'user');
  assert.deepEqual(acknowledgements, [{ success: true }, { success: true }]);
  assert.deepEqual(logs.map(log => log[0]), ['promote_global_mod', 'demote_global_mod']);
  assert.deepEqual(events.filter(item => item.event === 'userPromoted').map(item => item.payload.globalRole), ['global_mod', 'user']);
  delete process.env.OWNER_ID;
});

test('the platform owner can grant and remove Global Admin status', async () => {
  process.env.OWNER_ID = 'platform-owner';
  const actor = { username: 'platform-owner', globalRole: 'user' };
  const target = { username: 'target-user', globalRole: 'user', isVerified: true };
  const { gateway, client, logs } = makeGlobalRoleGateway({ actor, target });

  await gateway.handleSetGlobalRole({ username: target.username, globalRole: 'admin' }, client, () => {});
  assert.equal(target.globalRole, 'admin');
  await gateway.handleSetGlobalRole({ username: target.username, globalRole: 'user' }, client, () => {});
  assert.equal(target.globalRole, 'user');
  assert.deepEqual(logs.map(log => log[0]), ['promote_global_admin', 'demote_global_admin']);
  delete process.env.OWNER_ID;
});

test('room moderator promotion updates only that room role, not globalRole', async () => {
  let query;
  let update;
  const service = Object.create(ChatService.prototype);
  service.roomModel = {
    findOneAndUpdate: (filter, changes) => {
      query = filter;
      update = changes;
      return { exec: async () => ({ name: 'room-a' }) };
    },
  };

  await service.promoteUser('room-a', 'target-user', 'moderator');

  assert.deepEqual(query, { name: 'room-a', members: 'target-user' });
  assert.deepEqual(update, { $addToSet: { moderators: 'target-user' } });
  assert.equal(JSON.stringify(update).includes('globalRole'), false);
});

test('room moderator demotion removes only that room role', async () => {
  let query;
  let update;
  const service = Object.create(ChatService.prototype);
  service.roomModel = {
    findOneAndUpdate: (filter, changes) => {
      query = filter;
      update = changes;
      return { exec: async () => ({ name: 'room-a' }) };
    },
  };

  await service.promoteUser('room-a', 'target-user', 'member');

  assert.deepEqual(query, { name: 'room-a' });
  assert.deepEqual(update, { $pull: { moderators: 'target-user' } });
  assert.equal(JSON.stringify(update).includes('globalRole'), false);
});

test('global role and room role are reported independently', async () => {
  const service = Object.create(ChatService.prototype);
  service.roomModel = { findOne: async () => ({ createdBy: 'room-creator', moderators: [] }) };
  service.getUniqueUsersInRoom = async () => [
    { name: 'global-admin', displayName: 'Admin' },
    { name: 'room-creator', displayName: 'Creator' },
  ];
  const storedRoles = { 'global-admin': 'admin', 'room-creator': 'global_mod' };
  service.userModel = {
    findOne: ({ username }) => ({
      select: () => ({ lean: async () => ({ globalRole: storedRoles[username] }) }),
    }),
  };

  const users = await service.getUsersInRoomWithRoles('room-a');

  assert.deepEqual(users.map(user => [user.name, user.globalRole, user.role]), [
    ['global-admin', 'admin', 'member'],
    ['room-creator', 'global_mod', 'owner'],
  ]);
});

test('a Global Moderator retains their platform role while remaining a member in multiple rooms', async () => {
  const service = Object.create(ChatService.prototype);
  service.roomModel = { findOne: async () => ({ createdBy: 'someone-else', moderators: [] }) };
  service.getUniqueUsersInRoom = async () => [{ name: 'global-moderator' }];
  service.userModel = {
    findOne: () => ({ select: () => ({ lean: async () => ({ globalRole: 'global_mod' }) }) }),
  };

  const roomA = await service.getUsersInRoomWithRoles('room-a');
  const roomB = await service.getUsersInRoomWithRoles('room-b');
  assert.deepEqual([roomA[0].globalRole, roomA[0].role], ['global_mod', 'member']);
  assert.deepEqual([roomB[0].globalRole, roomB[0].role], ['global_mod', 'member']);
});
