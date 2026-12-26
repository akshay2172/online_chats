require('ts-node/register/transpile-only');

require('reflect-metadata');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'moderation-test-secret';
const assert = require('node:assert/strict');
const { after, test } = require('node:test');
const { Types } = require('mongoose');
const redis = require('redis');
const createRedisClient = redis.createClient;
redis.createClient = () => ({
  isOpen: false,
  on() { return this; },
  connect() { return Promise.resolve(); },
});
const { ChatGatewayMessageHandlers } = require('../src/chat/gateway/chat.gateway-messages');
const { ChatGatewayModerationHandlers } = require('../src/chat/gateway/chat.gateway-moderation');
const { ChatGatewayRoomHandlers } = require('../src/chat/gateway/chat.gateway-rooms');
redis.createClient = createRedisClient;
const { ChatService } = require('../src/chat/chat.service');
const { ReportService } = require('../src/report/report.service');
const { SecurityLogger } = require('../src/utils/security-logger');

after(() => {
  const logger = SecurityLogger.getLogger();
  logger.close();
  for (const transport of logger.transports) transport.close?.();
});

test('muted users are rejected by the Socket.IO message handler', async () => {
  const gateway = Object.create(ChatGatewayMessageHandlers.prototype);
  let createdMessages = 0;
  gateway.chatService = {
    getRoomByName: async () => ({ name: 'lobby', isActive: true, type: 'public', members: [] }),
    isPlatformBanned: async () => false,
    isUserBanned: async () => false,
    isUserMuted: async () => true,
    getUsersInRoom: async () => [{ name: 'alice', socketId: 'socket-1' }],
    createMessage: async () => { createdMessages += 1; },
  };
  const events = [];
  const client = {
    id: 'socket-1',
    rooms: new Set(['lobby']),
    data: { user: { username: 'alice', type: 'access' } },
    handshake: { address: '127.0.0.1' },
    emit: (event, payload) => events.push({ event, payload }),
  };

  await gateway.handleMessage({ room: 'lobby', message: 'hello' }, client);

  assert.equal(createdMessages, 0);
  assert.equal(events.some(event =>
    event.event === 'error' && event.payload.status === 403,
  ), true);
});

test('Global Admin and Global Moderator cannot platform-ban the Platform Owner', async () => {
  for (const actor of ['global-admin', 'global-moderator']) {
    const gateway = Object.create(ChatGatewayModerationHandlers.prototype);
    let banAttempted = false;
    const events = [];
    gateway.chatService = {
      isOwner: username => username === 'platform-owner',
      isGlobalModOrAdmin: async () => true,
      banUserPlatform: async () => { banAttempted = true; },
    };
    const client = {
      data: { user: { username: actor } },
      handshake: { address: '127.0.0.1' },
      emit: (event, payload) => events.push({ event, payload }),
    };

    await gateway.handlePlatformBan({ username: 'platform-owner' }, client);
    assert.equal(banAttempted, false, `${actor} must not persist a platform ban`);
    assert.equal(events.some(event => event.event === 'error' && /cannot platform-ban the platform owner/i.test(event.payload.message)), true);
  }
});

