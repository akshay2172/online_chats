require('ts-node/register/transpile-only');
require('reflect-metadata');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { DeletedMessageLogsService } = require('../src/deleted-message-logs/deleted-message-logs.service');
const { ChatService } = require('../src/chat/chat.service');

function chain(value) {
  const query = {
    select() { return query; },
    sort() { return query; },
    skip() { return query; },
    limit() { return query; },
    lean: async () => value,
  };
  return query;
}

function makeService({ actor, sender, room, existingLog, logWriteResult, rooms = [] } = {}) {
  const service = Object.create(DeletedMessageLogsService.prototype);
  const state = { write: null, filter: null, sort: null, skip: null, limit: null };
  const findOneResults = { log: existingLog || null };
  service.userModel = {
    findOne: ({ username }) => ({
      select() { return this; },
      lean: async () => (username === actor?.username ? actor : username === sender?.username ? sender : null),
    }),
  };
  service.roomModel = {
    findOne: () => ({
      select() { return this; },
      lean: async () => room || null,
    }),
    find: filter => {
      state.roomFilter = filter;
      return {
        select() { return this; },
        lean: async () => rooms,
      };
    },
  };
  service.deletedMessageLogModel = {
    findOne: () => ({ lean: async () => findOneResults.log }),
    findOneAndUpdate: (filter, update) => {
      state.write = { filter, update };
      if (logWriteResult instanceof Error) throw logWriteResult;
      if (typeof logWriteResult === 'function') return { lean: async () => logWriteResult(filter, update) };
      return { lean: async () => ({ _id: 'log-1', ...update.$setOnInsert }) };
    },
    deleteOne: async filter => { state.deleted = filter; },
    find: filter => {
      state.filter = filter;
      return {
        sort(spec) { state.sort = spec; return this; },
        skip(n) { state.skip = n; return this; },
        limit(n) { state.limit = n; return this; },
        select() { return this; },
        lean: async () => rooms.logs || [],
      };
    },
    countDocuments: async filter => {
      state.countFilter = filter;
      return rooms.total || 0;
    },
  };
  return { service, state };
}

const baseMessage = {
  _id: 'message-1',
  room: 'general',
  sender: 'alice',
  message: 'Hello everyone, how are you?',
  messageType: 'text',
  createdAt: new Date('2026-12-15T10:30:00.000Z'),
};
const alice = { _id: 'user-alice', username: 'alice', displayName: 'Aman', globalRole: 'user' };
const roomDoc = {
  _id: 'room-1',
  name: 'general',
  displayName: 'General Chat',
  createdBy: 'room-owner',
  moderators: ['room-mod'],
};
const baseActor = { _id: 'user-alice', username: 'alice', displayName: 'Aman', globalRole: 'user' };

test('self deletion stores a complete snapshot and self_deleted type', async () => {
  const { service, state } = makeService({ actor: alice, sender: alice, room: roomDoc });
  const result = await service.recordDeletion(
    { ...baseMessage, fileData: { filename: 'secret-url', originalName: 'report.pdf', mimetype: 'application/pdf', size: 1234, url: '/uploads/private/report.pdf' } },
    'alice',
  );
  assert.equal(result.created, true);
  const doc = state.write.update.$setOnInsert;
  assert.equal(doc.originalMessageId, 'message-1');
  assert.equal(doc.originalContent, 'Hello everyone, how are you?');
  assert.equal(doc.messageType, 'text');
  assert.equal(doc.senderId, 'user-alice');
  assert.equal(doc.senderUsername, 'alice');
  assert.equal(doc.senderName, 'Aman');
  assert.equal(doc.deleterId, 'user-alice');
  assert.equal(doc.deleterName, 'Aman');
  assert.equal(doc.deleterRole, 'member');
  assert.equal(doc.roomId, 'room-1');
  assert.equal(doc.roomName, 'General Chat');
  assert.equal(doc.originalCreatedAt.toISOString(), '2026-12-15T10:30:00.000Z');
  assert.ok(doc.deletedAt instanceof Date);
  assert.equal(doc.deletionType, 'self_deleted');
  assert.deepEqual(doc.attachmentMetadata, {
    filename: 'secret-url',
    originalName: 'report.pdf',
    mimetype: 'application/pdf',
    size: 1234,
  });
  assert.equal('url' in doc.attachmentMetadata, false, 'private attachment URL must not be stored');
});

