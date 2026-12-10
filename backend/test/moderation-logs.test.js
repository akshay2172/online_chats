require('ts-node/register/transpile-only');
require('reflect-metadata');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { Types } = require('mongoose');
const { ReportService } = require('../src/report/report.service');

function queryResult(value) {
  return { select() { return this; }, sort() { return this; }, skip() { return this; }, limit() { return this; }, lean: async () => value };
}

test('moderators only receive their own moderation logs and personal hidden records are excluded', async () => {
  const service = Object.create(ReportService.prototype);
  let logFilter;
  service.userModel = { findOne: async () => ({ globalRole: 'global_mod' }) };
  service.chatService = { getUserHierarchyWeight: async () => 20, isOwner: () => false };
  service.moderationHideModel = { find: () => ({ select: () => queryResult([{ itemId: 'hidden-log-id' }]) }) };
  service.moderationLogModel = {
    find: filter => { logFilter = filter; return queryResult([{ _id: 'visible-log', moderator: 'mod-a' }]); },
    countDocuments: async () => 1,
  };
  const result = await service.listModerationLogs('mod-a', 0, '', 'lobby');
  assert.equal(logFilter.moderator, 'mod-a');
  assert.deepEqual(logFilter._id, { $nin: ['hidden-log-id'] });
  assert.equal(result.scope, 'personal');
  assert.equal(result.logs[0].moderator, 'mod-a');
});

test('admins receive broad moderation log scope', async () => {
  const service = Object.create(ReportService.prototype);
  let logFilter;
  service.userModel = { findOne: async () => ({ globalRole: 'admin' }) };
  service.chatService = { getUserHierarchyWeight: async () => 80, isOwner: () => false };
  service.moderationHideModel = { find: () => ({ select: () => queryResult([]) }) };
  service.moderationLogModel = {
    find: filter => { logFilter = filter; return queryResult([]); },
    countDocuments: async () => 0,
  };
  const result = await service.listModerationLogs('admin-a', 0, '', 'lobby');
  assert.equal('moderator' in logFilter, false);
  assert.equal(result.scope, 'all');
});

test('hiding a log creates only a user-specific hide record and leaves the audit log intact', async () => {
  const service = Object.create(ReportService.prototype);
  const id = new Types.ObjectId().toString();
  let hiddenWrite;
  service.userModel = { findOne: async () => ({ globalRole: 'global_mod' }) };
  service.chatService = { getUserHierarchyWeight: async () => 20, isOwner: () => false };
  service.moderationLogModel = { findById: () => ({ select: async () => ({ _id: id, moderator: 'mod-a' }) }) };
  service.moderationHideModel = { updateOne: async (...args) => { hiddenWrite = args; } };
  const result = await service.hideModerationLog('mod-a', id, 'lobby');
  assert.deepEqual(hiddenWrite[0], { itemType: 'moderation_log', itemId: id, moderator: 'mod-a' });
  assert.equal(hiddenWrite[2].upsert, true);
  assert.equal(result.hidden, true);
});

test('a moderator cannot hide another moderator’s log', async () => {
  const service = Object.create(ReportService.prototype);
  const id = new Types.ObjectId().toString();
  service.userModel = { findOne: async () => ({ globalRole: 'global_mod' }) };
  service.chatService = { getUserHierarchyWeight: async () => 20, isOwner: () => false };
  service.moderationLogModel = { findById: () => ({ select: async () => ({ _id: id, moderator: 'mod-b' }) }) };
  await assert.rejects(service.hideModerationLog('mod-a', id, 'lobby'), error => error.getStatus() === 404);
});

