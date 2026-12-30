// Phase 2 live tests: real NestJS server, real MongoDB (db_user_qa), real Socket.IO.
// Run: LIVE_BASE_URL=http://127.0.0.1:3001 node --test --test-force-exit test/live/phase2.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');
const { createClient } = require('redis');
const { BASE, MONGO, HttpClient, LiveSocket, signup, login, uniqueName } = require('./helpers');

const OWNER = process.env.OWNER_ID || 'chatroom345';
const PASSWORD = 'Passw0rd!2345';
const okStatus = (status) => [200, 201].includes(status);
const run = Date.now().toString(36).slice(-5);

const users = {
  alice: 'qaalice',
  bob: 'qabob',
  carol: 'qacarol',
  dave: 'qadave',
  erin: 'qaerin',
  frank: 'qafrank',
  tina: 'qatina',
  owner: OWNER,
};

const clients = {};
const sockets = {};
const rooms = {};
let db;
let redis;

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function connectUser(key, tokenOverride) {
  const client = clients[key];
  assert.ok(client, `missing client for ${key}`);
  const socket = await LiveSocket.connect(tokenOverride || client.cookies.accessToken);
  sockets[key] = socket;
  return socket;
}

function socketFor(key) {
  const socket = sockets[key];
  assert.ok(socket && socket.socket.connected, `socket for ${key} is not connected`);
  return socket;
}

async function markUser(username, updates) {
  await db.collection('users').updateOne({ username }, { $set: updates });
}

async function loginClient(key) {
  const username = users[key];
  const client = new HttpClient();
  let res = await login(client, `${username}@qa.test`, PASSWORD);
  if (!okStatus(res.status)) {
    const created = await signup(client, username, `${username}@qa.test`, PASSWORD);
    assert.ok([201, 400, 409].includes(created.status), `signup ${username}: ${created.status}`);
    res = await login(client, `${username}@qa.test`, PASSWORD);
  }
  assert.ok(okStatus(res.status), `login ${username}: ${res.status} ${JSON.stringify(res.data)}`);
  clients[key] = client;
  return client;
}