test('deletion types follow the actor role at deletion time', async () => {
  const cases = [
    { actor: { _id: 'u', username: 'mod', displayName: 'Mod', globalRole: 'global_mod' }, role: 'global_mod', type: 'moderator_deleted' },
    { actor: { _id: 'u', username: 'admin', displayName: 'Admin', globalRole: 'admin' }, role: 'admin', type: 'admin_deleted' },
    { actor: { _id: 'u', username: 'room-owner', displayName: 'Room Owner', globalRole: 'user' }, role: 'room_admin', type: 'admin_deleted' },
    { actor: { _id: 'u', username: 'room-mod', displayName: 'Room Mod', globalRole: 'user' }, role: 'room_moderator', type: 'moderator_deleted' },
  ];
  for (const entry of cases) {
    const { service, state } = makeService({ actor: entry.actor, sender: alice, room: roomDoc });
    await service.recordDeletion(baseMessage, entry.actor.username);
    const doc = state.write.update.$setOnInsert;
    assert.equal(doc.deleterRole, entry.role);
    assert.equal(doc.deletionType, entry.type);
  }

  const previousOwner = process.env.OWNER_ID;
  process.env.OWNER_ID = 'platform-owner';
  try {
    const owner = { _id: 'owner-id', username: 'platform-owner', displayName: 'Owner', globalRole: 'user' };
    const { service, state } = makeService({ actor: owner, sender: alice, room: roomDoc });
    await service.recordDeletion(baseMessage, 'platform-owner');
    const doc = state.write.update.$setOnInsert;
    assert.equal(doc.deleterRole, 'owner');
    assert.equal(doc.deletionType, 'owner_deleted');
  } finally {
    if (previousOwner === undefined) delete process.env.OWNER_ID;
    else process.env.OWNER_ID = previousOwner;
  }
});

test('a normal member cannot delete another user message and no log is written', async () => {
  const { service, state } = makeService({ actor: { ...alice, username: 'bob' }, sender: alice, room: roomDoc });
  await assert.rejects(
    () => service.recordDeletion(baseMessage, 'bob'),
    error => error.getStatus() === 403,
  );
  assert.equal(state.write, null);
});

test('retried deletion returns the existing log instead of creating a duplicate', async () => {
  const existingLog = { _id: 'log-1', originalMessageId: 'message-1' };
  const { service, state } = makeService({ actor: alice, sender: alice, room: roomDoc, existingLog });
  const result = await service.recordDeletion(baseMessage, 'alice');
  assert.equal(result.created, false);
  assert.equal(result.log._id, 'log-1');
  assert.equal(state.write, null);
});

test('a concurrent duplicate key error returns the winning audit record', async () => {
  let calls = 0;
  const { service } = makeService({ actor: alice, sender: alice, room: roomDoc });
  const duplicate = Object.assign(new Error('duplicate key'), { code: 11000 });
  service.deletedMessageLogModel.findOne = () => ({
    lean: async () => (++calls === 1 ? null : { _id: 'winner', originalMessageId: 'message-1' }),
  });
  service.deletedMessageLogModel.findOneAndUpdate = () => {
    throw duplicate;
  };
  const result = await service.recordDeletion(baseMessage, 'alice');
  assert.equal(result.created, false);
  assert.equal(result.log._id, 'winner');
});

function chatServiceWith({ message, actorWeight = 0, targetWeight = 0, recordError } = {}) {
  const service = Object.create(ChatService.prototype);
  const calls = { record: 0, update: 0 };
  service.getMessageById = async () => message;
  service.getUserHierarchyWeight = async (username) => (username === 'bob' ? actorWeight : targetWeight);
  service.deletedMessageLogsService = {
    recordDeletion: async () => {
      calls.record += 1;
      if (recordError) throw recordError;
      return { created: true, log: { _id: 'log-1' } };
    },
    removeRecord: async () => undefined,
  };
  service.messageModel = {
    findByIdAndUpdate: () => {
      calls.update += 1;
      return { exec: async () => ({ ...message, isDeleted: true }) };
    },
  };
  return { service, calls };
}

test('unauthorized message deletion is rejected before any audit write or update', async () => {
  const { service, calls } = chatServiceWith({ message: baseMessage, actorWeight: 0, targetWeight: 0 });
  await assert.rejects(
    () => service.deleteMessageWithAudit('message-1', 'bob'),
    error => error.getStatus() === 403,
  );
  assert.equal(calls.record, 0);
  assert.equal(calls.update, 0);
});

test('message is not deleted when the audit record cannot be created', async () => {
  const { service, calls } = chatServiceWith({
    message: baseMessage,
    recordError: new Error('audit store offline'),
  });
  await assert.rejects(() => service.deleteMessageWithAudit('message-1', 'alice'), /audit store offline/);
  assert.equal(calls.record, 1);
  assert.equal(calls.update, 0);
});

test('message is marked deleted after the audit record is written', async () => {
  const { service, calls } = chatServiceWith({ message: baseMessage });
  const deleted = await service.deleteMessageWithAudit('message-1', 'alice');
  assert.equal(deleted.isDeleted, true);
  assert.equal(calls.record, 1);
  assert.equal(calls.update, 1);
});

