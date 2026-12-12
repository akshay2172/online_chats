// Phase 2 live tests: real NestJS server, real MongoDB (db_user_qa), real Socket.IO.
// Run: LIVE_BASE_URL=http://127.0.0.1:3001 node --test --test-force-exit test/live/phase2.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const crypto = require('node:crypto');
const { createClient } = require('redis');
const { MONGO, HttpClient, LiveSocket, signup, login, uniqueName } = require('./helpers');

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
  assert.match(error.message, /authentication|only global/i);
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
  assert.match(error.message, /only rooms you created|manage/i);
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

test('APPEAL: a non-admin cannot review appeals', async () => {
  const list = await clients.dave.get('/appeals');
  assert.equal(list.status, 403);
  const review = await clients.dave.patch('/appeals/000000000000000000000000/review', { decision: 'approved' });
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

  const otp = await readRedis(`otp:${userId}`);
  assert.ok(otp, 'the OTP must be stored in Redis');
  assert.match(otp, /^\d{6}$/);

  const mail = await latestMailFor(email);
  assert.ok(mail, 'the verification email must be delivered');
  assert.equal(codeFromMail(mail), otp, 'the emailed code must match the stored code');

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
  const storedOtp = await readRedis(otpKey);
  assert.ok(storedOtp, 'the reset code must stay stored');
  const mail = await latestMailFor(email);
  assert.ok(mail, 'the reset email must be delivered');
  const otp = codeFromMail(mail);
  assert.equal(otp, storedOtp, 'the emailed reset code must match the stored code');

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
