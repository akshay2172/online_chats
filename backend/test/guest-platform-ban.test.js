require('ts-node/register/transpile-only');
require('reflect-metadata');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { Types } = require('mongoose');
const { ReportService } = require('../src/report/report.service');
const { ChatService } = require('../src/chat/chat.service');

function listService(roomBans, options = {}) {
  const service = Object.create(ReportService.prototype);
  let roomFilter;
  service.userModel = {
    findOne: async () => ({ globalRole: options.globalRole || 'admin' }),
    find: () => ({ select: () => ({ lean: async () => options.roomUsers || [] }) }),
    countDocuments: async () => 0,
  };
  service.roomBanModel = {
    find: filter => {
      roomFilter = filter;
      return { sort: () => ({ lean: async () => roomBans }) };
    },
    countDocuments: async () => roomBans.length,
  };
  service.moderationLogModel = {
    find: () => ({ select() { return this; }, sort() { return this; }, lean: async () => [] }),
  };
  service.chatService = {
    getUserHierarchyWeight: async () => options.weight ?? 80,
    isOwner: () => false,
  };
  return { service, getRoomFilter: () => roomFilter };
}

function guestPlatformBan(overrides = {}) {
  return {
    _id: new Types.ObjectId(),
    roomName: 'PLATFORM',
    username: 'Guest_visitor',
    targetType: 'guest',
    targetId: 'guest-123',
    targetUsername: 'Guest_visitor',
    bannedBy: 'admin-a',
    reason: 'Abuse',
    banType: 'permanent',
    isActive: true,
    createdAt: new Date('2026-03-01T00:00:00Z'),
    ...overrides,
  };
}

test('guest platform ban is listed as a platform ban and never exposes Room: PLATFORM', async () => {
  const { service } = listService([guestPlatformBan()]);
  const result = await service.listBannedUsers('admin-a', 0);
  assert.equal(result.total, 1);
  const record = result.users[0];
  assert.equal(record.recordKind, 'platform');
  assert.equal(record.targetType, 'guest');
  assert.equal(record.targetId, 'guest-123');
  assert.equal(record.username, 'Guest_visitor');
  assert.equal(record.displayName, 'Guest_visitor');
  assert.equal(record.roomName, undefined);
  assert.equal(record.ban.moderator, 'admin-a');
  assert.equal(record.ban.reason, 'Abuse');
  assert.ok(record.createdAt);
});

test('temporary guest platform ban keeps expiration information', async () => {
  const expiresAt = new Date('2026-12-31T00:00:00Z');
  const { service } = listService([guestPlatformBan({ banType: 'temporary', expiresAt })]);
  const result = await service.listBannedUsers('admin-a', 0);
  assert.equal(result.users[0].recordKind, 'platform');
  assert.equal(result.users[0].ban.expiresAt, expiresAt);
  assert.equal(result.users[0].ban.banType, 'temporary');
});

test('expired guest platform bans are filtered out of the active ban list', async () => {
  const { service, getRoomFilter } = listService([]);
  await service.listBannedUsers('admin-a', 0);
  const activeFilter = getRoomFilter().$or;
  assert.ok(activeFilter.some(entry => entry.banType === 'temporary' && entry.expiresAt.$gt instanceof Date));
  assert.ok(activeFilter.some(entry => entry.banType === 'permanent'));
  assert.equal(getRoomFilter().isActive, true);
});

test('guest room ban keeps the real room and room classification', async () => {
  const roomBan = guestPlatformBan({ roomName: 'lobby', banType: 'permanent' });
  const { service } = listService([roomBan]);
  const result = await service.listBannedUsers('admin-a', 0);
  const record = result.users[0];
  assert.equal(record.recordKind, 'room');
  assert.equal(record.roomName, 'lobby');
  assert.equal(record.targetType, 'guest');
  assert.equal(record.targetId, 'guest-123');
});