test('room deletion is scoped to creator and platform owner', async () => {
  const cases = [
    { username: 'creator', createdBy: 'creator', role: 'user', allowed: true },
    { username: 'regular-user', createdBy: 'someone-else', role: 'user', members: ['regular-user'], allowed: false },
    { username: 'global-moderator-member', createdBy: 'someone-else', role: 'global_mod', members: ['global-moderator-member'], allowed: false },
    { username: 'global-moderator-outsider', createdBy: 'someone-else', role: 'global_mod', members: [], allowed: false },
    { username: 'admin-member', createdBy: 'someone-else', role: 'admin', members: ['admin-member'], allowed: false },
    { username: 'admin-outsider', createdBy: 'someone-else', role: 'admin', members: [], allowed: false },
    { username: 'promoted-room-moderator', createdBy: 'someone-else', role: 'user', members: ['promoted-room-moderator'], moderators: ['promoted-room-moderator'], allowed: false },
    { username: 'owner', createdBy: 'someone-else', role: 'owner', allowed: true },
  ];

  for (const scenario of cases) {
    const gateway = Object.create(ChatGatewayRoomHandlers.prototype);
    let deleted = false;
    const events = [];
    gateway.chatService = {
      getRoomById: async () => ({ _id: 'room-id', name: 'project-room', createdBy: scenario.createdBy, members: scenario.members || [], moderators: scenario.moderators || [] }),
      getUserById: async () => ({ username: scenario.username, globalRole: scenario.role === 'owner' ? 'user' : scenario.role }),
      isOwner: username => username === 'owner',
      deleteRoom: async () => { deleted = true; return {}; },
      getAllPublicRooms: async () => [],
      getUserSocketIds: async () => [],
      getUserRoomCount: async () => ({ created: 0, limit: 3 }),
    };
    gateway.server = {
      in: () => ({ socketsLeave() {} }),
      to: () => ({ emit: (event, payload) => events.push({ event, payload }) }),
      emit: (event, payload) => events.push({ event, payload }),
    };
    const client = {
      rooms: new Set(),
      data: { user: { type: 'access', userId: 'actor-id', username: scenario.username } },
      emit: (event, payload) => events.push({ event, payload }),
    };

    await gateway.handleDeleteRoom({ roomId: 'room-id' }, client);

    assert.equal(deleted, scenario.allowed, `${scenario.username} deletion permission`);
    assert.equal(events.some(event => event.event === 'error'), !scenario.allowed);
  }
});

test('normal users receive HTTP 403 when accessing the report dashboard', async () => {
  const service = Object.create(ReportService.prototype);
  service.userModel = {
    findOne: async () => ({ globalRole: 'user' }),
  };
  service.chatService = { getUserHierarchyWeight: async () => 0 };

  await assert.rejects(
    service.listReports('regular'),
    error => error.getStatus() === 403,
  );
});

test('room moderators can access the reports dashboard for rooms they moderate', async () => {
  const service = Object.create(ReportService.prototype);
  service.userModel = {
    findOne: async () => ({ globalRole: 'user' }),
  };
  service.chatService = {
    getUserHierarchyWeight: async (username, roomName) =>
      username === 'room-mod' && roomName === 'lobby' ? 20 : 0,
  };

  await assert.doesNotReject(service.requireModerator('room-mod', 'lobby'));
  await assert.rejects(
    service.requireModerator('room-mod'),
    error => error.getStatus() === 403,
  );
});

test('banned users view returns only active platform bans and their latest ban record', async () => {
  const service = Object.create(ReportService.prototype);
  const users = [{ _id: 'user-id', username: 'banned-user', displayName: 'Banned User' }];
  const banLogs = [{ targetUser: 'banned-user', moderator: 'room-mod', reason: 'Repeated spam', createdAt: new Date('2026-10-01T00:00:00Z') }];
  let userFilter;
  let logFilter;
  let roomBanFilter;
  service.userModel = {
    findOne: async () => ({ globalRole: 'user' }),
    find: filter => {
      userFilter = filter;
      return {
        select() { return this; },
        sort() { return this; },
        skip() { return this; },
        limit() { return this; },
        lean: async () => users,
      };
    },
    countDocuments: async () => 1,
  };
  service.moderationLogModel = {
    find: filter => {
      logFilter = filter;
      return {
        select() { return this; },
        sort() { return this; },
        lean: async () => banLogs,
      };
    },
  };
  service.roomBanModel = {
    find: filter => {
      roomBanFilter = filter;
      return { sort() { return this; }, lean: async () => [] };
    },
    countDocuments: async () => 0,
  };
  service.chatService = { getUserHierarchyWeight: async () => 20, isOwner: () => false };

  const result = await service.listBannedUsers('room-mod', 0, 'banned', 'lobby');

  assert.equal(userFilter.isPlatformBanned, true);
  assert.equal(userFilter.$or[0].username.$regex, 'banned');
  assert.deepEqual(logFilter.action.$in, ['platform_ban', 'platform_banned']);
  assert.equal(roomBanFilter.roomName, 'lobby');
  assert.equal(roomBanFilter.isActive, true);
  assert.equal(result.total, 1);
  assert.equal(result.users[0].recordKind, 'platform');
  assert.equal(result.users[0].ban.reason, 'Repeated spam');
});