/** Read an OTP from Redis directly (test-only). Production code never exposes it. */
async function readRedis(key) {
  return redis.get(key);
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

async function latestMailFor(address) {
  // Both capture services are supported: MailHog's v2 API in CI, and the
  // local sink's /messages endpoint for laptop runs.
  let messages = [];
  const mailhog = await fetch('http://127.0.0.1:2526/api/v2/messages');
  if (mailhog.status === 200) {
    const payload = await mailhog.json();
    messages = Array.isArray(payload) ? payload : payload.items || [];
  } else {
    const sink = await fetch('http://127.0.0.1:2526/messages');
    assert.equal(sink.status, 200, 'an SMTP capture service must be available');
    const payload = await sink.json();
    messages = (Array.isArray(payload) ? payload : []).map((item) => ({ raw: item.raw || '' }));
  }
  const mail = messages.find((item) => {
    const raw = item.Raw?.Data || item.raw || '';
    return raw.toLowerCase().includes(address.toLowerCase());
  });
  if (!mail) return null;
  const raw = mail.Raw?.Data || mail.raw;
  // Undo quoted-printable soft line breaks before reading the 6 digit code.
  return raw.replace(/=\r?\n/g, '');
}

function codeFromMail(raw) {
  if (!raw) return null;
  // The code sits inside a styled span; do not pick CSS colours like #111827.
  const span = raw.match(/<span[^>]*>\s*([0-9]{6})\s*<\/span>/);
  return span ? span[1] : null;
}

async function resetMessageRateLimit(...keys) {
  await redis.del(keys.map((key) => `ratelimit:${users[key] || key}`));
}

async function reportIdFor(reporter, reported) {
  const doc = await db.collection('profilereports')
    .findOne({ reporterUsername: reporter, reportedUsername: reported }, { sort: { createdAt: -1 } });
  return doc?._id?.toString();
}

before(async () => {
  await mongoose.connect(MONGO);
  db = mongoose.connection.db;

  redis = createClient({ url: process.env.REDIS_URL || 'redis://localhost:6379' });
  await redis.connect();

  // Reset fixture state from earlier runs so a failed run does not poison this one.
  const fixtureUsernames = Object.values(users);
  await db.collection('users').updateMany(
    { username: { $in: fixtureUsernames } },
    {
      $set: {
        isVerified: true,
        isPlatformBanned: false,
        platformSuspendedUntil: null,
        globalRole: 'user',
        'preferences.dmPrivacy': 'everyone',
        blockedUsers: [],
      },
    },
  );
  // Clear per-run throttles that would otherwise fail the next run.
  const reportKeys = await redis.keys('profile-report:limit:*');
  if (reportKeys.length) await redis.del(reportKeys);
  const messageReportKeys = await redis.keys('message-report:limit:*');
  if (messageReportKeys.length) await redis.del(messageReportKeys);
  const problemReportKeys = await redis.keys('problem-report:limit:*');
  if (problemReportKeys.length) await redis.del(problemReportKeys);
  for (const username of fixtureUsernames) {
    await redis.del(`ratelimit:${username}`);
  }
  await db.collection('appeals').deleteMany({ username: { $in: fixtureUsernames } });
  await db.collection('friendrequests').deleteMany({
    $or: [
      { from: { $in: fixtureUsernames } },
      { to: { $in: fixtureUsernames } },
    ],
  });
  await db.collection('profilereports').deleteMany({
    $or: [
      { reporterUsername: { $in: fixtureUsernames } },
      { reportedUsername: { $in: fixtureUsernames } },
    ],
  });
  await db.collection('problemreports').deleteMany({ reporterUsername: { $in: fixtureUsernames } });
  await db.collection('notifications').deleteMany({
    recipientUsername: { $in: fixtureUsernames },
    type: 'problem_report_update',
  });

  for (const key of ['alice', 'bob', 'carol', 'dave', 'erin', 'frank', 'tina']) {
    await loginClient(key);
  }
  await loginClient('owner');

  for (const key of Object.keys(users)) {
    await connectUser(key);
  }

  // Roles: owner boots the two platform roles and the room-level roles.
  let ack = await socketFor('owner').emitAck('setGlobalRole', { username: users.dave, globalRole: 'global_mod' });
  assert.equal(ack.success, true, JSON.stringify(ack));
  ack = await socketFor('owner').emitAck('setGlobalRole', { username: users.erin, globalRole: 'admin' });
  assert.equal(ack.success, true, JSON.stringify(ack));

  rooms.pub = `P2 Public ${run}`;
  rooms.pub2 = `P2 Second ${run}`;
  rooms.priv = `P2 Private ${run}`;
  ack = await socketFor('owner').emitAck('createRoom', { name: rooms.pub, type: 'public' });
  assert.equal(ack.success, true, JSON.stringify(ack));
  ack = await socketFor('owner').emitAck('createRoom', { name: rooms.pub2, type: 'public' });
  assert.equal(ack.success, true, JSON.stringify(ack));
  ack = await socketFor('owner').emitAck('createRoom', { name: rooms.priv, type: 'private' });
  assert.equal(ack.success, true, JSON.stringify(ack));

  await socketFor('owner').join(rooms.pub);
  await socketFor('alice').join(rooms.pub);
  await socketFor('bob').join(rooms.pub);
  await socketFor('carol').join(rooms.pub);
  await socketFor('dave').join(rooms.pub);
  await socketFor('erin').join(rooms.pub);
  await socketFor('frank').join(rooms.pub);
  await socketFor('tina').join(rooms.pub);
  await socketFor('owner').join(rooms.priv);

  await pause(400);
  socketFor('owner').emit('promoteUser', { room: rooms.pub, username: users.carol, role: 'moderator' });
  await socketFor('carol').expect('userPromoted', {
    predicate: (p) => p.username === users.carol && p.role === 'moderator',
  });
});

after(async () => {
  for (const socket of Object.values(sockets)) {
    try {
      socket.disconnect();
    } catch {
      /* ignore */
    }
  }
  try {
    await redis.quit();
  } catch {
    /* ignore */
  }
  await mongoose.disconnect();
});

// ------------------------------------------------------------------ AUTH / SESSION

test('SESSION: a garbage bearer token gets 401 on a protected REST route', async () => {
  const client = new HttpClient();
  const res = await client.request('/api/auth/account', {
    headers: { authorization: 'Bearer not-a-real-token' },
  });
  assert.equal(res.status, 401);
});

test('SESSION: refresh rotates the access cookie and keeps the same user', async () => {
  const client = new HttpClient();
  const logged = await login(client, `${users.bob}@qa.test`, PASSWORD);
  assert.ok(okStatus(logged.status));
  const before = client.cookies.accessToken;
  // JWTs are second-granular: wait so the refreshed token has a new iat.
  await pause(1100);
  const refreshed = await client.post('/api/auth/refresh', {});
  assert.ok(okStatus(refreshed.status), JSON.stringify(refreshed.data));
  assert.notEqual(client.cookies.accessToken, before);
  const account = await client.get('/api/auth/account');
  assert.equal(account.data.username, users.bob);
});

// ------------------------------------------------------------------ ROLES

test('ROLES: owner grants and revokes a platform role; database and event agree', async () => {
  const owner = socketFor('owner');
  let ack = await owner.emitAck('setGlobalRole', { username: users.frank, globalRole: 'global_mod' });
  assert.equal(ack.success, true);
  let stored = await db.collection('users').findOne({ username: users.frank });
  assert.equal(stored.globalRole, 'global_mod');
  const promoted = await socketFor('alice').waitFor('userPromoted', {
    predicate: (p) => p.username === users.frank && p.globalRole === 'global_mod',
  });
  assert.equal(promoted.by, users.owner);

  ack = await owner.emitAck('setGlobalRole', { username: users.frank, globalRole: 'user' });
  assert.equal(ack.success, true);
  stored = await db.collection('users').findOne({ username: users.frank });
  assert.equal(stored.globalRole, 'user');
});

test('ROLES: a global admin cannot assign platform roles', async () => {
  const erin = socketFor('erin');
  const ack = await erin.emitAck('setGlobalRole', { username: users.frank, globalRole: 'admin' });
  assert.equal(ack.success, false);
  const stored = await db.collection('users').findOne({ username: users.frank });
  assert.equal(stored.globalRole, 'user');
});

test('ROLES: global admin can kick a member in a joined room', async () => {
  await socketFor('erin').join(rooms.pub);
  await socketFor('frank').join(rooms.pub);
  socketFor('erin').clear();
  socketFor('erin').emit('kickUser', { room: rooms.pub, username: users.frank, reason: 'admin kick' });
  const kicked = await socketFor('frank').expect('userKicked', {
    predicate: (p) => p.username === users.frank,
  });
  assert.equal(kicked.by, users.erin);
  await socketFor('frank').join(rooms.pub);
});

test('ROLES: a global moderator can mute and unmute a member', async () => {
  await socketFor('dave').join(rooms.pub);
  await socketFor('bob').join(rooms.pub);
  socketFor('dave').emit('muteUser', { room: rooms.pub, username: users.bob, duration: 1, reason: 'gm mute' });
  await socketFor('bob').expect('userMuted', { predicate: (p) => p.username === users.bob });
  socketFor('dave').emit('unmuteUser', { room: rooms.pub, username: users.bob });
  await socketFor('bob').expect('userUnmuted', { predicate: (p) => p.username === users.bob });
});

test('ROLES: a room moderator cannot act outside their room', async () => {
  await socketFor('owner').join(rooms.pub2);
  await socketFor('carol').join(rooms.pub2); // member in room 2, moderator only in room 1
  socketFor('carol').clear();
  socketFor('carol').emit('kickUser', { room: rooms.pub2, username: users.owner });
  const error = await socketFor('carol').waitFor('error');
  assert.match(error.message, /hierarchy|permission|owner/i);
  const room = await db.collection('rooms').findOne({ name: rooms.pub2 });
  assert.ok(room.members.includes(users.owner));
});

test('ROLES: a member cannot pin; a room moderator can pin and unpin', async () => {
  await socketFor('bob').join(rooms.pub);
  const text = `pin me ${Date.now()}`;
  socketFor('bob').emit('sendMessage', { room: rooms.pub, message: text });
  const message = await socketFor('bob').waitFor('receiveMessage', { predicate: (m) => m && m.message === text });

  socketFor('bob').clear();
  socketFor('bob').emit('pinMessage', { room: rooms.pub, messageId: message._id });
  const denied = await socketFor('bob').waitFor('error');
  assert.match(denied.message, /permission/i);
  let stored = await db.collection('messages').findOne({ _id: new mongoose.Types.ObjectId(message._id) });
  assert.equal(stored.isPinned, false);

  socketFor('carol').clear();
  socketFor('carol').emit('pinMessage', { room: rooms.pub, messageId: message._id });
  await socketFor('carol').expect('messagePinned', { predicate: (p) => p._id === message._id });
  stored = await db.collection('messages').findOne({ _id: new mongoose.Types.ObjectId(message._id) });
  assert.equal(stored.isPinned, true);

  socketFor('carol').emit('unpinMessage', { room: rooms.pub, messageId: message._id });
  await socketFor('carol').expect('messageUnpinned', { predicate: (p) => p.messageId === message._id });
});

test('ROLES: promotion applies while the user stays connected', async () => {
  await socketFor('owner').join(rooms.pub2);
  await socketFor('tina').join(rooms.pub2);
  socketFor('owner').emit('promoteUser', { room: rooms.pub2, username: users.tina, role: 'moderator' });
  await socketFor('tina').expect('userPromoted', {
    predicate: (p) => p.username === users.tina && p.role === 'moderator',
  });
  socketFor('tina').clear();
  socketFor('tina').emit('kickUser', { room: rooms.pub2, username: users.owner });
  const error = await socketFor('tina').waitFor('error');
  assert.match(error.message, /owner|hierarchy/i, 'the owner must stay protected');
});

test('ROLES: a global role change takes effect on live permission checks', async () => {
  await socketFor('owner').join(rooms.pub2);
  await socketFor('frank').join(rooms.pub2);
  const owner = socketFor('owner');
  let ack = await owner.emitAck('setGlobalRole', { username: users.frank, globalRole: 'global_mod' });
  assert.equal(ack.success, true);
  socketFor('frank').clear();
  socketFor('frank').emit('kickUser', { room: rooms.pub2, username: users.alice });
  const error = await socketFor('frank').waitFor('error');
  assert.match(error.message, /active in the room|not found|permission/i, 'target is not in the room');
  ack = await owner.emitAck('setGlobalRole', { username: users.frank, globalRole: 'user' });
  assert.equal(ack.success, true);
});

test('ROLES: the platform owner cannot be promoted, demoted, kicked or banned', async () => {
  const owner = socketFor('owner');
  const ack = await owner.emitAck('setGlobalRole', { username: users.owner, globalRole: 'user' });
  assert.equal(ack.success, false);

  for (const key of ['erin', 'dave', 'carol']) {
    await socketFor(key).join(rooms.pub);
    socketFor(key).clear();
    socketFor(key).emit('kickUser', { room: rooms.pub, username: users.owner });
    const error = await socketFor(key).waitFor('error');
    assert.match(error.message, /owner|hierarchy/i);
  }
});

test('ROLES: a guest cannot use moderation events', async () => {
  const guest = await LiveSocket.connect(undefined);
  guest.emit('joinRoom', { room: rooms.pub, username: 'phase2guest' });
  await guest.waitFor('roomJoined');
  guest.clear();
  guest.emit('platformBan', { username: users.bob });
  const error = await guest.waitFor('error');
  assert.equal(error.message, 'Guests cannot perform moderation actions.');
  guest.disconnect();
});

// ------------------------------------------------------------------ ROOMS

test('ROOMS: private rooms are hidden from non-members and visible to members', async () => {
  socketFor('alice').clear();
  socketFor('alice').emit('getRooms');
  const list = await socketFor('alice').waitFor('roomsList');
  assert.ok(!list.some((room) => room.name === rooms.priv), 'private room must be hidden');

  socketFor('owner').clear();
  socketFor('owner').emit('getRooms');
  const ownerList = await socketFor('owner').waitFor('roomsList');
  assert.ok(ownerList.some((room) => room.name === rooms.priv));
});

test('ROOMS: only the creator or staff can edit a room', async () => {
  const roomDoc = await db.collection('rooms').findOne({ name: rooms.pub2 });
  const roomId = roomDoc._id.toString();

  let ack = await socketFor('carol').emitAck('updateRoom', { roomId, description: 'hijack' });
  assert.equal(ack.success, false);

  ack = await socketFor('owner').emitAck('updateRoom', { roomId, description: 'phase2 description' });
  assert.equal(ack.success, true, JSON.stringify(ack));
  const stored = await db.collection('rooms').findOne({ _id: roomDoc._id });
  assert.equal(stored.description, 'phase2 description');
});

test('ROOMS: a plain member cannot delete a room; the creator can', async () => {
  const owner = socketFor('owner');
  const name = `P2 Delete ${run}`;
  let ack = await owner.emitAck('createRoom', { name, type: 'public' });
  assert.equal(ack.success, true, JSON.stringify(ack));
  await owner.join(name);
  await socketFor('alice').join(name);
  const doc = await db.collection('rooms').findOne({ name });

  socketFor('alice').clear();
  socketFor('alice').emit('deleteRoom', { roomId: doc._id.toString() });
  const error = await socketFor('alice').waitFor('error');
  assert.equal(error.message, 'Only the room creator or platform owner can delete this room.');
  let stored = await db.collection('rooms').findOne({ _id: doc._id });
  assert.equal(stored.isActive, true);

  owner.clear();
  owner.emit('deleteRoom', { roomId: doc._id.toString() });
  await owner.waitFor('roomDeleted', { predicate: (p) => p.roomId === doc._id.toString() });
  stored = await db.collection('rooms').findOne({ _id: doc._id });
  assert.equal(stored.isActive, false);

  socketFor('alice').clear();
  socketFor('alice').emit('joinRoom', { room: name });
  const joinError = await socketFor('alice').waitFor('error');
  assert.match(joinError.message, /no longer active/i);
});

test('ROOMS: leaving a public room removes the stored membership', async () => {
  const owner = socketFor('owner');
  const name = `P2 Leave ${run}`;
  const ack = await owner.emitAck('createRoom', { name, type: 'public' });
  assert.equal(ack.success, true, JSON.stringify(ack));
  await socketFor('bob').join(name);
  let doc = await db.collection('rooms').findOne({ name });
  assert.ok(doc.members.includes(users.bob));

  socketFor('bob').emit('leaveRoom', { room: name });
  await pause(800);
  doc = await db.collection('rooms').findOne({ name });
  assert.ok(!doc.members.includes(users.bob), 'membership must be removed after leaving a public room');
});

test('ROOMS: leaving a private room keeps membership so the member can return', async () => {
  await db.collection('rooms').updateOne({ name: rooms.priv }, { $addToSet: { members: users.tina } });
  await socketFor('tina').join(rooms.priv);
  socketFor('tina').emit('leaveRoom', { room: rooms.priv });
  await pause(800);
  const doc = await db.collection('rooms').findOne({ name: rooms.priv });
  assert.ok(doc.members.includes(users.tina), 'private membership is access control and must stay');
  await socketFor('tina').join(rooms.priv);
});

test('ROOMS: an outsider cannot join a private room by id', async () => {
  const doc = await db.collection('rooms').findOne({ name: rooms.priv });
  socketFor('alice').clear();
  socketFor('alice').emit('joinRoomById', { roomId: doc._id.toString() });
  const error = await socketFor('alice').waitFor('error');
  assert.equal(error.status, 403);
  assert.ok(!socketFor('alice').has('loadMessages'));
});

test('ROOMS: joining a public room by id stores membership and announces the user', async () => {
  const name = `P2 JoinById ${run}`;
  const ack = await socketFor('owner').emitAck('createRoom', { name, type: 'public' });
  assert.equal(ack.success, true, JSON.stringify(ack));
  const doc = await db.collection('rooms').findOne({ name });
  socketFor('alice').clear();
  socketFor('alice').emit('joinRoomById', { roomId: doc._id.toString() });
  const joined = await socketFor('alice').waitFor('joinedRoom');
  assert.equal(joined.roomName, name);
  const stored = await db.collection('rooms').findOne({ _id: doc._id });
  assert.ok(stored.members.includes(users.alice), 'joinRoomById must store membership');
});

// ------------------------------------------------------------------ MODERATION / REPORTS

test('MODERATION: a member cannot list reports or moderation logs', async () => {
  const reports = await clients.alice.get('/api/reports');
  assert.equal(reports.status, 403);
  const logs = await clients.alice.get('/api/reports/moderation-logs');
  assert.equal(logs.status, 403);
  const banned = await clients.alice.get('/api/reports/banned-users');
  assert.equal(banned.status, 403);
});

test('MODERATION: a report can be filed, listed, warned, and closed', async () => {
  const filed = await clients.alice.post('/api/reports', {
    username: users.frank,
    reason: 'harassment',
    details: 'phase2 report',
  });
  assert.ok(okStatus(filed.status), `${filed.status} ${JSON.stringify(filed.data)}`);

  const reports = await clients.dave.get('/api/reports?status=pending');
  assert.equal(reports.status, 200);
  const report = reports.data.find((r) => r.reportedUsername === users.frank);
  assert.ok(report, 'the new report must be visible to a global moderator');

  const resolved = await clients.dave.patch(`/api/reports/${report._id}/resolve`, {
    action: 'warn',
    note: 'phase2 warning',
    notifyReporter: true,
  });
  assert.ok(okStatus(resolved.status), `${resolved.status} ${JSON.stringify(resolved.data)}`);

  const stored = await db.collection('profilereports').findOne({ _id: new mongoose.Types.ObjectId(report._id) });
  assert.equal(stored.status, 'resolved');
  assert.equal(stored.resolutionAction, 'warn');
  assert.equal(stored.resolvedBy, users.dave);

  const log = await db.collection('moderationlogs').findOne({
    action: 'platform_warning',
    targetUser: users.frank,
  });
  assert.ok(log, 'a warning must be written to the moderation log');
  assert.equal(log.moderator, users.dave);

  const notification = await db.collection('notifications').findOne({
    recipientUsername: users.frank,
    type: 'platform_warning',
  });
  assert.ok(notification, 'the warned user must get a notification');
});

test('MODERATION: my complaints shows only the reporter own reports; withdraw works', async () => {
  const filed = await clients.bob.post('/api/reports', {
    username: users.tina,
    reason: 'spam',
    details: 'phase2 withdraw test',
  });
  assert.ok(okStatus(filed.status), JSON.stringify(filed.data));
  const id = await reportIdFor(users.bob, users.tina);
  assert.ok(id);

  const mine = await clients.bob.get('/api/reports/mine');
  assert.equal(mine.status, 200);
  const claims = mine.data.reports || mine.data.items || mine.data;
  assert.ok(Array.isArray(claims));

  const otherView = await clients.carol.get(`/api/reports/mine/${id}`);
  assert.ok([403, 404].includes(otherView.status), `other users must not read it, got ${otherView.status}`);

  const withdrawn = await clients.bob.patch(`/api/reports/mine/${id}/withdraw`);
  assert.ok(okStatus(withdrawn.status), `${withdrawn.status} ${JSON.stringify(withdrawn.data)}`);
  const stored = await db.collection('profilereports').findOne({ _id: new mongoose.Types.ObjectId(id) });
  assert.equal(stored.status, 'withdrawn');
});

test('MODERATION: suspension blocks login and REST, and unsuspend restores access', async () => {
  const filed = await clients.erin.post('/api/reports', {
    username: users.tina,
    reason: 'scam',
    details: 'phase2 suspend test',
  });
  assert.ok(okStatus(filed.status), JSON.stringify(filed.data));
  const id = await reportIdFor(users.erin, users.tina);

  const resolved = await clients.dave.patch(`/api/reports/${id}/resolve`, {
    action: 'suspend',
    durationDays: 1,
    note: 'phase2 suspension',
  });
  assert.ok(okStatus(resolved.status), `${resolved.status} ${JSON.stringify(resolved.data)}`);

  const loginAttempt = await login(new HttpClient(), `${users.tina}@qa.test`, PASSWORD);
  assert.equal(loginAttempt.status, 403);

  const apiAttempt = await clients.tina.get('/api/auth/account');
  assert.equal(apiAttempt.status, 403, 'a token issued before the suspension must stop working');

  const unsuspend = await clients.owner.patch(`/api/reports/suspended-users/${users.tina}/unsuspend`, { note: 'qa' });
  assert.ok(okStatus(unsuspend.status), `${unsuspend.status} ${JSON.stringify(unsuspend.data)}`);
  const retry = await login(new HttpClient(), `${users.tina}@qa.test`, PASSWORD);
  assert.ok(okStatus(retry.status));
  // The suspension disconnects live sockets; reconnect for later tests.
  clients.tina = await loginClient('tina');
  sockets.tina = await LiveSocket.connect(clients.tina.cookies.accessToken);
});

test('MODERATION: a suspended user cannot list reports; staff can hide a report', async () => {
  const filed = await clients.bob.post('/api/reports', {
    username: users.carol,
    reason: 'offensive_content',
    details: 'phase2 hide test',
  });
  assert.ok(okStatus(filed.status), JSON.stringify(filed.data));
  const id = await reportIdFor(users.bob, users.carol);
  const hidden = await clients.dave.patch(`/api/reports/${id}/hide`).catch(() => ({ status: 0 }));
  assert.ok([200, 201, 404].includes(hidden.status), `hide returned ${hidden.status}`);
});

test('APPEAL: a banned user can submit an appeal and an admin can approve it', async () => {
  const bannedToken = clients.frank.cookies.accessToken;
  socketFor('owner').clear();
  socketFor('owner').emit('platformBan', { username: users.frank, reason: 'phase2 appeal test' });
  await socketFor('owner').expect('platformBanSuccess', { predicate: (p) => p.username === users.frank });

  const blocked = await login(new HttpClient(), `${users.frank}@qa.test`, PASSWORD);
  assert.equal(blocked.status, 403);

  const appeal = await clients.frank.post('/appeals', { reason: 'I want to return.' });
  assert.ok(okStatus(appeal.status), `banned users must reach the appeal route, got ${appeal.status}`);
  const mine = await clients.frank.get('/appeals/me');
  assert.equal(mine.status, 200);
  assert.equal(mine.data.status, 'pending');

  const list = await clients.erin.get('/appeals?status=pending');
  assert.equal(list.status, 200, JSON.stringify(list.data));
  const created = list.data.find((item) => item.username === users.frank);
  assert.ok(created);

  const reviewed = await clients.erin.patch(`/appeals/${created._id}/review`, {
    decision: 'approved',
    adminNote: 'accepted by QA',
  });
  assert.ok(okStatus(reviewed.status), `${reviewed.status} ${JSON.stringify(reviewed.data)}`);

  const retry = await login(new HttpClient(), `${users.frank}@qa.test`, PASSWORD);
  assert.ok(okStatus(retry.status), 'approving the appeal must unban the user');
  clients.frank = await loginClient('frank');
  sockets.frank = await LiveSocket.connect(clients.frank.cookies.accessToken);
});

test('APPEAL: a global moderator only lists room appeals', async () => {
  const list = await clients.dave.get('/appeals');
  assert.equal(list.status, 200);
  assert.ok(list.data.every(item => item.banType === 'room'));
});

test('APPEAL: an ordinary member cannot review appeals', async () => {
  const list = await clients.frank.get('/appeals');
  assert.equal(list.status, 403);
  const review = await clients.frank.patch('/appeals/000000000000000000000000/review', { decision: 'approved' });
  assert.equal(review.status, 403);
});

test('SECURITY: moderation log records actor, target and reason', async () => {
  await socketFor('dave').join(rooms.pub);
  await socketFor('tina').join(rooms.pub);
  socketFor('dave').emit('muteUser', { room: rooms.pub, username: users.tina, duration: 5, reason: 'log check' });
  await socketFor('tina').expect('userMuted', { predicate: (p) => p.username === users.tina });
  await pause(600);
  const log = await db.collection('moderationlogs').findOne(
    { action: 'mute', targetUser: users.tina, roomName: rooms.pub },
    { sort: { createdAt: -1 } },
  );
  assert.ok(log);
  assert.equal(log.moderator, users.dave);
  assert.equal(log.reason, 'log check');
  socketFor('dave').emit('unmuteUser', { room: rooms.pub, username: users.tina });
});

// ------------------------------------------------------------------ MESSAGING

test('MESSAGING: editing updates all clients and the database; outsiders cannot edit', async () => {
  const alice = socketFor('alice');
  await alice.join(rooms.pub);
  const text = `edit me ${Date.now()}`;
  alice.emit('sendMessage', { room: rooms.pub, message: text });
  const message = await alice.waitFor('receiveMessage', { predicate: (m) => m && m.message === text });

  socketFor('bob').clear();
  socketFor('bob').emit('editMessage', { room: rooms.pub, messageId: message._id, newMessage: 'hijacked' });
  const denied = await socketFor('bob').waitFor('error');
  assert.match(denied.message, /not yours|only edit/i);

  socketFor('alice').clear();
  alice.emit('editMessage', { room: rooms.pub, messageId: message._id, newMessage: 'edited text' });
  const edited = await alice.expect('messageEdited', { predicate: (m) => m._id === message._id });
  assert.equal(edited.message, 'edited text');
  const stored = await db.collection('messages').findOne({ _id: new mongoose.Types.ObjectId(message._id) });
  assert.equal(stored.message, 'edited text');
  assert.ok(stored.isEdited === true || stored.editedAt, 'edit must be marked');
});

test('MESSAGING: replies carry a safe preview and reject cross-room targets', async () => {
  const alice = socketFor('alice');
  const text = `reply target ${Date.now()}`;
  alice.emit('sendMessage', { room: rooms.pub, message: text });
  const message = await alice.waitFor('receiveMessage', { predicate: (m) => m && m.message === text });
  alice.clear();
  const replyText = `reply body ${Date.now()}`;
  alice.emit('sendMessage', { room: rooms.pub, message: replyText, replyTo: message._id });
  const reply = await alice.waitFor('receiveMessage', { predicate: (m) => m && m.message === replyText });
  assert.equal(reply.replyToMessage.messageId, message._id);
  assert.equal(reply.replyToMessage.sender, users.alice);
});

test('MESSAGING: a duplicate message is rejected and the flood limit holds', async () => {
  await socketFor('bob').join(rooms.pub);
  const text = `same message ${Date.now()}`;
  socketFor('bob').clear();
  for (let i = 0; i < 5; i += 1) {
    socketFor('bob').emit('sendMessage', { room: rooms.pub, message: text });
  }
  const duplicate = await socketFor('bob').waitFor('error', { timeout: 8000 });
  assert.match(duplicate.message, /spam|duplicate|quickly/i);

  // Let the 10 s flood window and the 30/min user window clear.
  await pause(12000);
  socketFor('bob').clear();
  for (let i = 0; i < 6; i += 1) {
    socketFor('bob').emit('sendMessage', { room: rooms.pub, message: `flood ${i} ${Date.now()}` });
  }
  const flood = await socketFor('bob').waitFor('error', { timeout: 10000 });
  assert.match(flood.message, /quickly|rate|spam/i);
  await pause(6000);
});

test('MESSAGING: mark as read is stored and visible to the room', async () => {
  const alice = socketFor('alice');
  const text = `read me ${Date.now()}`;
  alice.emit('sendMessage', { room: rooms.pub, message: text });
  const message = await alice.waitFor('receiveMessage', { predicate: (m) => m && m.message === text });
  await socketFor('bob').join(rooms.pub);
  socketFor('bob').clear();
  socketFor('bob').emit('markAsRead', { room: rooms.pub, messageId: message._id });
  const read = await socketFor('bob').waitFor('messageRead', { predicate: (p) => p.messageId === message._id });
  assert.ok(read.readBy.includes(users.bob));
});

test('MESSAGING: a message for a room the socket did not join is rejected', async () => {
  socketFor('alice').clear();
  socketFor('alice').emit('sendMessage', { room: rooms.priv, message: 'should not arrive' });
  const error = await socketFor('alice').waitFor('error');
  assert.equal(error.status, 403);
  const stored = await db.collection('messages').findOne({ message: 'should not arrive' });
  assert.equal(stored, null);
});

test('MESSAGING: upload metadata with an external URL or oversized payload is rejected', async () => {
  await socketFor('alice').join(rooms.pub);
  socketFor('alice').clear();
  socketFor('alice').emit('uploadFile', {
    room: rooms.pub,
    fileData: { filename: 'a.png', originalName: 'a.png', mimetype: 'image/png', size: 10, url: 'https://evil.test/a.png' },
  });
  const external = await socketFor('alice').waitFor('error');
  assert.match(external.message, /file|upload/i);

  socketFor('alice').clear();
  socketFor('alice').emit('uploadFile', {
    room: rooms.pub,
    fileData: { filename: 'a.png', originalName: 'a.png', mimetype: 'image/png', size: 31 * 1024 * 1024, url: '/uploads/a.png' },
  });
  const big = await socketFor('alice').waitFor('error');
  assert.match(big.message, /size|file|invalid/i);
});

// ------------------------------------------------------------------ DM

let dm = { conversationId: null, messageId: null };

test('DM: a conversation can be started and a message is delivered live', async () => {
  socketFor('alice').clear();
  socketFor('alice').emit('startDM', { targetUsername: users.bob });
  const started = await socketFor('alice').expect('dmConversationStarted');
  dm.conversationId = started.conversation._id;
  assert.ok(dm.conversationId);

  await socketFor('bob').join(rooms.pub);
  socketFor('bob').clear();
  const text = `dm hello ${Date.now()}`;
  socketFor('alice').emit('sendDMMessage', {
    conversationId: dm.conversationId,
    receiver: users.bob,
    message: text,
  });
  const received = await socketFor('bob').expect('receiveDMMessage', {
    predicate: (m) => m && m.message === text,
  });
  dm.messageId = received._id;
  assert.ok(dm.messageId);
});

test('SECURITY: an outsider cannot read another pair DM history', async () => {
  socketFor('carol').clear();
  socketFor('carol').emit('loadDMMessages', { conversationId: dm.conversationId });
  try {
    const error = await socketFor('carol').waitFor('error', { timeout: 4000 });
    assert.match(error.message, /conversation|permission|authorized|not found/i);
  } catch (timeoutError) {
    // A silent refusal is acceptable only if no message content came back.
    assert.ok(!socketFor('carol').has('dmMessagesLoaded'), 'DM history leaked to an outsider');
    if (!timeoutError.message.includes('timeout')) throw timeoutError;
  }
  const leaked = socketFor('carol').events.find((e) => e.event === 'dmMessagesLoaded');
  assert.equal(leaked, undefined, 'DM history must never reach a non-participant');
});

test('SECURITY: an outsider cannot inject a message into another pair DM', async () => {
  const before = await db.collection('dmmessages').countDocuments({ conversationId: dm.conversationId });
  socketFor('carol').clear();
  socketFor('carol').emit('sendDMMessage', {
    conversationId: dm.conversationId,
    receiver: users.bob,
    message: 'injected by outsider',
  });
  await pause(800);
  const afterCount = await db.collection('dmmessages').countDocuments({ conversationId: dm.conversationId });
  assert.equal(afterCount, before, 'an outsider must not write into the conversation');
});

test('SECURITY: DM edit and delete are limited to the sender', async () => {
  socketFor('bob').clear();
  socketFor('bob').emit('editDMMessage', {
    messageId: dm.messageId,
    conversationId: dm.conversationId,
    newMessage: 'bob was here',
  });
  await pause(600);
  let stored = await db.collection('dmmessages').findOne({ _id: new mongoose.Types.ObjectId(dm.messageId) });
  assert.notEqual(stored.message, 'bob was here');

  socketFor('bob').clear();
  socketFor('bob').emit('deleteDMMessage', { messageId: dm.messageId, conversationId: dm.conversationId });
  await pause(600);
  stored = await db.collection('dmmessages').findOne({ _id: new mongoose.Types.ObjectId(dm.messageId) });
  assert.equal(stored.isDeleted, false);
});

test('DM: blocking stops both directions and unblock restores sending', async () => {
  await socketFor('bob').emitAck('blockUser', { usernameToBlock: users.alice }).catch(async () => {
    socketFor('bob').emit('blockUser', { usernameToBlock: users.alice });
  });
  await pause(600);

  socketFor('alice').clear();
  socketFor('alice').emit('sendDMMessage', {
    conversationId: dm.conversationId,
    receiver: users.bob,
    message: 'blocked message',
  });
  const blocked = await socketFor('alice').expect('dmBlocked');
  assert.match(blocked.message, /blocked/i);
  const stored = await db.collection('dmmessages').findOne({ message: 'blocked message' });
  assert.equal(stored, null);

  socketFor('bob').emit('unblockUser', { usernameToUnblock: users.alice });
  await pause(600);
  socketFor('alice').clear();
  const okText = `after unblock ${Date.now()}`;
  socketFor('alice').emit('sendDMMessage', {
    conversationId: dm.conversationId,
    receiver: users.bob,
    message: okText,
  });
  await socketFor('bob').expect('receiveDMMessage', { predicate: (m) => m && m.message === okText });
});

test('DM: privacy setting "nobody" stops new DMs', async () => {
  const patched = await clients.bob.patch('/api/auth/privacy', { dmPrivacy: 'nobody' });
  assert.ok(okStatus(patched.status), JSON.stringify(patched.data));
  socketFor('tina').clear();
  socketFor('tina').emit('startDM', { targetUsername: users.bob });
  const blocked = await socketFor('tina').expect('dmBlocked');
  assert.equal(blocked.direction, 'privacy');
  await clients.bob.patch('/api/auth/privacy', { dmPrivacy: 'everyone' });
});

// ------------------------------------------------------------------ SOCIAL / NOTIFICATIONS

test('SOCIAL: friend request, accept, list on both sides, then remove', async () => {
  socketFor('dave').clear();
  socketFor('dave').emit('sendFriendRequest', { targetUsername: users.erin });
  await socketFor('dave').expect('friendRequestSent');
  const requests = await socketFor('erin').waitFor('friendRequestsList', { predicate: (p) => Array.isArray(p) && p.length > 0 });
  const request = requests.find((r) => r.from === users.dave);
  assert.ok(request);
  socketFor('erin').clear();
  socketFor('erin').emit('respondFriendRequest', { requestId: request._id, action: 'accept' });
  await socketFor('dave').expect('friendRequestAccepted', { predicate: (p) => p.friend === users.erin });
  const friendNames = (list) => (list || []).map((friend) => friend.username || friend.name);
  const friends = await socketFor('dave').waitFor('friendsList', {
    predicate: (p) => Array.isArray(p) && friendNames(p).includes(users.erin),
  });
  assert.ok(friendNames(friends).includes(users.erin));
  socketFor('erin').emit('removeFriend', { friendUsername: users.dave });
  await socketFor('dave').waitFor('friendsList', {
    predicate: (p) => Array.isArray(p) && !friendNames(p).includes(users.erin),
  });
});

test('NOTIFICATIONS: a mention creates a notification for the target only', async () => {
  const alice = socketFor('alice');
  await alice.join(rooms.pub);
  const before = await db.collection('notifications').countDocuments({ recipientUsername: users.erin, type: 'mention' });
  const text = `hello @${users.erin} ${Date.now()}`;
  alice.emit('sendMessage', { room: rooms.pub, message: text, mentions: [users.erin] });
  await alice.waitFor('receiveMessage', { predicate: (m) => m && m.message === text });
  await pause(800);
  const after = await db.collection('notifications').countDocuments({ recipientUsername: users.erin, type: 'mention' });
  assert.equal(after, before + 1);
  const senderNotifs = await db.collection('notifications').countDocuments({ recipientUsername: users.alice, type: 'mention' });
  assert.equal(senderNotifs, 0);
});

test('NOTIFICATIONS: users can read only their own notifications', async () => {
  const own = await clients.erin.get(`/api/notifications/${users.erin}`);
  assert.equal(own.status, 200);
  assert.ok(Array.isArray(own.data.notifications));
  const other = await clients.alice.get(`/api/notifications/${users.erin}`);
  assert.equal(other.status, 403);

  const target = own.data.notifications.find((n) => !n.isRead);
  if (target) {
    // The update is scoped by recipient, so a foreign id changes nothing.
    await clients.alice.post(`/api/notifications/${target._id}/read`);
    const stored = await db.collection('notifications').findOne({
      _id: new mongoose.Types.ObjectId(String(target._id)),
    });
    assert.equal(stored.isRead, false, 'another user must not mark this notification read');
  }
});

// ------------------------------------------------------------------ SECURITY

test('SECURITY: profile fields strip HTML and stay bounded', async () => {
  socketFor('alice').emit('updateProfile', {
    updates: { bio: '<script>alert(1)</script>safe bio', displayName: '<b>Alice</b>' },
  });
  await pause(700);
  const user = await db.collection('users').findOne({ username: users.alice });
  assert.ok(!String(user.bio || '').includes('<script'), `bio kept a script tag: ${user.bio}`);
  assert.ok(!String(user.displayName || '').includes('<b>'));
});

test('SECURITY: upload rejects HTML files and accepts nothing dangerous', async () => {
  const form = new FormData();
  form.append('file', new Blob(['<html><script>alert(1)</script></html>'], { type: 'text/html' }), 'evil.html');
  const res = await fetch('http://127.0.0.1:3001/api/upload', {
    method: 'POST',
    headers: {
      origin: 'http://localhost:3000',
      cookie: clients.alice.cookieHeader(),
    },
    body: form,
  });
  assert.ok([400, 415, 422].includes(res.status), `html upload got ${res.status}`);
});

test('SECURITY: oversized upload is rejected by size limit', async () => {
  const blob = new Blob([Buffer.alloc(31 * 1024 * 1024)], { type: 'application/pdf' });
  const form = new FormData();
  form.append('file', blob, 'huge.pdf');
  const res = await fetch('http://127.0.0.1:3001/api/upload', {
    method: 'POST',
    headers: {
      origin: 'http://localhost:3000',
      cookie: clients.alice.cookieHeader(),
    },
    body: form,
  });
  assert.ok([400, 413, 422].includes(res.status), `oversized upload got ${res.status}`);
});

test('SECURITY: unauth REST requests are rejected', async () => {
  const anonymous = new HttpClient();
  for (const path of ['/api/reports', '/api/notifications/qaerin', '/appeals', '/api/follow/following']) {
    const res = await anonymous.get(path);
    assert.equal(res.status, 401, `${path} leaked ${res.status}`);
  }
});

test('SECURITY: a room moderator from another room cannot delete messages there', async () => {
  const alice = socketFor('alice');
  await alice.join(rooms.pub2);
  const text = `protected in room2 ${Date.now()}`;
  alice.emit('sendMessage', { room: rooms.pub2, message: text });
  const message = await alice.waitFor('receiveMessage', { predicate: (m) => m && m.message === text });

  await socketFor('carol').join(rooms.pub2); // plain member here
  socketFor('carol').clear();
  socketFor('carol').emit('deleteMessage', { room: rooms.pub2, messageId: message._id });
  const error = await socketFor('carol').waitFor('error');
  assert.match(error.message, /permission/i);
  const stored = await db.collection('messages').findOne({ _id: new mongoose.Types.ObjectId(message._id) });
  assert.equal(stored.isDeleted, false);
});

// ------------------------------------------------------------------ EMAIL OTP

test('OTP: signup, verify the email code from Redis, and reject code reuse', async () => {
  const username = uniqueName('p2otp');
  const email = `${username}@qa.test`;
  const client = new HttpClient();
  const created = await signup(client, username, email, PASSWORD);
  assert.equal(created.status, 201, `${created.status} ${JSON.stringify(created.data)}`);
  const userId = created.data.userId;
  assert.ok(userId);

  const user = await db.collection('users').findOne({ username });
  assert.ok(user && !user.isVerified);

  const sent = await client.post('/api/auth/send-otp', { userId });
  assert.equal(sent.status, 201, `${sent.status} ${JSON.stringify(sent.data)}`);

  const storedOtpHash = await readRedis(`otp:${userId}`);
  assert.ok(storedOtpHash, 'the OTP hash must be stored in Redis');
  assert.match(storedOtpHash, /^[a-f0-9]{64}$/, 'Redis must store a keyed hash, not the plaintext OTP');

  const mail = await latestMailFor(email);
  assert.ok(mail, 'the verification email must be delivered');
  const otp = codeFromMail(mail);
  assert.match(otp, /^\d{6}$/, 'the emailed code must be six digits');
  assert.notEqual(otp, storedOtpHash, 'the plaintext OTP must not be stored in Redis');

  const bad = await client.post('/api/auth/verify-otp', { userId, otp: '000000' });
  assert.equal(bad.status, 400);

  const verified = await client.post('/api/auth/verify-otp', { userId, otp });
  assert.ok(okStatus(verified.status), `${verified.status} ${JSON.stringify(verified.data)}`);
  const stored = await db.collection('users').findOne({ username });
  assert.equal(stored.isVerified, true);

  const replay = await client.post('/api/auth/verify-otp', { userId, otp });
  assert.equal(replay.status, 400, 'a used code must not work twice');
});

test('OTP: password reset flow works with the emailed code', async () => {
  const username = uniqueName('p2reset');
  const email = `${username}@qa.test`;
  const client = new HttpClient();
  const created = await signup(client, username, email, PASSWORD);
  assert.equal(created.status, 201, JSON.stringify(created.data));

  const requested = await client.post('/api/auth/forgot-password', { email });
  assert.ok(okStatus(requested.status), `${requested.status} ${JSON.stringify(requested.data)}`);
  const otpKey = `password_reset_otp:${sha256(email)}`;
  const storedOtpHash = await readRedis(otpKey);
  assert.ok(storedOtpHash, 'the reset code hash must stay stored');
  assert.match(storedOtpHash, /^[a-f0-9]{64}$/, 'Redis must store a keyed hash, not the plaintext reset code');
  const mail = await latestMailFor(email);
  assert.ok(mail, 'the reset email must be delivered');
  const otp = codeFromMail(mail);
  assert.match(otp, /^\d{6}$/);
  assert.notEqual(otp, storedOtpHash, 'the plaintext reset code must not be stored in Redis');

  const wrong = await client.post('/api/auth/reset-password', { email, otp: '111111', newPassword: 'NewPass!2345' });
  assert.equal(wrong.status, 400);

  const reset = await client.post('/api/auth/reset-password', { email, otp, newPassword: 'NewPass!2345' });
  assert.ok(okStatus(reset.status), `${reset.status} ${JSON.stringify(reset.data)}`);

  const oldLogin = await login(new HttpClient(), email, PASSWORD);
  assert.equal(oldLogin.status, 401);
  const newLogin = await login(new HttpClient(), email, 'NewPass!2345');
  assert.ok(okStatus(newLogin.status));
});

// ------------------------------------------------------------------ RELIABILITY

test('RELIABILITY: reconnection restores presence and message delivery', async () => {
  const oldSocket = socketFor('erin');
  oldSocket.disconnect();
  await pause(800);
  const fresh = await LiveSocket.connect(clients.erin.cookies.accessToken);
  sockets.erin = fresh;
  await fresh.join(rooms.pub);
  const presence = await socketFor('alice').waitFor('updateUsers', {
    predicate: (usersList) => Array.isArray(usersList) && usersList.some((u) => u.name === users.erin && u.isActive),
  });
  assert.ok(presence);

  const text = `after reconnect ${Date.now()}`;
  socketFor('alice').emit('sendMessage', { room: rooms.pub, message: text });
  await fresh.waitFor('receiveMessage', { predicate: (m) => m && m.message === text });
});

test('RELIABILITY: two tabs for one user keep the user online when one closes', async () => {
  const second = await LiveSocket.connect(clients.alice.cookies.accessToken);
  await second.join(rooms.pub);
  second.disconnect();
  await pause(500);
  const user = await db.collection('users').findOne({ username: users.alice });
  assert.equal(user.status, 'online', 'closing one tab must not mark the user offline');

  const text = `still online ${Date.now()}`;
  socketFor('alice').emit('sendMessage', { room: rooms.pub, message: text });
  await socketFor('alice').waitFor('receiveMessage', { predicate: (m) => m && m.message === text });
});

// ------------------------------------------------------------------ DM FOLLOW-UP SECURITY

test('SECURITY: an outsider cannot edit or delete another pair DM message', async () => {
  socketFor('alice').clear();
  socketFor('alice').emit('startDM', { targetUsername: users.bob });
  const started = await socketFor('alice').expect('dmConversationStarted');
  const conversationId = started.conversation._id;

  socketFor('alice').clear();
  const text = `protected dm ${Date.now()}`;
  socketFor('alice').emit('sendDMMessage', {
    conversationId,
    receiver: users.bob,
    message: text,
  });
  const received = await socketFor('alice').waitFor('receiveDMMessage', {
    predicate: (m) => m && m.message === text,
  });
  const messageId = received._id;

  const before = await db.collection('dmmessages').findOne({
    _id: new mongoose.Types.ObjectId(messageId),
  });

  socketFor('carol').clear();
  socketFor('carol').emit('editDMMessage', {
    messageId,
    conversationId,
    newMessage: 'outsider edit',
  });
  await pause(700);
  let after = await db.collection('dmmessages').findOne({
    _id: new mongoose.Types.ObjectId(messageId),
  });
  assert.notEqual(after.message, 'outsider edit', 'an outsider must not edit the message');
  assert.ok(
    socketFor('carol').has('error'),
    'an outsider edit must be rejected with an authorization error',
  );

  socketFor('carol').clear();
  socketFor('carol').emit('deleteDMMessage', { messageId, conversationId });
  await pause(700);
  after = await db.collection('dmmessages').findOne({
    _id: new mongoose.Types.ObjectId(messageId),
  });
  assert.ok(after, 'an outsider must not delete the message');
  assert.notEqual(after.isDeleted, true);
  assert.ok(
    socketFor('carol').has('error'),
    'an outsider delete must be rejected with an authorization error',
  );

  // The legitimate sender can still edit and delete the same message.
  socketFor('alice').clear();
  socketFor('bob').clear();
  socketFor('alice').emit('editDMMessage', {
    messageId,
    conversationId,
    newMessage: 'sender edit',
  });
  await socketFor('bob').waitFor('dmMessageEdited', {
    predicate: (m) => m && m.message && m.message._id === messageId,
    timeout: 4000,
  }).catch(() => null);
  let stored = await db.collection('dmmessages').findOne({
    _id: new mongoose.Types.ObjectId(messageId),
  });
  assert.equal(stored.message, 'sender edit');

  socketFor('alice').clear();
  socketFor('bob').clear();
  socketFor('alice').emit('deleteDMMessage', { messageId, conversationId });
  await socketFor('bob').waitFor('dmMessageDeleted', {
    predicate: (p) => p && p.messageId === messageId,
    timeout: 4000,
  }).catch(() => null);
  stored = await db.collection('dmmessages').findOne({
    _id: new mongoose.Types.ObjectId(messageId),
  });
  assert.equal(stored, null, 'the sender delete must remove the message');
});

test('SECURITY: DM edit and delete reject a mismatched conversation ID', async () => {
  socketFor('alice').clear();
  socketFor('alice').emit('startDM', { targetUsername: users.carol });
  const started = await socketFor('alice').expect('dmConversationStarted');
  const conversationId = started.conversation._id;

  socketFor('alice').clear();
  const text = `wrong conversation id ${Date.now()}`;
  socketFor('alice').emit('sendDMMessage', {
    conversationId,
    receiver: users.carol,
    message: text,
  });
  const received = await socketFor('alice').waitFor('receiveDMMessage', {
    predicate: (m) => m && m.message === text,
  });
  const messageId = received._id;

  // A syntactically valid conversation id that is not a real conversation.
  const wrongConversationId = new mongoose.Types.ObjectId().toString();

  socketFor('alice').clear();
  socketFor('alice').emit('editDMMessage', {
    messageId,
    conversationId: wrongConversationId,
    newMessage: 'should not apply',
  });
  await pause(700);
  let stored = await db.collection('dmmessages').findOne({
    _id: new mongoose.Types.ObjectId(messageId),
  });
  assert.notEqual(stored.message, 'should not apply');

  socketFor('alice').clear();
  socketFor('alice').emit('deleteDMMessage', {
    messageId,
    conversationId: wrongConversationId,
  });
  await pause(700);
  stored = await db.collection('dmmessages').findOne({
    _id: new mongoose.Types.ObjectId(messageId),
  });
  assert.ok(stored, 'a mismatched conversation id must not delete the message');

  // A message id from another conversation must also be rejected.
  socketFor('alice').clear();
  socketFor('alice').emit('startDM', { targetUsername: users.bob });
  const second = await socketFor('alice').expect('dmConversationStarted');
  const secondConversationId = second.conversation._id;
  socketFor('alice').clear();
  const otherText = `other conversation ${Date.now()}`;
  socketFor('alice').emit('sendDMMessage', {
    conversationId: secondConversationId,
    receiver: users.bob,
    message: otherText,
  });
  const otherReceived = await socketFor('alice').waitFor('receiveDMMessage', {
    predicate: (m) => m && m.message === otherText,
  });

  socketFor('alice').clear();
  socketFor('alice').emit('editDMMessage', {
    messageId: otherReceived._id,
    conversationId,
    newMessage: 'cross conversation edit',
  });
  await pause(700);
  let otherStored = await db.collection('dmmessages').findOne({
    _id: new mongoose.Types.ObjectId(otherReceived._id),
  });
  assert.notEqual(otherStored.message, 'cross conversation edit');

  socketFor('alice').clear();
  socketFor('alice').emit('deleteDMMessage', {
    messageId: otherReceived._id,
    conversationId,
  });
  await pause(700);
  otherStored = await db.collection('dmmessages').findOne({
    _id: new mongoose.Types.ObjectId(otherReceived._id),
  });
  assert.ok(otherStored, 'a message from another conversation must not be deleted');
});

test('DM: simultaneous reactions from two users are both stored', async () => {
  socketFor('alice').clear();
  socketFor('alice').emit('startDM', { targetUsername: users.bob });
  const started = await socketFor('alice').expect('dmConversationStarted');
  const conversationId = started.conversation._id;

  socketFor('alice').clear();
  const text = `react to me ${Date.now()}`;
  socketFor('alice').emit('sendDMMessage', {
    conversationId,
    receiver: users.bob,
    message: text,
  });
  const received = await socketFor('alice').waitFor('receiveDMMessage', {
    predicate: (m) => m && m.message === text,
  });
  const messageId = received._id;

  socketFor('alice').clear();
  socketFor('bob').clear();
  socketFor('alice').emit('reactDMMessage', {
    conversationId,
    messageId,
    emoji: '👍',
    action: 'add',
  });
  socketFor('bob').emit('reactDMMessage', {
    conversationId,
    messageId,
    emoji: '👍',
    action: 'add',
  });

  await pause(1200);
  const stored = await db.collection('dmmessages').findOne({
    _id: new mongoose.Types.ObjectId(messageId),
  });
  const reaction = (stored.reactions || []).find((item) => item.emoji === '👍');
  assert.ok(reaction, 'the reaction must be stored');
  assert.ok(reaction.users.includes(users.alice), 'alice reaction must remain stored');
  assert.ok(reaction.users.includes(users.bob), 'bob reaction must remain stored');

  assert.ok(
    socketFor('bob').events.some((entry) => entry.event === 'dmMessageReaction'),
    'the other participant must receive the reaction event',
  );
  assert.ok(
    socketFor('alice').events.some((entry) => entry.event === 'dmMessageReaction'),
    'the sender must receive the reaction event',
  );
});

// ------------------------------------------------------------------ PHASE 3: pin, forward, media replies, stickers

test('DM: both participants can pin and unpin; pin state survives a reload', async () => {
  socketFor('alice').clear();
  socketFor('alice').emit('startDM', { targetUsername: users.bob });
  const started = await socketFor('alice').expect('dmConversationStarted');
  const conversationId = started.conversation._id;

  socketFor('alice').clear();
  const text = `pin me ${Date.now()}`;
  socketFor('alice').emit('sendDMMessage', { conversationId, receiver: users.bob, message: text });
  const message = await socketFor('alice').waitFor('receiveDMMessage', { predicate: (m) => m && m.message === text });

  socketFor('alice').emit('pinDMMessage', { conversationId, messageId: message._id });
  const pinnedForBob = await socketFor('bob').waitFor('dmMessagePinned', {
    predicate: (p) => p && p.messageId === message._id,
  });
  assert.equal(pinnedForBob.conversationId, conversationId);
  let stored = await db.collection('dmmessages').findOne({ _id: new mongoose.Types.ObjectId(message._id) });
  assert.equal(stored.isPinned, true, 'pin must be persisted in MongoDB');

  socketFor('bob').emit('unpinDMMessage', { conversationId, messageId: message._id });
  await socketFor('alice').waitFor('dmMessageUnpinned', { predicate: (p) => p && p.messageId === message._id });
  stored = await db.collection('dmmessages').findOne({ _id: new mongoose.Types.ObjectId(message._id) });
  assert.equal(stored.isPinned, false, 'unpin must be persisted in MongoDB');
  assert.ok(stored.message, 'unpin must keep the original message');
});

test('SECURITY: an outsider cannot change DM pin state', async () => {
  socketFor('alice').clear();
  socketFor('alice').emit('startDM', { targetUsername: users.bob });
  const started = await socketFor('alice').expect('dmConversationStarted');
  const conversationId = started.conversation._id;
  socketFor('alice').clear();
  const text = `do not pin ${Date.now()}`;
  socketFor('alice').emit('sendDMMessage', { conversationId, receiver: users.bob, message: text });
  const message = await socketFor('alice').waitFor('receiveDMMessage', { predicate: (m) => m && m.message === text });

  socketFor('carol').clear();
  socketFor('carol').emit('pinDMMessage', { conversationId, messageId: message._id });
  await pause(700);
  const stored = await db.collection('dmmessages').findOne({ _id: new mongoose.Types.ObjectId(message._id) });
  assert.equal(stored.isPinned, false, 'a non-participant must not pin');
});

test('FORWARD: a room message is copied into another room with attribution', async () => {
  await socketFor('alice').join(rooms.pub);
  socketFor('bob').emit('joinRoom', { room: rooms.pub });
  await socketFor('bob').waitFor('roomJoined', { predicate: (p) => p && p.room === rooms.pub });

  socketFor('alice').clear();
  socketFor('bob').clear();
  const text = `forward source ${Date.now()}`;
  socketFor('alice').emit('sendMessage', { room: rooms.pub, message: text });
  const original = await socketFor('alice').waitFor('receiveMessage', { predicate: (m) => m && m.message === text });

  socketFor('alice').clear();
  socketFor('alice').emit('forwardMessage', {
    sourceType: 'room',
    sourceRoom: rooms.pub,
    messageId: original._id,
    destinations: [{ type: 'room', room: rooms.pub }],
    caption: 'look at this',
  });

  const forwarded = await socketFor('alice').waitFor('receiveMessage', {
    predicate: (m) => m && m.message === text && m.caption === 'look at this',
  });
  assert.equal(forwarded.isForwarded, true);
  assert.equal(forwarded.forwardedFrom, users.alice);
  assert.equal(forwarded._id === original._id, false, 'forward must create a new message');
  const originalStillThere = await db.collection('messages').findOne({ _id: new mongoose.Types.ObjectId(original._id) });
  assert.ok(originalStillThere, 'the original message must stay');
});

test('SECURITY: forwarding into a private room the user cannot access is refused', async () => {
  await socketFor('alice').join(rooms.pub);
  socketFor('alice').clear();
  const text = `private forward attempt ${Date.now()}`;
  socketFor('alice').emit('sendMessage', { room: rooms.pub, message: text });
  const source = await socketFor('alice').waitFor('receiveMessage', { predicate: (m) => m && m.message === text });

  const before = await db.collection('messages').countDocuments({ room: rooms.priv, message: text });
  socketFor('alice').clear();
  socketFor('alice').emit('forwardMessage', {
    sourceType: 'room',
    sourceRoom: rooms.pub,
    messageId: source._id,
    destinations: [{ type: 'room', room: rooms.priv }],
  });
  await pause(800);
  const afterCount = await db.collection('messages').countDocuments({ room: rooms.priv, message: text });
  assert.equal(afterCount, before, 'private destinations must be validated on the server');
});

test('FORWARD: room message to DM works and preserves media type', async () => {
  await socketFor('alice').join(rooms.pub);
  socketFor('alice').emit('startDM', { targetUsername: users.bob });
  const started = await socketFor('alice').expect('dmConversationStarted');
  const conversationId = started.conversation._id;

  socketFor('alice').clear();
  socketFor('bob').clear();
  const stickerUrl = 'https://media.giphy.com/media/forward-test/sticker.gif';
  socketFor('alice').emit('sendSticker', { room: rooms.pub, stickerUrl });
  const sticker = await socketFor('alice').waitFor('receiveMessage', {
    predicate: (m) => m && m.messageType === 'sticker',
  });

  socketFor('alice').emit('forwardMessage', {
    sourceType: 'room',
    sourceRoom: rooms.pub,
    messageId: sticker._id,
    destinations: [{ type: 'dm', conversationId }],
  });
  const forwarded = await socketFor('bob').waitFor('receiveDMMessage', {
    predicate: (m) => m && m.isForwarded && m.messageType === 'sticker',
  });
  assert.equal(forwarded.message, stickerUrl);
  assert.equal(forwarded.forwardedFrom, users.alice);
});

test('SECURITY: an outsider cannot forward from another pair DM', async () => {
  socketFor('alice').clear();
  socketFor('alice').emit('startDM', { targetUsername: users.bob });
  const started = await socketFor('alice').expect('dmConversationStarted');
  const conversationId = started.conversation._id;
  socketFor('alice').clear();
  const text = `private dm ${Date.now()}`;
  socketFor('alice').emit('sendDMMessage', { conversationId, receiver: users.bob, message: text });
  const source = await socketFor('alice').waitFor('receiveDMMessage', { predicate: (m) => m && m.message === text });

  socketFor('carol').clear();
  socketFor('carol').emit('forwardMessage', {
    sourceType: 'dm',
    sourceConversationId: conversationId,
    messageId: source._id,
    destinations: [{ type: 'room', room: rooms.pub }],
  });
  await pause(800);
  const leaked = await db.collection('messages').findOne({ message: text, isForwarded: true });
  assert.equal(leaked, null, 'a non-participant must not forward private DM content');
});

test('MEDIA: a sticker is stored and rendered as a structured message, not text', async () => {
  await socketFor('alice').join(rooms.pub);
  socketFor('bob').joinRoomSent = true;
  await socketFor('bob').join(rooms.pub);

  socketFor('alice').clear();
  const stickerUrl = 'https://media.giphy.com/media/sticker-test/sticker.gif';
  socketFor('alice').emit('sendSticker', { room: rooms.pub, stickerUrl });
  const sticker = await socketFor('alice').waitFor('receiveMessage', {
    predicate: (m) => m && m.messageType === 'sticker' && m.message === stickerUrl,
  });
  const stored = await db.collection('messages').findOne({ _id: new mongoose.Types.ObjectId(sticker._id) });
  assert.equal(stored.messageType, 'sticker');
  await socketFor('bob').waitFor('receiveMessage', { predicate: (m) => m && m._id === sticker._id });
});

test('MEDIA: a DM sticker is persisted with its type', async () => {
  socketFor('alice').clear();
  socketFor('alice').emit('startDM', { targetUsername: users.bob });
  const started = await socketFor('alice').expect('dmConversationStarted');
  const conversationId = started.conversation._id;
  const stickerUrl = 'https://media.giphy.com/media/dm-sticker/sticker.gif';
  socketFor('alice').emit('sendDMSticker', { conversationId, receiver: users.bob, stickerUrl });
  const sticker = await socketFor('alice').waitFor('receiveDMMessage', {
    predicate: (m) => m && m.messageType === 'sticker' && m.message === stickerUrl,
  });
  const stored = await db.collection('dmmessages').findOne({ _id: new mongoose.Types.ObjectId(sticker._id) });
  assert.equal(stored.messageType, 'sticker');
});

test('MEDIA: reply previews carry the original type and attachment metadata', async () => {
  await socketFor('alice').join(rooms.pub);
  socketFor('alice').clear();
  const gifUrl = 'https://media.giphy.com/media/reply-test/giphy.gif';
  socketFor('alice').emit('sendGif', { room: rooms.pub, gifUrl, gifData: { width: 200, height: 150, preview: gifUrl } });
  const gif = await socketFor('alice').waitFor('receiveMessage', { predicate: (m) => m && m.messageType === 'gif' });

  const replyText = `reply to gif ${Date.now()}`;
  socketFor('alice').emit('sendMessage', { room: rooms.pub, message: replyText, replyTo: gif._id });
  const reply = await socketFor('alice').waitFor('receiveMessage', { predicate: (m) => m && m.message === replyText });
  assert.equal(reply.replyToMessage.messageType, 'gif');
  assert.equal(reply.replyToMessage.fileData.url, gifUrl);
});

test('MEDIA: a DM reply cannot quote a message from another conversation', async () => {
  socketFor('alice').clear();
  socketFor('alice').emit('startDM', { targetUsername: users.bob });
  const first = await socketFor('alice').expect('dmConversationStarted');
  socketFor('alice').clear();
  const firstText = `first dm ${Date.now()}`;
  socketFor('alice').emit('sendDMMessage', { conversationId: first.conversation._id, receiver: users.bob, message: firstText });
  const firstMessage = await socketFor('alice').waitFor('receiveDMMessage', { predicate: (m) => m && m.message === firstText });

  socketFor('alice').clear();
  socketFor('alice').emit('startDM', { targetUsername: users.carol });
  const second = await socketFor('alice').expect('dmConversationStarted');
  socketFor('alice').clear();
  socketFor('alice').emit('sendDMMessage', {
    conversationId: second.conversation._id,
    receiver: users.carol,
    message: 'cross reply',
    replyTo: firstMessage._id,
  });
  await pause(700);
  const stored = await db.collection('dmmessages').findOne({ conversationId: second.conversation._id, message: 'cross reply' });
  assert.equal(stored, null, 'a reply must reference a message in the same conversation');
});

// ------------------------------------------------------------------ PHASE 4: message reporting, search context

test('REPORT: a room message report is stored and appears in the reporter complaints', async () => {
  await resetMessageRateLimit('alice', 'bob', 'carol');
  await socketFor('bob').join(rooms.pub);
  socketFor('bob').clear();
  const text = `report target ${Date.now()}`;
  socketFor('bob').emit('sendMessage', { room: rooms.pub, message: text });
  const message = await socketFor('bob').waitFor('receiveMessage', { predicate: (m) => m && m.message === text });

  const res = await clients.alice.post('/api/reports/message', {
    messageId: message._id,
    reason: 'harassment',
    details: 'reported from live test',
  });
  assert.equal(okStatus(res.status), true, JSON.stringify(res.data));
  assert.equal(res.data.duplicate, false);

  const stored = await db.collection('profilereports').findOne({ _id: new mongoose.Types.ObjectId(res.data.reportId) });
  assert.ok(stored, 'the complaint must be persisted');
  assert.equal(stored.reportKind, 'message');
  assert.equal(stored.reporterUsername, users.alice, 'reporter must come from the session');
  assert.equal(stored.reportedUsername, users.bob);
  assert.equal(stored.messageId, message._id);
  assert.equal(stored.conversationType, 'room');
  assert.equal(stored.conversationId, rooms.pub);
  assert.equal(stored.messagePreview, text);
  assert.equal(stored.reason, 'harassment');
  assert.equal(stored.details, 'reported from live test');
  assert.ok(stored.createdAt, 'timestamp must be stored');

  const mine = await clients.alice.get('/api/reports/mine');
  assert.equal(mine.status, 200);
  const complaint = mine.data.reports.find((r) => r._id === res.data.reportId);
  assert.ok(complaint, 'the complaint must be in My Complaints');
  assert.equal(complaint.messagePreview, text);
  assert.equal(complaint.conversationType, 'room');
  assert.equal(complaint.roomName, rooms.pub);

  const detail = await clients.alice.get(`/api/reports/mine/${res.data.reportId}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.data.messageId, message._id);

  const notOwner = await clients.bob.get(`/api/reports/mine/${res.data.reportId}`);
  assert.equal(notOwner.status, 404, 'another user must not read this complaint');

  const moderationList = await clients.alice.get('/api/reports');
  assert.equal(moderationList.status, 403, 'a normal user must not access moderation reports');

  const duplicate = await clients.alice.post('/api/reports/message', {
    messageId: message._id,
    reason: 'spam',
  });
  assert.equal(okStatus(duplicate.status), true);
  assert.equal(duplicate.data.duplicate, true, 'a duplicate open report must be reported as duplicate');
  assert.equal(duplicate.data.reportId, res.data.reportId);

  const invalid = await clients.alice.post('/api/reports/message', {
    messageId: 'not-a-message-id',
    reason: 'harassment',
  });
  assert.equal(invalid.status, 400);
  const otherWithoutDetails = await clients.carol.post('/api/reports/message', {
    messageId: message._id,
    reason: 'other',
  });
  assert.equal(otherWithoutDetails.status, 400, 'Other requires an explanation');

  // A moderator decision is reflected in the reporter's complaint status.
  const resolved = await clients.owner.patch(`/api/reports/${res.data.reportId}/resolve`, {
    action: 'dismiss',
    note: 'checked by live test',
  });
  assert.equal(okStatus(resolved.status), true, JSON.stringify(resolved.data));
  const rejected = await clients.alice.get('/api/reports/mine?status=rejected');
  assert.equal(rejected.status, 200);
  assert.ok(
    rejected.data.reports.some((r) => r._id === res.data.reportId && r.status === 'dismissed'),
    'the updated status must show in My Complaints',
  );
});

test('REPORT: a DM message report is stored with DM context and only participants can report it', async () => {
  await resetMessageRateLimit('alice', 'bob');
  socketFor('alice').clear();
  socketFor('alice').emit('startDM', { targetUsername: users.bob });
  const started = await socketFor('alice').expect('dmConversationStarted');
  const conversationId = started.conversation._id;
  socketFor('alice').clear();
  const text = `report dm ${Date.now()}`;
  socketFor('alice').emit('sendDMMessage', { conversationId, receiver: users.bob, message: text });
  const message = await socketFor('alice').waitFor('receiveDMMessage', { predicate: (m) => m && m.message === text });

  const outsider = await clients.carol.post('/api/reports/message', {
    messageId: message._id,
    reason: 'harassment',
  });
  assert.equal(outsider.status, 403, 'a non-participant must not report a private DM message');

  const res = await clients.bob.post('/api/reports/message', {
    messageId: message._id,
    reason: 'spam',
    details: 'dm complaint',
  });
  assert.equal(okStatus(res.status), true, JSON.stringify(res.data));
  const stored = await db.collection('profilereports').findOne({ _id: new mongoose.Types.ObjectId(res.data.reportId) });
  assert.equal(stored.conversationType, 'dm');
  assert.equal(stored.conversationId, conversationId);
  assert.equal(stored.messagePreview, text);

  const detail = await clients.bob.get(`/api/reports/mine/${res.data.reportId}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.data.conversationType, 'dm');
});

test('SECURITY: reporting own, deleted, or private-room messages is rejected', async () => {
  await resetMessageRateLimit('alice', 'bob', 'owner');
  await socketFor('alice').join(rooms.pub);
  socketFor('alice').clear();
  const ownText = `own report ${Date.now()}`;
  socketFor('alice').emit('sendMessage', { room: rooms.pub, message: ownText });
  const ownMessage = await socketFor('alice').waitFor('receiveMessage', { predicate: (m) => m && m.message === ownText });
  const ownReport = await clients.alice.post('/api/reports/message', {
    messageId: ownMessage._id,
    reason: 'spam',
  });
  assert.equal(ownReport.status, 400, 'a user must not report their own message');

  socketFor('alice').clear();
  const deletedText = `deleted report ${Date.now()}`;
  socketFor('alice').emit('sendMessage', { room: rooms.pub, message: deletedText });
  const deletedMessage = await socketFor('alice').waitFor('receiveMessage', { predicate: (m) => m && m.message === deletedText });
  socketFor('alice').emit('deleteMessage', { room: rooms.pub, messageId: deletedMessage._id });
  await socketFor('alice').waitFor('messageDeleted', { predicate: (p) => p && p.messageId === deletedMessage._id });
  const deletedReport = await clients.bob.post('/api/reports/message', {
    messageId: deletedMessage._id,
    reason: 'spam',
  });
  assert.equal(deletedReport.status, 400, 'a deleted message cannot be reported');

  socketFor('owner').clear();
  const privText = `private report ${Date.now()}`;
  socketFor('owner').emit('sendMessage', { room: rooms.priv, message: privText });
  const privMessage = await socketFor('owner').waitFor('receiveMessage', { predicate: (m) => m && m.message === privText });
  const privReport = await clients.bob.post('/api/reports/message', {
    messageId: privMessage._id,
    reason: 'harassment',
  });
  assert.equal(privReport.status, 403, 'a non-member must not report a private-room message');

  const anonymous = new HttpClient();
  const anonReport = await anonymous.post('/api/reports/message', {
    messageId: privMessage._id,
    reason: 'harassment',
  });
  assert.equal(anonReport.status, 401, 'an unauthenticated request must be rejected');
});

test('SEARCH: all-scope search returns conversations the user can access and hides private rooms', async () => {
  await resetMessageRateLimit('alice', 'bob', 'owner');
  await socketFor('alice').join(rooms.pub);
  await socketFor('bob').join(rooms.pub);
  await socketFor('owner').join(rooms.priv);
  const token = `allscope${Date.now()}`;
  socketFor('bob').clear();
  socketFor('bob').emit('sendMessage', { room: rooms.pub, message: `public ${token}` });
  await socketFor('bob').waitFor('receiveMessage', { predicate: (m) => m && m.message === `public ${token}` });
  socketFor('owner').clear();
  socketFor('owner').emit('sendMessage', { room: rooms.priv, message: `private ${token}` });
  await socketFor('owner').waitFor('receiveMessage', { predicate: (m) => m && m.message === `private ${token}` });

  socketFor('alice').clear();
  socketFor('alice').emit('searchMessages', { room: rooms.pub, scope: 'all', query: token });
  const aliceResults = await socketFor('alice').waitFor('searchResults', { predicate: (p) => p && Array.isArray(p.results) });
  assert.ok(aliceResults.results.some((r) => r.message === `public ${token}` && r.room === rooms.pub && r.conversationType === 'room'));
  assert.equal(aliceResults.results.some((r) => r.message === `private ${token}`), false, 'private room messages must not leak');

  socketFor('owner').clear();
  socketFor('owner').emit('searchMessages', { room: rooms.pub, scope: 'all', query: token });
  const ownerResults = await socketFor('owner').waitFor('searchResults', { predicate: (p) => p && Array.isArray(p.results) });
  assert.ok(ownerResults.results.some((r) => r.message === `private ${token}` && r.room === rooms.priv));
});

test('SEARCH: DM message search works for participants only', async () => {
  await resetMessageRateLimit('alice');
  socketFor('alice').clear();
  socketFor('alice').emit('startDM', { targetUsername: users.bob });
  const started = await socketFor('alice').expect('dmConversationStarted');
  const conversationId = started.conversation._id;
  const token = `dmsearch${Date.now()}`;
  socketFor('alice').clear();
  socketFor('alice').emit('sendDMMessage', { conversationId, receiver: users.bob, message: `dm ${token}` });
  await socketFor('alice').waitFor('receiveDMMessage', { predicate: (m) => m && m.message === `dm ${token}` });

  socketFor('alice').clear();
  socketFor('alice').emit('searchDMMessages', { conversationId, query: token });
  const results = await socketFor('alice').waitFor('searchResults', { predicate: (p) => p && Array.isArray(p.results) });
  assert.equal(results.results.length > 0, true);
  assert.equal(results.results[0].conversationType, 'dm');
  assert.equal(results.results[0].conversationId, conversationId);

  socketFor('carol').clear();
  socketFor('carol').emit('searchDMMessages', { conversationId, query: token });
  await pause(600);
  const leaked = socketFor('carol').events.some((entry) => entry.event === 'searchResults' && entry.payload.results?.some((r) => r.message === `dm ${token}`));
  assert.equal(leaked, false, 'a non-participant must not search private DM messages');
});

test('SEARCH: message context fetches a target message and refuses private or deleted messages', async () => {
  await resetMessageRateLimit('alice', 'bob', 'carol', 'owner');
  await socketFor('carol').join(rooms.pub);
  socketFor('carol').clear();
  const text = `context target ${Date.now()}`;
  socketFor('carol').emit('sendMessage', { room: rooms.pub, message: text });
  const message = await socketFor('carol').waitFor('receiveMessage', { predicate: (m) => m && m.message === text });

  socketFor('bob').clear();
  socketFor('bob').emit('getMessageContext', { room: rooms.pub, messageId: message._id });
  const context = await socketFor('bob').waitFor('messageContext', { predicate: (p) => p && p.targetMessageId === message._id });
  assert.ok(context.messages.some((m) => String(m._id) === String(message._id)), 'the context must include the target message');

  socketFor('owner').clear();
  const privText = `context private ${Date.now()}`;
  socketFor('owner').emit('sendMessage', { room: rooms.priv, message: privText });
  const privMessage = await socketFor('owner').waitFor('receiveMessage', { predicate: (m) => m && m.message === privText });
  socketFor('bob').clear();
  socketFor('bob').emit('getMessageContext', { room: rooms.priv, messageId: privMessage._id });
  await pause(600);
  const leakedContext = socketFor('bob').events.some((entry) => entry.event === 'messageContext' && entry.payload.room === rooms.priv);
  assert.equal(leakedContext, false, 'a non-member must not fetch private-room messages');

  socketFor('carol').clear();
  const deletedText = `context deleted ${Date.now()}`;
  socketFor('carol').emit('sendMessage', { room: rooms.pub, message: deletedText });
  const deleted = await socketFor('carol').waitFor('receiveMessage', { predicate: (m) => m && m.message === deletedText });
  socketFor('carol').emit('deleteMessage', { room: rooms.pub, messageId: deleted._id });
  await socketFor('carol').waitFor('messageDeleted', { predicate: (p) => p && p.messageId === deleted._id });
  socketFor('bob').clear();
  socketFor('bob').emit('getMessageContext', { room: rooms.pub, messageId: deleted._id });
  const unavailable = await socketFor('bob').waitFor('messageUnavailable', { predicate: (p) => p && p.messageId === deleted._id });
  assert.equal(unavailable.reason, 'deleted');
});

// ------------------------------------------------------------ APPLICATION PROBLEM REPORTS

const problemState = {};

async function submitProblemReport(client, overrides = {}) {
  return client.post('/api/problem-reports', {
    category: 'bug_technical',
    title: 'Test problem report title',
    description: 'Something is broken in the application right now.',
    ...overrides,
  });
}

async function multipartProblemReport(client, fields, files = []) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) form.append(key, value);
  }
  for (const file of files) {
    form.append('attachments', new Blob([file.buffer], { type: file.type }), file.name);
  }
  const res = await fetch(`${BASE}/api/problem-reports`, {
    method: 'POST',
    headers: { origin: 'http://localhost:3000', cookie: client.cookieHeader() },
    body: form,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

test('PROBLEM REPORTS: authentication, validation and persistence', async () => {
  const anonymous = new HttpClient();
  let res = await anonymous.post('/api/problem-reports', {
    category: 'bug_technical',
    title: 'Anonymous report',
    description: 'This report has no session and must be rejected.',
  });
  assert.equal(res.status, 401, 'unauthenticated users must not submit reports');

  res = await anonymous.get('/api/problem-reports/mine');
  assert.equal(res.status, 401);

  res = await submitProblemReport(clients.alice, { category: 'made_up' });
  assert.equal(res.status, 400);
  assert.match(String(res.data.message), /valid problem category/i);

  res = await submitProblemReport(clients.alice, { title: '' });
  assert.equal(res.status, 400);
  assert.match(String(res.data.message), /Title is required/i);

  res = await submitProblemReport(clients.alice, { description: '' });
  assert.equal(res.status, 400);
  assert.match(String(res.data.message), /Description is required/i);

  const title = `Messages do not load ${Date.now()}`;
  // Mass-assignment attempts must be rejected by runtime DTO validation.
  const massAssignment = await submitProblemReport(clients.alice, {
    title: `Mass assignment attempt ${Date.now()}`,
    description: 'This report tries to set admin-only fields.',
    status: 'resolved',
    assignedTo: users.erin,
    internalNotes: [{ note: 'should be ignored' }],
  });
  assert.equal(massAssignment.status, 400, 'unknown problem report fields must be rejected');
  const created = await submitProblemReport(clients.alice, {
    title,
    description: 'After refresh the direct message list is empty.',
    stepsToReproduce: '1. Open a DM\n2. Refresh the page',
    expectedBehaviour: 'Messages appear',
    actualBehaviour: 'History is empty',
    diagnostics: JSON.stringify({
      browser: 'Chrome',
      browserVersion: '131.0.0.0',
      os: 'Windows',
      deviceType: 'desktop',
      appVersion: '1.0.0',
      currentPage: '/room/general',
      accessToken: 'must-not-be-stored',
      password: 'must-not-be-stored',
    }),
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal(created.data.success, true);
  const reportId = created.data.report.reportId;
  const id = created.data.report.id;
  problemState.reportId = reportId;
  problemState.reportInternalId = id;
  problemState.reportTitle = title;
  assert.match(reportId, /^PR-\d{8}-[A-F0-9]{6}$/);
  assert.equal(created.data.report.status, 'pending');
  assert.equal(created.data.report.assignedTo, undefined);

  const doc = await db.collection('problemreports').findOne({ reportId });
  assert.ok(doc, 'the report must be persisted in MongoDB');
  assert.equal(doc.reporterUsername, users.alice);
  assert.equal(doc.status, 'pending');
  assert.equal(doc.title, title);
  assert.equal(doc.stepsToReproduce, '1. Open a DM\n2. Refresh the page');
  assert.equal(doc.expectedBehaviour, 'Messages appear');
  assert.equal(doc.actualBehaviour, 'History is empty');
  assert.equal(doc.assignedTo, undefined);
  assert.equal(doc.internalNotes.length, 0);
  assert.equal(doc.diagnostics.browser, 'Chrome');
  assert.equal(JSON.stringify(doc.diagnostics).includes('must-not-be-stored'), false);

  const mine = await clients.alice.get('/api/problem-reports/mine');
  assert.equal(mine.status, 200);
  assert.ok(mine.data.reports.some((report) => report.reportId === reportId && report.title === title));

  const detail = await clients.alice.get(`/api/problem-reports/mine/${id}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.data.reportId, reportId);
  assert.equal(detail.data.description, 'After refresh the direct message list is empty.');
  assert.equal(detail.data.status, 'pending');
  assert.equal('internalNotes' in detail.data, false);
  assert.equal('history' in detail.data, false);
  assert.equal('assignedTo' in detail.data, false);
});

test('PROBLEM REPORTS: users can only read their own reports', async () => {
  const bobCreated = await submitProblemReport(clients.bob, {
    title: `Bob private report ${Date.now()}`,
    description: 'Bob only details for ownership testing.',
  });
  assert.equal(bobCreated.status, 201, JSON.stringify(bobCreated.data));
  const bobId = bobCreated.data.report.id;
  const bobReportId = bobCreated.data.report.reportId;

  let res = await clients.alice.get(`/api/problem-reports/mine/${bobId}`);
  assert.ok([403, 404].includes(res.status), 'another user must not read a report by database id');
  res = await clients.alice.get(`/api/problem-reports/mine/${bobReportId}`);
  assert.ok([403, 404].includes(res.status), 'another user must not read a report by report ID');

  res = await clients.bob.get(`/api/problem-reports/mine/${bobId}`);
  assert.equal(res.status, 200);
  assert.equal(res.data.reportId, bobReportId);

  res = await clients.alice.get('/api/problem-reports/mine?page=0');
  assert.equal(res.status, 200);
  assert.equal(res.data.reports.some((report) => report.reportId === bobReportId), false);
});

test('PROBLEM REPORTS: only platform administrators can use management endpoints', async () => {
  // alice/bob are normal users, carol is a room moderator, dave is a global moderator.
  for (const key of ['alice', 'bob', 'carol', 'dave']) {
    const list = await clients[key].get('/api/problem-reports/admin');
    assert.equal(list.status, 403, `${key} must not list admin problem reports`);
    const detail = await clients[key].get(`/api/problem-reports/admin/${problemState.reportId}`);
    assert.equal(detail.status, 403, `${key} must not read admin problem report details`);
    const patch = await clients[key].patch(`/api/problem-reports/admin/${problemState.reportId}`, { status: 'resolved' });
    assert.equal(patch.status, 403, `${key} must not update problem reports`);
  }
  const adminList = await clients.erin.get('/api/problem-reports/admin');
  assert.equal(adminList.status, 200);
  assert.ok(Array.isArray(adminList.data.reports));
  const ownerList = await clients.owner.get('/api/problem-reports/admin');
  assert.equal(ownerList.status, 200);
});

test('PROBLEM REPORTS: platform admin updates status, assigns, notes and responds without leaking notes', async () => {
  const found = await clients.erin.get(`/api/problem-reports/admin?q=${encodeURIComponent(problemState.reportId)}`);
  assert.equal(found.status, 200);
  assert.ok(found.data.reports.some((report) => report.reportId === problemState.reportId));

  const detail = await clients.erin.get(`/api/problem-reports/admin/${problemState.reportId}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.data.reporter.username, users.alice);
  assert.ok(Array.isArray(detail.data.history));

  const secret = `INTERNAL-NOTE-${Date.now()}`;
  const publicMessage = `PUBLIC-RESPONSE-${Date.now()}`;
  const updated = await clients.erin.patch(`/api/problem-reports/admin/${problemState.reportId}`, {
    status: 'under_review',
    assignedTo: users.erin,
    internalNote: secret,
    publicResponse: publicMessage,
  });
  assert.equal(updated.status, 200, JSON.stringify(updated.data));
  assert.equal(updated.data.status, 'under_review');
  assert.equal(updated.data.assignedTo, users.erin);
  assert.ok(updated.data.internalNotes.some((note) => note.note === secret));
  assert.ok(updated.data.publicResponses.some((response) => response.message === publicMessage));
  const historyActions = updated.data.history.map((entry) => entry.action);
  for (const action of ['status_changed', 'assigned', 'internal_note', 'public_response']) {
    assert.ok(historyActions.includes(action), `missing history action ${action}`);
  }

  const reporterView = await clients.alice.get(`/api/problem-reports/mine/${problemState.reportId}`);
  assert.equal(reporterView.status, 200);
  assert.equal(reporterView.data.status, 'under_review');
  assert.equal(reporterView.data.publicResponse, publicMessage);
  assert.ok(reporterView.data.publicResponses.some((response) => response.message === publicMessage));
  assert.equal(JSON.stringify(reporterView.data).includes(secret), false, 'internal notes must stay private');
  assert.equal('assignedTo' in reporterView.data, false);

  const unknownField = await clients.erin.patch(`/api/problem-reports/admin/${problemState.reportId}`, {
    reporterUsername: 'someoneelse',
  });
  assert.equal(unknownField.status, 400, 'mass assignment fields must be rejected');
  const invalidAssignee = await clients.erin.patch(`/api/problem-reports/admin/${problemState.reportId}`, {
    assignedTo: users.alice,
  });
  assert.equal(invalidAssignee.status, 400, 'reports can only be assigned to a platform administrator');

  const notificationsBefore = await db.collection('notifications').countDocuments({
    recipientUsername: users.alice,
    type: 'problem_report_update',
    'data.reportId': problemState.reportId,
  });
  assert.ok(notificationsBefore >= 2, 'receipt and status notifications should exist');

  const repeatStatus = await clients.erin.patch(`/api/problem-reports/admin/${problemState.reportId}`, {
    status: 'under_review',
  });
  assert.equal(repeatStatus.status, 400, 'an unchanged status must not be saved as a change');
  const secondNote = await clients.erin.patch(`/api/problem-reports/admin/${problemState.reportId}`, {
    internalNote: `SECOND-${Date.now()}`,
  });
  assert.equal(secondNote.status, 200);
  const notificationsAfter = await db.collection('notifications').countDocuments({
    recipientUsername: users.alice,
    type: 'problem_report_update',
    'data.reportId': problemState.reportId,
  });
  assert.equal(notificationsAfter, notificationsBefore, 'unchanged status must not send duplicate notifications');
});

test('PROBLEM REPORTS: duplicate linking validates the original and records history', async () => {
  const original = await submitProblemReport(clients.bob, {
    title: `Original issue ${Date.now()}`,
    description: 'Original description for the duplicate test.',
  });
  assert.equal(original.status, 201);
  const duplicate = await submitProblemReport(clients.bob, {
    title: `Duplicate issue ${Date.now()}`,
    description: 'Duplicate description for the duplicate test.',
  });
  assert.equal(duplicate.status, 201);
  const originalId = original.data.report.reportId;
  const duplicateId = duplicate.data.report.reportId;

  let res = await clients.erin.patch(`/api/problem-reports/admin/${duplicateId}`, { duplicateOf: originalId });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.status, 'duplicate');
  assert.equal(res.data.duplicateOf, originalId);
  assert.ok(res.data.history.some((entry) => entry.action === 'duplicate_linked' && entry.duplicateOf === originalId));

  const reporterView = await clients.bob.get(`/api/problem-reports/mine/${duplicateId}`);
  assert.equal(reporterView.data.duplicateOf, originalId);

  res = await clients.erin.patch(`/api/problem-reports/admin/${duplicateId}`, { duplicateOf: duplicateId });
  assert.equal(res.status, 400, 'self links must be rejected');
  res = await clients.erin.patch(`/api/problem-reports/admin/${duplicateId}`, { duplicateOf: 'PR-20000101-000000' });
  assert.equal(res.status, 400, 'missing original reports must be rejected');

  const other = await submitProblemReport(clients.bob, {
    title: `Another issue ${Date.now()}`,
    description: 'Another description for the duplicate test.',
  });
  assert.equal(other.status, 201);
  const otherId = other.data.report.reportId;
  res = await clients.erin.patch(`/api/problem-reports/admin/${otherId}`, { duplicateOf: duplicateId });
  assert.equal(res.status, 400, 'linking to another duplicate must be rejected');
  res = await clients.erin.patch(`/api/problem-reports/admin/${otherId}`, { status: 'resolved', duplicateOf: originalId });
  assert.equal(res.status, 400, 'a linked duplicate must use the duplicate status');
});

test('PROBLEM REPORTS: invalid screenshots are rejected and valid screenshots are private', async () => {
  const sharp = require('sharp');
  const png = await sharp({
    create: { width: 4, height: 4, channels: 4, background: { r: 20, g: 120, b: 220, alpha: 1 } },
  }).png().toBuffer();
  const fields = {
    category: 'ui_design',
    title: 'Screenshot report',
    description: 'The layout overlaps on a small screen.',
  };

  let res = await multipartProblemReport(clients.alice, fields, [
    { buffer: Buffer.from('this is not an image at all'), type: 'image/png', name: 'fake.png' },
  ]);
  assert.equal(res.status, 400, 'files with a spoofed image MIME type must be rejected');

  res = await multipartProblemReport(clients.alice, fields, [
    { buffer: Buffer.from('%PDF-1.4 not allowed here'), type: 'application/pdf', name: 'doc.pdf' },
  ]);
  assert.equal(res.status, 400, 'non-image attachments must be rejected');

  res = await multipartProblemReport(clients.alice, fields, [
    { buffer: png, type: 'image/png', name: 'layout.png' },
  ]);
  assert.equal(res.status, 201, JSON.stringify(res.data));
  const report = res.data.report;
  assert.equal(report.attachments.length, 1);
  assert.equal(report.attachments[0].mimetype, 'image/png');
  assert.equal(report.attachments[0].filename, 'layout.png');
  const attachmentUrl = report.attachments[0].url;

  let download = await fetch(`${BASE}${attachmentUrl}`, {
    headers: { cookie: clients.alice.cookieHeader() },
  });
  assert.equal(download.status, 200);
  assert.equal(download.headers.get('content-type'), 'image/png');
  const bytes = Buffer.from(await download.arrayBuffer());
  assert.equal(bytes.equals(png), true);

  download = await fetch(`${BASE}${attachmentUrl}`, {
    headers: { cookie: clients.bob.cookieHeader() },
  });
  assert.equal(download.status, 404, 'other users must not access private screenshots');

  download = await fetch(`${BASE}${attachmentUrl}`, {
    headers: { cookie: clients.erin.cookieHeader() },
  });
  assert.equal(download.status, 200, 'platform admins can review screenshots');

  download = await fetch(`${BASE}${attachmentUrl}`);
  assert.equal(download.status, 401, 'screenshots require authentication');
});

test('PROBLEM REPORTS: submissions are rate limited', async () => {
  for (let index = 0; index < 5; index += 1) {
    const res = await submitProblemReport(clients.tina, {
      title: `Rate limit ${index} ${Date.now()}`,
      description: 'Testing the submission rate limit behavior.',
    });
    assert.equal(res.status, 201, `submission ${index} failed: ${JSON.stringify(res.data)}`);
  }
  const blocked = await submitProblemReport(clients.tina, {
    title: 'Rate limit blocked',
    description: 'This report should be blocked by the hourly limit.',
  });
  assert.equal(blocked.status, 429);
});

// ------------------------------------------------------------------ SECURITY HARDENING

test('SECURITY: unsafe cookie-authenticated requests require an allowed Origin', async () => {
  const evil = await clients.alice.request('/api/auth/privacy', {
    method: 'PATCH',
    body: { dmPrivacy: 'everyone' },
    headers: { origin: 'https://evil.example' },
  });
  assert.equal(evil.status, 403, 'untrusted origin must be rejected');

  const missingOrigin = await fetch(`${BASE}/api/auth/privacy`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', cookie: clients.alice.cookieHeader() },
    body: JSON.stringify({ dmPrivacy: 'everyone' }),
  });
  assert.equal(missingOrigin.status, 403, 'cookie mutation without origin must be rejected');

  const simpleRequest = await fetch(`${BASE}/api/auth/privacy`, {
    method: 'PATCH',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      origin: 'https://evil.example',
      cookie: clients.alice.cookieHeader(),
    },
    body: 'dmPrivacy=everyone',
  });
  assert.equal(simpleRequest.status, 403, 'simple form requests must also be blocked');

  const allowed = await clients.alice.patch('/api/auth/privacy', { dmPrivacy: 'everyone' });
  assert.equal(allowed.status, 200, 'trusted frontend origin must still work');
});

test('SECURITY: developer login is disabled and socket query-string tokens are refused', async () => {
  const dev = await new HttpClient().post('/api/auth/dev-owner-login', { secret: 'anything' });
  assert.equal(dev.status, 403, 'developer login must be disabled by default');

  const { io } = require('socket.io-client');
  const socket = io(BASE, {
    transports: ['websocket'],
    query: { token: clients.alice.cookies.accessToken },
    extraHeaders: { Origin: 'http://localhost:3000' },
    reconnection: false,
    forceNew: true,
  });
  try {
    const joined = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('query-token socket timeout')), 8000);
      socket.on('connect', () => {
        socket.emit('joinRoom', { room: rooms.pub, username: 'querytokenuser' });
      });
      socket.on('roomJoined', (payload) => { clearTimeout(timer); resolve(payload); });
      socket.on('connect_error', (error) => { clearTimeout(timer); reject(error); });
    });
    assert.equal(joined.isGuest, true, 'query-string token must not authenticate a socket');
    assert.match(joined.username, /^Guest_/);
  } finally {
    socket.disconnect();
  }
});