test('platform owner, admin, and global moderator receive all logs', async () => {
  const previousOwner = process.env.OWNER_ID;
  process.env.OWNER_ID = 'owner';
  try {
    for (const actor of [
      { _id: 'o', username: 'owner', globalRole: 'user' },
      { _id: 'a', username: 'admin', globalRole: 'admin' },
      { _id: 'm', username: 'mod', globalRole: 'global_mod' },
    ]) {
      const { service, state } = makeService({ actor, rooms: [] });
      service.roomModel.find = () => ({ select() { return this; }, lean: async () => [{ _id: 'room-1', name: 'general', displayName: 'General Chat' }] });
      const result = await service.listLogs(actor.username, {});
      assert.equal(result.scope, 'all');
      assert.equal('roomId' in state.filter, false, 'platform staff are not restricted by room');
      assert.deepEqual(result.rooms, [{ id: 'room-1', name: 'General Chat' }]);
    }
  } finally {
    if (previousOwner === undefined) delete process.env.OWNER_ID;
    else process.env.OWNER_ID = previousOwner;
  }
});

test('room admin sees only rooms they own and cannot bypass the room filter', async () => {
  const actor = { _id: 'ra', username: 'room-owner', globalRole: 'user' };
  const ownedRoom = { _id: 'room-1', name: 'general', displayName: 'General Chat' };
  const { service, state } = makeService({ actor, rooms: [ownedRoom] });
  service.roomModel.find = filter => {
    state.roomFilter = filter;
    return { select() { return this; }, lean: async () => [ownedRoom] };
  };
  const result = await service.listLogs('room-owner', {});
  assert.equal(result.scope, 'owned_rooms');
  assert.deepEqual(state.roomFilter, { createdBy: 'room-owner' });
  assert.deepEqual(state.filter.roomId, { $in: ['room-1'] });

  await assert.rejects(
    () => service.listLogs('room-owner', { roomId: 'room-2' }),
    error => error.getStatus() === 403,
  );
});

test('room moderator and normal user are denied access', async () => {
  for (const actor of [
    { _id: 'rm', username: 'room-mod', globalRole: 'user' },
    { _id: 'u', username: 'normal', globalRole: 'user' },
  ]) {
    const { service } = makeService({ actor, rooms: [] });
    service.roomModel.find = () => ({ select() { return this; }, lean: async () => [] });
    await assert.rejects(
      () => service.listLogs(actor.username, {}),
      error => error.getStatus() === 403,
    );
  }
});

test('missing or unauthenticated actor is rejected', async () => {
  const { service } = makeService({ actor: null });
  await assert.rejects(() => service.listLogs('', {}), error => error.getStatus() === 401);
  await assert.rejects(() => service.listLogs('ghost', {}), error => error.getStatus() === 401);
});

test('query parameters are validated, sanitized, paginated, and sorted safely', async () => {
  const actor = { _id: 'a', username: 'admin', globalRole: 'admin' };
  const rooms = [{ _id: 'room-1', name: 'general', displayName: 'General Chat' }];
  const { service, state } = makeService({ actor, rooms });
  service.roomModel.find = () => ({ select() { return this; }, lean: async () => rooms });
  service.deletedMessageLogModel.countDocuments = async () => 120;
  service.deletedMessageLogModel.find = filter => {
    state.filter = filter;
    return {
      sort(spec) { state.sort = spec; return this; },
      skip(n) { state.skip = n; return this; },
      limit(n) { state.limit = n; return this; },
      select() { return this; },
      lean: async () => [{ _id: 'log-1' }],
    };
  };

  const result = await service.listLogs('admin', {
    page: '1',
    limit: '500',
    search: 'am.*an',
    roomId: 'room-1',
    senderId: 'alice',
    deleterId: 'mod',
    deletionType: 'moderator_deleted',
    startDate: '2026-12-01',
    endDate: '2026-12-15',
    sort: 'oldest',
  });
  assert.equal(result.pageSize, 100, 'page size is capped');
  assert.equal(result.totalPages, 2);
  assert.equal(state.skip, 100);
  assert.equal(state.limit, 100);
  assert.deepEqual(state.sort, { deletedAt: 1, _id: 1 });
  assert.equal(state.filter.roomId, 'room-1');
  assert.equal(state.filter.deletionType, 'moderator_deleted');
  assert.equal(state.filter.deletedAt.$gte.toISOString(), '2026-12-01T00:00:00.000Z');
  assert.equal(state.filter.deletedAt.$lte.toISOString(), '2026-12-15T23:59:59.999Z');
  const searchCondition = state.filter.$and.find(item => item.$or?.some(part => part.originalContent));
  assert.equal(searchCondition.$or[0].originalContent.$regex, 'am\\.\\*an');

  for (const badQuery of [
    { search: { $ne: '' } },
    { deletionType: 'made_up' },
    { sort: 'random' },
    { page: '-1' },
    { limit: 'abc' },
    { startDate: 'not-a-date' },
    { startDate: '2026-12-20', endDate: '2026-12-01' },
  ]) {
    await assert.rejects(
      () => service.listLogs('admin', badQuery),
      error => error.getStatus() === 400,
    );
  }
});