test('only one moderator can resolve a report at a time', async () => {
  const reportId = new Types.ObjectId();
  const targetId = new Types.ObjectId();
  const state = {
    _id: reportId,
    reporterUserId: new Types.ObjectId(),
    reportedUserId: targetId,
    reporterUsername: 'reporter',
    reportedUsername: 'target',
    details: 'details',
    status: 'pending',
  };
  const cloneReport = () => ({ ...state });
  const queryResult = value => {
    const promise = Promise.resolve(value);
    return {
      then: promise.then.bind(promise),
      select: () => Promise.resolve(value),
    };
  };
  const reportModel = {
    findById: () => queryResult(cloneReport()),
    findOneAndUpdate: (filter, update) => {
      const requestedToken = update.$set?.processingToken;
      if (requestedToken) {
        const mayClaim = ['pending', 'under_review'].includes(state.status) &&
          !state.processingToken &&
          (!state.processingAction || state.processingAction === update.$set.processingAction);
        if (!mayClaim) return Promise.resolve(null);
      } else if (state.processingToken !== filter.processingToken) {
        return Promise.resolve(null);
      }

      Object.assign(state, update.$set || {});
      for (const field of Object.keys(update.$unset || {})) delete state[field];
      return Promise.resolve(cloneReport());
    },
    updateOne: async () => ({ matchedCount: 1 }),
  };
  const target = { _id: targetId, username: 'target', globalRole: 'user' };
  const service = Object.create(ReportService.prototype);
  service.reportModel = reportModel;
  service.userModel = {
    findOne: async () => ({ globalRole: 'admin' }),
    findById: async () => target,
  };
  service.moderationLogModel = { updateOne: async () => ({ upsertedCount: 1 }) };
  service.notificationService = {
    createPlatformModerationNotification: async () => ({ id: 'target-notification' }),
    createNotification: async () => ({ id: 'report-notification' }),
  };
  service.chatGateway = {
    emitNotificationToUser: async () => undefined,
    disconnectUserSockets: async () => undefined,
  };
  service.chatService = {
    getUserHierarchyWeight: async () => 80,
    getModerationActorRole: async () => 'admin',
  };

  const outcomes = await Promise.allSettled([
    service.resolveReport('moderator-a', reportId.toString(), 'warn'),
    service.resolveReport('moderator-b', reportId.toString(), 'warn'),
  ]);

  assert.equal(outcomes.filter(outcome => outcome.status === 'fulfilled').length, 1);
  assert.equal(state.status, 'resolved');
});

test('platform warning records count toward warning eligibility', async () => {
  const service = Object.create(ChatService.prototype);
  let filter;
  service.moderationLogModel = {
    countDocuments: async query => {
      filter = query;
      return 1;
    },
  };

  assert.equal(await service.hasActiveWarnings('alice'), true);
  assert.deepEqual(filter.action, { $in: ['platform_warning', 'warn'] });
});