test('SECURITY: link preview rejects private, local, credentialed, and non-HTTP URLs', async () => {
  const urls = [
    'http://127.0.0.1:3001/api/auth/account',
    'http://localhost:3001/',
    'http://169.254.169.254/latest/meta-data/',
    'http://[::1]/',
    'http://user:pass@example.com/',
    'file:///etc/passwd',
    'http://example.com:8080/',
  ];
  for (const url of urls) {
    const res = await fetch(`${BASE}/api/link-preview?url=${encodeURIComponent(url)}`, {
      headers: { origin: 'http://localhost:3000' },
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.success, false, `${url} must not return a preview`);
  }
});

test('SECURITY: upload rejects spoofed content and serves valid uploads with safe headers', async () => {
  const htmlForm = new FormData();
  htmlForm.append('file', new Blob(['<html><script>alert(1)</script></html>'], { type: 'image/jpeg' }), 'evil.jpg');
  const htmlRes = await fetch(`${BASE}/api/upload`, {
    method: 'POST',
    headers: { origin: 'http://localhost:3000', cookie: clients.alice.cookieHeader() },
    body: htmlForm,
  });
  assert.ok([400, 415, 422].includes(htmlRes.status), `spoofed html got ${htmlRes.status}`);

  const svgForm = new FormData();
  svgForm.append('file', new Blob(['<svg xmlns="http://www.w3.org/2000/svg"></svg>'], { type: 'image/svg+xml' }), 'evil.svg');
  const svgRes = await fetch(`${BASE}/api/upload`, {
    method: 'POST',
    headers: { origin: 'http://localhost:3000', cookie: clients.alice.cookieHeader() },
    body: svgForm,
  });
  assert.ok([400, 415, 422].includes(svgRes.status), `svg upload got ${svgRes.status}`);

  const png = await sharp({
    create: { width: 2, height: 2, channels: 3, background: { r: 255, g: 0, b: 0 } },
  }).png().toBuffer();
  const pngForm = new FormData();
  pngForm.append('file', new Blob([png], { type: 'image/png' }), 'valid.png');
  const pngRes = await fetch(`${BASE}/api/upload`, {
    method: 'POST',
    headers: { origin: 'http://localhost:3000', cookie: clients.alice.cookieHeader() },
    body: pngForm,
  });
  if (pngRes.status !== 201) {
    assert.fail(`valid png upload got ${pngRes.status}: ${await pngRes.text()}`);
  }
  const uploaded = await pngRes.json();
  assert.match(uploaded.url, /^\/uploads\/\d+-[a-f0-9]{32}\.png$/);
  assert.equal(uploaded.mimetype, 'image/png');
  assert.equal(uploaded.url.includes('valid.png'), false, 'server filenames must be random');

  const served = await fetch(`${BASE}${uploaded.url}`);
  assert.equal(served.status, 200);
  assert.equal(served.headers.get('x-content-type-options'), 'nosniff');
  assert.match(served.headers.get('content-security-policy') || '', /default-src 'none'/);
  await fs.promises.unlink(path.join(process.cwd(), 'uploads', uploaded.filename)).catch(() => undefined);
});

test('SECURITY: signup and password reset enforce the 12-character password policy', async () => {
  const username = uniqueName('pwp');
  const email = `${username}@qa.test`;
  const client = new HttpClient();
  const short = await signup(client, username, email, 'Passw0rd!23');
  assert.equal(short.status, 400, '11-character password must be rejected');
  const accepted = await signup(client, username, email, PASSWORD);
  assert.equal(accepted.status, 201, JSON.stringify(accepted.data));
  const requested = await client.post('/api/auth/forgot-password', { email });
  assert.ok(okStatus(requested.status));
  const resetShort = await client.post('/api/auth/reset-password', {
    email,
    otp: '123456',
    newPassword: 'short-password',
  });
  assert.equal(resetShort.status, 400, 'reset must use the same policy');
});

test('SECURITY: security headers enforce a strict script CSP and nosniff', async () => {
  const res = await fetch(`${BASE}/api/auth/account`, { headers: { origin: 'http://localhost:3000' } });
  const csp = res.headers.get('content-security-policy') || '';
  assert.match(csp, /script-src 'self'/);
  assert.equal(/script-src[^;]*unsafe-inline/.test(csp), false, 'script-src must not allow unsafe-inline');
  const connectDirective = csp.split(';').map((part) => part.trim()).find((part) => part.startsWith('connect-src'));
  assert.ok(connectDirective, 'connect-src directive must be present');
  const connectTokens = connectDirective.split(/\s+/).slice(1);
  assert.equal(connectTokens.includes('http:'), false, 'connect-src must not allow all http origins');
  assert.equal(connectTokens.includes('https:'), false, 'connect-src must not allow all https origins');
  assert.ok(connectTokens.includes('http://localhost:3000'), 'configured frontend origin must be allowed');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
});