test('the banned list combines current platform and room bans', async () => {
  const service = Object.create(ReportService.prototype);
  const platformUser = { _id: 'platform-user', username: 'platform-banned', createdAt: new Date('2026-01-01') };
  const roomBan = { _id: new Types.ObjectId(), username: 'room-banned', roomName: 'lobby', bannedBy: 'mod-a', reason: 'Spam', createdAt: new Date('2026-02-01') };
  let roomFilter;
  service.userModel = {
    findOne: async () => ({ globalRole: 'user' }),
    find: filter => ({
      select() { return this; },
      lean: async () => filter.username?.$in ? [{ username: 'room-banned', displayName: 'Room Banned' }] : [platformUser],
    }),
    countDocuments: async () => 1,
  };
  service.roomBanModel = {
    find: filter => { roomFilter = filter; return { sort() { return this; }, lean: async () => [roomBan] }; },
    countDocuments: async () => 1,
  };
  service.moderationLogModel = {
    find: () => ({ select() { return this; }, sort() { return this; }, lean: async () => [{ targetUser: 'platform-banned', moderator: 'admin-a', reason: 'Abuse', createdAt: platformUser.createdAt }] }),
  };
  service.chatService = { getUserHierarchyWeight: async () => 20, isOwner: () => false };
  const result = await service.listBannedUsers('mod-a', 0, '', 'lobby');
  assert.deepEqual(roomFilter.$or.map(item => Object.keys(item)[0]), ['banType', 'banType']);
  assert.equal(result.total, 2);
  assert.deepEqual(result.users.map(user => user.recordKind), ['room', 'platform']);
  assert.equal(result.users[0].roomName, 'lobby');
});

test('room unban verifies hierarchy and writes a new audit log', async () => {
  const service = Object.create(ReportService.prototype);
  const roomBan = { username: 'target', bannedBy: 'mod-b', bannedByWeight: 20, _id: { toString: () => 'ban-record-id' } };
  let unbanned = false;
  let logged;
  const emitted = [];
  const notifications = [];
  service.userModel = { findOne: async () => ({ globalRole: 'user' }) };
  service.chatService = {
    getUserHierarchyWeight: async username => username === 'room-owner' ? 40 : 0,
    isOwner: () => false,
    getRoomByName: async () => ({ name: 'lobby', createdBy: 'room-owner' }),
    getRoomBans: async () => [roomBan],
    unbanUserFromRoom: async () => { unbanned = true; },
    logModerationAction: async (...args) => { logged = args; },
  };
  service.notificationService = { createUnbannedNotification: async (...args) => { notifications.push(args); return { _id: 'notify-1' }; } };
  service.chatGateway = {
    emitRoomEvent: async (...args) => { emitted.push(args); },
    emitNotificationToUser: async (...args) => { emitted.push(args); },
  };
  const result = await service.unbanRoomUser('room-owner', 'lobby', 'target');
  assert.equal(unbanned, true);
  assert.equal(logged[0], 'room_unban');
  assert.equal(logged[5], 'ban-record-id');
  assert.deepEqual(notifications[0], ['target', 'lobby', 'room-owner']);
  assert.deepEqual(emitted[0], ['lobby', 'userUnbanned', { username: 'target', by: 'room-owner' }]);
  assert.equal(emitted[1][0], 'target');
  assert.equal(result.success, true);
});

test('hiding a previous report stores a per-moderator record without deleting the report', async () => {
  const service = Object.create(ReportService.prototype);
  const parentId = new Types.ObjectId();
  const previousId = new Types.ObjectId();
  const reportedUserId = new Types.ObjectId();
  let hideWrite;
  service.userModel = { findOne: async () => ({ globalRole: 'global_mod' }) };
  service.chatService = { getUserHierarchyWeight: async () => 20 };
  service.reportModel = {
    findById: id => ({ select: async () => ({ _id: id, reportedUserId }) }),
  };
  service.moderationHideModel = { updateOne: async (...args) => { hideWrite = args; } };
  const result = await service.hidePreviousReport('mod-a', parentId.toString(), previousId.toString(), 'lobby');
  assert.equal(hideWrite[0].itemType, 'previous_report');
  assert.equal(hideWrite[0].itemId, previousId.toString());
  assert.equal(hideWrite[0].moderator, 'mod-a');
  assert.equal(hideWrite[2].upsert, true);
  assert.equal(result.hidden, true);
});