test('room-wide history permissions protect the lobby and exclude moderators', () => {
  const gateway = Object.create(ChatGatewayRoomHandlers.prototype);
  gateway.chatService = { isOwner: name => name === 'platform' };
  const room = { name: 'project', createdBy: 'creator' };
  for (const [username, globalRole, expected] of [
    ['member', 'user', false], ['mod', 'global_mod', false],
    ['creator', 'user', true], ['admin', 'admin', true], ['platform', 'user', true],
  ]) {
    assert.equal(gateway.canClearRoom(room, { username, globalRole }), expected);
  }
  assert.equal(gateway.canClearRoom({ ...room, name: 'General' }, { username: 'creator' }), false);
});

test('history boundaries isolate viewers and use the latest shared or personal clear', async () => {
  const service = Object.create(ChatService.prototype);
  const rows = new Map();
  const history = {
    updateOne: async ({ _id }, update) => rows.set(_id, { ...update.$set, ...update.$max }),
    find: ({ _id }) => ({ toArray: async () => _id.$in.map(key => rows.get(key)).filter(Boolean) }),
  };
  service.consumeReportSubmission = async () => true;
  service.messageModel = { db: { collection: name => name === 'chat_history_state' ? history : { insertOne: async () => {} } } };
  const mine = await service.clearHistory('room', 'project', 'alice');
  assert.deepEqual(await service.visible('room', 'project', 'alice'), { createdAt: { $gt: mine } });
  assert.deepEqual(await service.visible('room', 'project', 'bob'), {});
  const shared = await service.clearHistory('room', 'project', 'creator', true);
  assert.deepEqual(await service.visible('room', 'project', 'bob'), { createdAt: { $gt: shared } });
  assert.deepEqual(await service.visible('dm', 'project', 'alice'), {});
  await assert.rejects(service.clearHistory('dm', 'project', 'alice', true));
  service.dmConversationModel = { exists: async () => false };
  await assert.rejects(service.clearDMHistory('a'.repeat(24), 'outsider', true));
});

test('cleanup respects unilateral clears, the earlier DM boundary and reported messages', async () => {
  const service = Object.create(ChatService.prototype);
  const through = new Date('2026-01-10');
  const earlier = new Date('2026-01-05');
  let second = null;
  const history = {
    find: () => [{ kind: 'dm', viewer: 'alice', chat: 'thread', through }],
    findOne: async () => second,
  };
  service.messageModel = { db: { collection: () => history } };
  service.dmConversationModel = { findById: () => ({
    select: () => ({ lean: async () => ({ participants: ['alice', 'bob'] }) }),
  }) };
  const deleted = [];
  service.dmMessageModel = { deleteMany: async filter => deleted.push(filter) };
  await service.cleanupClearedHistory(new Date('2026-03-01'));
  assert.equal(deleted.length, 0);
  second = { through: earlier };
  await service.cleanupClearedHistory(new Date('2026-03-01'));
  assert.deepEqual(deleted, [{
    conversationId: 'thread', createdAt: { $lte: earlier }, isReported: { $ne: true }, isDeleted: false,
  }]);
});

test('DM clear keeps the conversation and delete hides it only for the participant', async () => {
  const service = Object.create(ChatService.prototype);
  const id = 'a'.repeat(24);
  const writes = [];
  service.dmConversationModel = {
    exists: async filter => filter._id === id && filter.participants === 'alice',
    updateOne: async (filter, update) => writes.push({ filter, update }),
  };
  const through = new Date();
  service.clearHistory = async (kind, chat, actor) => {
    assert.deepEqual([kind, chat, actor], ['dm', id, 'alice']);
    return through;
  };
  await service.clearDMHistory(id, 'alice', false);
  await service.clearDMHistory(id, 'alice', true);
  await assert.rejects(service.clearDMHistory(id, 'other', true));
  assert.equal(writes.length, 2);
  assert.deepEqual(writes[0].update, { $set: { 'unreadCount.alice': 0 } });
  assert.deepEqual(writes[1].update.$addToSet, { deletedBy: 'alice' });
  assert.equal(writes[1].filter.participants, 'alice');
  assert.equal(writes[1].filter.$or[0].lastMessageAt.$lte, through);
});
