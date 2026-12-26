const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const mongoose = require('mongoose');

// Supply a local MongoDB server. Only the new, randomly named test database is dropped.
test('scoped appeals', { skip: !process.env.APPEAL_TEST_MONGO_URI }, async t => {
  require('reflect-metadata');
  require('ts-node/register/transpile-only');
  process.env.OWNER_ID = 'boss';
  const { ChatService } = require('../src/chat/chat.service');
  const { ModerationPermissionService } = require('../src/chat/moderation-permission.service');
  const { AppealService } = require('../src/appeal/appeal.service');
  const { AppealController } = require('../src/appeal/appeal.controller');
  const dbName = 'appeals_test_' + randomUUID().replaceAll('-', '');
  const db = await mongoose.createConnection(process.env.APPEAL_TEST_MONGO_URI, { dbName }).asPromise();
  t.after(async () => {
    try { if (db.name === dbName) await db.dropDatabase(); }
    finally { await db.close(); }
  });
  const model = (name, file) => db.model(name, require('../src/schemas/' + file + '.schema')[name + 'Schema']);
  const User = model('User', 'user');
  const Room = model('Room', 'room');
  const Ban = model('RoomBan', 'room-ban');
  const Log = model('ModerationLog', 'moderation-log');
  const Appeal = model('Appeal', 'appeal');
  const chat = Object.assign(Object.create(ChatService.prototype), {
    roomModel: Room, userModel: User, roomBanModel: Ban, moderationLogModel: Log,
  });
  const svc = new AppealService(Appeal, User, Log, Ban, Room, chat, new ModerationPermissionService(chat));
  const api = new AppealController(svc);
  await Appeal.init();
  await Appeal.collection.createIndex({ username: 1 }, {
    name: 'one_pending_appeal', unique: true, partialFilterExpression: { status: 'pending' },
  });
  await svc.onModuleInit();
  assert.equal(await Appeal.collection.indexExists('one_pending_appeal'), false);
  const names = ['target', 'other', 'creator', 'mod', 'issuer', 'boss', 'admin', 'global'];
  await User.collection.insertMany(names.map(username => ({
    username, email: username + '@example.org',
    globalRole: username === 'admin' ? 'admin' : username === 'global' ? 'global_mod' : 'user',
  })));
  const req = { user: { username: 'target', userId: String((await User.findOne({ username: 'target' }))._id) } };
  const roomBan = async (roomName, bannedBy = 'issuer', bannedByWeight = 20, extra = {}) => {
    const room = await Room.findOneAndUpdate({ name: roomName }, { $setOnInsert: {
      createdBy: 'creator', members: ['creator', 'mod', 'issuer'], moderators: ['mod', 'issuer'], isActive: true,
    } }, { upsert: true, new: true });
    const ban = await Ban.create({ roomName, username: 'target', bannedBy, bannedByWeight, ...extra });
    await Log.create({ action: 'ban', scope: 'room', targetUser: 'target', moderator: bannedBy,
      roomName, roomId: String(room._id), relatedRecordId: String(ban._id) });
    return ban;
  };
  const platformBan = async moderator => {
    const user = await chat.banUserPlatform('target', true);
    await Log.create({ moderator, targetUser: 'target', scope: 'platform', action: 'platform_ban',
      relatedRecordId: user.platformBanRef });
  };
  const submit = roomName => api.submitAppeal(req, { reason: 'Please review', roomName, banType: roomName ? 'room' : 'platform' });
  const decide = (a, who, decision = 'approved') => svc.reviewAppeal(String(a._id), who, decision, 'Reviewed');
  const active = async ban => (await Ban.findById(ban._id)).isActive;
  await t.test('unbanned, missing, expired and mismatched accounts are denied', async () => {
    await assert.rejects(submit(), /No active/);
    await assert.rejects(submit('missing'), /No active/);
    await roomBan('expired', 'issuer', 20, { banType: 'temporary', expiresAt: new Date(0) });
    await assert.rejects(submit('expired'), /No active/);
    await assert.rejects(api.myRooms({ user: { ...req.user, username: 'other' } }), /sign in/);
  });
  const first = await roomBan('first');
  const second = await roomBan('second', 'creator', 40);
  const a = await submit('first');
  const b = await submit('second');
  await t.test('distinct room appeals coexist and duplicates are refused', async () => {
    assert.equal(a.roomBanId, String(first._id));
    assert.equal((await api.myRooms(req)).length, 2);
    await assert.rejects(submit('first'), /pending/);
    await assert.rejects(svc.submitAppeal('other', 'review', 'room', 'first'), /No active/);
  });
  await t.test('outsiders, peers, junior moderators and issuers cannot decide', async () => {
    await assert.rejects(svc.getAppeal(String(a._id), 'other'), /permission/);
    await assert.rejects(decide(a, 'other'), /permission/);
    for (const action of ['approved', 'rejected']) {
      await assert.rejects(decide(a, 'issuer', action), /issued/);
      await assert.rejects(decide(b, 'mod', action), /above/);
      await assert.rejects(decide(a, 'mod', action), /above/);
    }
  });
  await t.test('eligible room moderator can reject lower-weight legacy decision and cooldown is scoped', async () => {
    const low = await roomBan('low', 'other', 0);
    const rejected = await decide(await submit('low'), 'mod', 'rejected');
    assert.equal(rejected.adminNote, 'Reviewed');
    assert.equal(rejected.reviewedBy, 'mod');
    assert.ok(rejected.reviewedAt && await active(low));
    await assert.rejects(submit('low'), /24 hours/);
  });
  await platformBan('boss');
  const p = await submit();
  await t.test('platform ban blocks room submissions and issuer reviews, including owner', async () => {
    await assert.rejects(submit('first'), /platform access/);
    await assert.rejects(submit(), /pending/);
    for (const action of ['approved', 'rejected']) await assert.rejects(decide(p, 'boss', action), /issued/);
    await assert.rejects(decide(p, 'global'), /not found/);
    assert.equal((await svc.getAppeals('admin', 'pending')).length, 3);
  });
  await t.test('room owner approval preserves platform and second room bans', async () => {
    await decide(a, 'creator');
    assert.equal(await active(first), false);
    assert.ok(await active(second) && await chat.isPlatformBanned('target'));
  });
  await t.test('admin approval of owner ban leaves room bans intact', async () => {
    await decide(p, 'admin');
    assert.equal(await chat.isPlatformBanned('target'), false);
    assert.ok(await active(second));
    assert.equal((await api.myRooms(req)).find(row => row.roomName === 'first').status, 'approved');
  });
  await t.test('lifted and replaced bans cannot be changed by stale reviews', async () => {
    await Ban.updateOne({ _id: second._id }, { isActive: false });
    await assert.rejects(decide(b, 'global'), /no longer/);
    const replacement = await roomBan('second');
    await assert.rejects(decide(b, 'global'), /no longer/);
    assert.ok(await active(replacement));
    await decide(await submit('second'), 'global');
    await platformBan('admin');
    const old = await submit();
    await chat.banUserPlatform('target', false);
    await platformBan('admin');
    await assert.rejects(decide(old, 'boss'), /no longer/);
    assert.ok(await chat.isPlatformBanned('target'));
    await decide(await submit(), 'boss');
    assert.equal(await chat.isPlatformBanned('target'), false);
    for (const action of ['appeal_submitted', 'appeal_approved', 'appeal_rejected']) assert.ok(await Log.exists({ action }));
  });

  await t.test('concurrent submissions and reviews have one winner, failed audit rolls back', async () => {
    const ban = await roomBan('race', 'issuer', 20, { banType: 'temporary', expiresAt: new Date(Date.now() + 600000) });
    const attempts = await Promise.allSettled([submit('race'), submit('race')]);
    assert.equal(attempts.filter(r => r.status === 'fulfilled').length, 1);
    const appeal = attempts.find(r => r.status === 'fulfilled').value;
    const original = svc.audit;
    svc.audit = async () => { throw new Error('audit unavailable'); };
    try { await assert.rejects(decide(appeal, 'creator'), /audit unavailable/); }
    finally { svc.audit = original; }
    assert.equal((await Appeal.findById(appeal._id)).status, 'pending');
    assert.ok(await active(ban));
    const reviews = await Promise.allSettled([decide(appeal, 'creator'), decide(appeal, 'global')]);
    assert.equal(reviews.filter(r => r.status === 'fulfilled').length, 1);
    assert.equal(await active(ban), false);
  });
  await t.test('report bans require the specific matching log and support platform rejection', async () => {
    const ref = randomUUID();
    await User.updateOne({ username: 'target' }, { isPlatformBanned: true, platformBanRef: ref });
    await assert.rejects(submit(), /No active/);
    await Log.create({ moderator: 'admin', targetUser: 'target', scope: 'report', action: 'platform_banned', relatedReportId: ref });
    const appeal = await submit();
    await decide(appeal, 'boss', 'rejected');
    assert.ok(await chat.isPlatformBanned('target'));
    await assert.rejects(submit(), /24 hours/);
  });
});