test('registered-user platform bans still show as platform bans', async () => {
  const service = Object.create(ReportService.prototype);
  const user = { _id: 'user-1', username: 'alice', displayName: 'Alice', createdAt: new Date('2026-02-01') };
  service.userModel = {
    findOne: async () => ({ globalRole: 'admin' }),
    find: () => ({ select: () => ({ lean: async () => [user] }) }),
    countDocuments: async () => 1,
  };
  service.roomBanModel = {
    find: () => ({ sort: () => ({ lean: async () => [] }) }),
    countDocuments: async () => 0,
  };
  service.moderationLogModel = {
    find: () => ({
      select() { return this; },
      sort() { return this; },
      lean: async () => [{ targetUser: 'alice', moderator: 'admin-a', reason: 'Spam', createdAt: user.createdAt }],
    }),
  };
  service.chatService = { getUserHierarchyWeight: async () => 80, isOwner: () => false };
  const result = await service.listBannedUsers('admin-a', 0);
  assert.equal(result.users[0].recordKind, 'platform');
  assert.equal(result.users[0].username, 'alice');
  assert.equal(result.users[0].ban.reason, 'Spam');
});

function platformUnbanService(options = {}) {
  const service = Object.create(ReportService.prototype);
  const logs = [];
  let unbanCalls = 0;
  service.userModel = {
    findOne: async () => options.actor === null ? null : { username: options.actor || 'admin-a', globalRole: options.globalRole || 'admin' },
  };
  service.chatService = {
    getUserHierarchyWeight: async () => options.weight ?? 80,
    isOwner: () => false,
    unbanGuestPlatform: async () => {
      unbanCalls += 1;
      if (options.notFound) return { found: false, deactivated: 0 };
      return {
        found: true,
        deactivated: unbanCalls === 1 ? 1 : 0,
        recordId: 'ban-record-1',
        username: 'Guest_visitor',
      };
    },
    logModerationAction: async (...args) => { logs.push(args); },
  };
  return { service, logs, getUnbanCalls: () => unbanCalls };
}

test('guest platform unban works without an online guest or guest profile', async () => {
  const { service, logs } = platformUnbanService();
  const result = await service.liftGuestPlatformBan('admin-a', 'guest-123');
  assert.equal(result.success, true);
  assert.equal(result.alreadyLifted, false);
  assert.equal(logs.length, 1);
  assert.equal(logs[0][0], 'platform_unban');
  assert.equal(logs[0][1], 'admin-a');
  assert.equal(logs[0][2], 'Guest_visitor');
  assert.equal(logs[0][3], 'PLATFORM');
  assert.equal(logs[0][6], 'platform');
  assert.deepEqual(logs[0][7], {
    targetType: 'guest',
    targetId: 'guest-123',
    targetUsername: 'Guest_visitor',
  });
});

test('duplicate guest platform unban requests are safe and log once', async () => {
  const { service, logs } = platformUnbanService();
  const first = await service.liftGuestPlatformBan('admin-a', 'guest-123');
  const second = await service.liftGuestPlatformBan('admin-a', 'guest-123');
  assert.equal(first.alreadyLifted, false);
  assert.equal(second.alreadyLifted, true);
  assert.equal(logs.length, 1);
});

test('unknown guest platform ban returns not found', async () => {
  const { service, logs } = platformUnbanService({ notFound: true });
  await assert.rejects(
    service.liftGuestPlatformBan('admin-a', 'guest-unknown'),
    error => error.getStatus() === 404,
  );
  assert.equal(logs.length, 0);
});

test('room-only moderators cannot unban platform bans', async () => {
  const { service, getUnbanCalls } = platformUnbanService({ globalRole: 'user', weight: 0 });
  await assert.rejects(
    service.liftGuestPlatformBan('room-mod', 'guest-123'),
    error => error.getStatus() === 403,
  );
  assert.equal(getUnbanCalls(), 0);
});

test('unauthorized users cannot invoke guest platform unban', async () => {
  const { service, getUnbanCalls } = platformUnbanService({ actor: null });
  await assert.rejects(
    service.liftGuestPlatformBan('nobody', 'guest-123'),
    error => error.getStatus() === 401,
  );
  assert.equal(getUnbanCalls(), 0);
});

test('registered-user platform unban still deactivates the account ban', async () => {
  const service = Object.create(ReportService.prototype);
  const logs = [];
  const notifications = [];
  service.userModel = {
    findOne: async () => ({ _id: 'target-id', username: 'banned-user', globalRole: 'user', isPlatformBanned: true }),
    updateOne: async (filter, update) => {
      assert.deepEqual(filter, { _id: 'target-id', isPlatformBanned: true });
      assert.equal(update.$set.isPlatformBanned, false);
      return { matchedCount: 1 };
    },
  };
  service.chatService = {
    getUserHierarchyWeight: async () => 80,
    logModerationAction: async (...args) => { logs.push(args); },
  };
  service.notificationService = {
    createPlatformModerationNotification: async (...args) => { notifications.push(args); return { _id: 'n-1' }; },
  };
  service.chatGateway = { emitNotificationToUser: async () => {} };
  const result = await service.liftBan('admin-a', 'banned-user');
  assert.equal(result.success, true);
  assert.equal(logs[0][0], 'platform_unbanned');
  assert.equal(notifications[0][0], 'banned-user');
});

function makeGuestBanStore(records) {
  const identityMatch = (record, clause) =>
    (clause.targetId && record.targetId === clause.targetId) ||
    (clause.fingerprint && record.fingerprint === clause.fingerprint);
  const expiryMatch = (record, clause) =>
    clause.banType === record.banType &&
    (clause.banType === 'permanent' || (record.expiresAt && record.expiresAt > clause.expiresAt.$gt));
  return {
    findOne(query) {
      const run = () => {
        if (query.$and) {
          return records.find(record =>
            record.roomName === query.roomName &&
            record.targetType === query.targetType &&
            record.isActive === query.isActive &&
            query.$and[0].$or.some(clause => identityMatch(record, clause)) &&
            query.$and[1].$or.some(clause => expiryMatch(record, clause)),
          ) || null;
        }
        return records.find(record =>
          record.roomName === query.roomName &&
          record.targetType === query.targetType &&
          record.targetId === query.targetId &&
          (query.isActive === undefined || record.isActive === query.isActive),
        ) || null;
      };
      return {
        sort() { return this; },
        lean: async () => run(),
        then(resolve, reject) { return Promise.resolve(run()).then(resolve, reject); },
      };
    },
    async updateMany(filter, update) {
      let modifiedCount = 0;
      for (const record of records) {
        if (record.roomName === filter.roomName &&
            record.targetType === filter.targetType &&
            record.targetId === filter.targetId &&
            record.isActive === filter.isActive) {
          record.isActive = update.$set.isActive;
          modifiedCount += 1;
        }
      }
      return { modifiedCount };
    },
  };
}

test('guest platform unban deactivates guestId and fingerprint enforcement', async () => {
  const records = [{
    _id: { toString: () => 'ban-1' },
    roomName: 'PLATFORM',
    username: 'Guest_visitor',
    targetType: 'guest',
    targetId: 'guest-123',
    targetUsername: 'Guest_visitor',
    fingerprint: 'fp-1',
    banType: 'permanent',
    isActive: true,
  }];
  const service = Object.create(ChatService.prototype);
  service.roomBanModel = makeGuestBanStore(records);

  assert.equal(await service.isGuestPlatformBanned('guest-123'), true);
  assert.equal(await service.isGuestPlatformBanned(undefined, 'fp-1'), true);

  const result = await service.unbanGuestPlatform('guest-123');
  assert.equal(result.found, true);
  assert.equal(result.deactivated, 1);
  assert.equal(result.recordId, 'ban-1');
  assert.equal(result.username, 'Guest_visitor');
  assert.equal(records[0].isActive, false);

  assert.equal(await service.isGuestPlatformBanned('guest-123'), false);
  assert.equal(await service.isGuestPlatformBanned(undefined, 'fp-1'), false);

  const duplicate = await service.unbanGuestPlatform('guest-123');
  assert.equal(duplicate.found, true);
  assert.equal(duplicate.deactivated, 0);
});

test('expired guest platform ban does not enforce a block', async () => {
  const records = [{
    _id: { toString: () => 'ban-2' },
    roomName: 'PLATFORM',
    username: 'Guest_old',
    targetType: 'guest',
    targetId: 'guest-old',
    targetUsername: 'Guest_old',
    fingerprint: 'fp-old',
    banType: 'temporary',
    expiresAt: new Date(Date.now() - 60000),
    isActive: true,
  }];
  const service = Object.create(ChatService.prototype);
  service.roomBanModel = makeGuestBanStore(records);
  assert.equal(await service.isGuestPlatformBanned('guest-old'), false);
  assert.equal(await service.isGuestPlatformBanned(undefined, 'fp-old'), false);
});
