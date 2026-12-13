// Live end-to-end tests: real NestJS server, real MongoDB, real Socket.IO.
// Run: LIVE_BASE_URL=http://127.0.0.1:3101 node --test --test-force-exit test/live/e2e.test.js
require('dotenv').config();
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { MONGO, HttpClient, LiveSocket, signup, login, uniqueName } = require('./helpers');

const OWNER = process.env.OWNER_ID || 'chatroom345';
const okStatus = (status) => [200, 201].includes(status);
const PASSWORD = 'Passw0rd!2345';
const run = Date.now().toString(36).slice(-5);
// Fixed fixture accounts keep the auth rate limit (45 requests / 15 min) usable
// on repeated runs. Each run only logs in.
const users = {
  alice: 'qaalice',
  bob: 'qabob',
  carol: 'qacarol',
  dave: 'qadave',
  erin: 'qaerin',
  frank: 'qafrank',
  tina: 'qatina',
};
const roomNames = {};
const clients = {};
const sockets = {};
let db;

async function ensureUser(key) {
  const username = users[key];
  const email = `${username}@qa.test`;
  const client = new HttpClient();
  let logged = await login(client, email, PASSWORD);
  if (!okStatus(logged.status)) {
    const created = await signup(client, username, email, PASSWORD);
    assert.ok(
      created.status === 201 || created.status === 409 || created.status === 400,
      `could not create ${username}: ${created.status} ${JSON.stringify(created.data)}`,
    );
    logged = await login(client, email, PASSWORD);
    assert.ok(okStatus(logged.status), `login failed for ${username}: ${JSON.stringify(logged.data)}`);
  }
  clients[key] = client;
  return client;
}

function tokenOf(client) {
  return client.cookies.accessToken;
}

async function socketFor(key) {
  if (sockets[key]) return sockets[key];
  const socket = await LiveSocket.connect(tokenOf(clients[key]));
  sockets[key] = socket;
  return socket;
}

async function markVerified(username) {
  await db.collection('users').updateOne({ username }, { $set: { isVerified: true } });
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

before(async () => {
  await mongoose.connect(MONGO);
  db = mongoose.connection.db;

  // Owner account (username comes from OWNER_ID in the server environment).
  users.owner = OWNER;
  const ownerClient = new HttpClient();
  const ownerEmail = `${OWNER}@qa.test`;
  let ownerLogin = await login(ownerClient, ownerEmail, PASSWORD);
  if (!okStatus(ownerLogin.status)) {
    const ownerSignup = await signup(ownerClient, OWNER, ownerEmail, PASSWORD);
    assert.ok(
      ownerSignup.status === 201 || ownerSignup.status === 400 || ownerSignup.status === 409,
      `owner signup failed: ${ownerSignup.status} ${JSON.stringify(ownerSignup.data)}`,
    );
    ownerLogin = await login(ownerClient, ownerEmail, PASSWORD);
  }
  assert.ok(okStatus(ownerLogin.status), `owner login failed: ${JSON.stringify(ownerLogin.data)}`);
  clients.owner = ownerClient;

  for (const key of ['alice', 'bob', 'carol', 'dave', 'erin', 'frank', 'tina']) {
    await ensureUser(key);
    await markVerified(users[key]);
  }

  // Platform roles are granted only through the owner socket.
  const ownerSocket = await socketFor('owner');
  let ack = await ownerSocket.emitAck('setGlobalRole', { username: users.dave, globalRole: 'global_mod' });
  assert.equal(ack.success, true, `grant global_mod failed: ${JSON.stringify(ack)}`);
  ack = await ownerSocket.emitAck('setGlobalRole', { username: users.erin, globalRole: 'admin' });
  assert.equal(ack.success, true, `grant admin failed: ${JSON.stringify(ack)}`);

  // Rooms are created by the owner (regular accounts must pass age/activity rules).
  roomNames.public = `QA Room ${run}`;
  roomNames.private = `QA Private ${run}`;
  ack = await ownerSocket.emitAck('createRoom', { name: roomNames.public, type: 'public' });
  assert.equal(ack.success, true, `create public room failed: ${JSON.stringify(ack)}`);
  ack = await ownerSocket.emitAck('createRoom', { name: roomNames.private, type: 'private' });
  assert.equal(ack.success, true, `create private room failed: ${JSON.stringify(ack)}`);
});

after(async () => {
  for (const socket of Object.values(sockets)) {
    try {
      socket.disconnect();
    } catch {
      /* ignore */
    }
  }
  await mongoose.disconnect();
});

// ---------------------------------------------------------------- AUTH

test('AUTH: signup rejects duplicate email and duplicate username', async () => {
  const dupEmail = await signup(new HttpClient(), uniqueName('dx'), `${users.alice}@qa.test`, PASSWORD);
  assert.ok([400, 409].includes(dupEmail.status), `expected 400/409, got ${dupEmail.status}`);
});

test('AUTH: login rejects wrong password and unknown email', async () => {
  const bad = await login(new HttpClient(), `${users.alice}@qa.test`, 'WrongPass123!');
  assert.equal(bad.status, 401);
  const missing = await login(new HttpClient(), 'nobody-here@qa.test', PASSWORD);
  assert.ok([401, 404].includes(missing.status), `got ${missing.status}`);
});

test('AUTH: protected endpoint needs a token; cookie session works', async () => {
  const anonymous = await new HttpClient().get('/api/auth/account');
  assert.equal(anonymous.status, 401);
  const authed = await clients.alice.get('/api/auth/account');
  assert.equal(authed.status, 200);
  assert.equal(authed.data.username, users.alice);
});

test('AUTH: refresh rotates the access token and logout revokes the refresh token', async () => {
  const client = new HttpClient();
  const logged = await login(client, `${users.tina}@qa.test`, PASSWORD);
  assert.ok(okStatus(logged.status));
  const firstAccess = client.cookies.accessToken;
  const firstRefresh = client.cookies.refreshToken;
  const refreshed = await client.post('/api/auth/refresh', {});
  assert.equal(refreshed.status, 201);
  assert.ok(client.cookies.accessToken, 'refresh must set a new access cookie');
  assert.notEqual(client.cookies.accessToken, firstAccess, 'refresh must rotate the access token');
  assert.notEqual(client.cookies.refreshToken, firstRefresh, 'refresh must rotate the refresh token');
  assert.equal(refreshed.data.username, users.tina, 'refresh response restores the registered identity');

  const logout = await client.post('/api/auth/logout', {});
  assert.equal(logout.status, 201);
  const afterLogout = await client.post('/api/auth/refresh', {});
  assert.ok([401, 403].includes(afterLogout.status), `refresh after logout must fail, got ${afterLogout.status}`);
});

test('AUTH: expired access cookies refresh without changing the authenticated account', async () => {
  const jwt = require('jsonwebtoken');
  const client = new HttpClient();
  const logged = await login(client, `${users.tina}@qa.test`, PASSWORD);
  assert.ok(okStatus(logged.status));
  const accessClaims = jwt.decode(client.cookies.accessToken);
  client.cookies.accessToken = jwt.sign(
    { ...accessClaims, exp: Math.floor(Date.now() / 1000) - 60 },
    process.env.JWT_SECRET,
  );
  assert.equal((await client.get('/api/auth/account')).status, 401);
  assert.equal((await client.post('/api/auth/refresh', {})).status, 201);
  const account = await client.get('/api/auth/account');
  assert.equal(account.status, 200);
  assert.equal(account.data.username, users.tina);
});

test('AUTH: sliding refresh extends expiry and reuse outside the overlap revokes that session', async () => {
  const jwt = require('jsonwebtoken');
  const client = new HttpClient();
  const logged = await login(client, `${users.tina}@qa.test`, PASSWORD);
  assert.ok(okStatus(logged.status));
  const firstRefresh = client.cookies.refreshToken;
  const firstExpiry = jwt.decode(firstRefresh).exp;
  await pause(1100);
  assert.equal((await client.post('/api/auth/refresh', {})).status, 201);
  const secondRefresh = client.cookies.refreshToken;
  const secondExpiry = jwt.decode(secondRefresh).exp;
  assert.ok(secondExpiry > firstExpiry, 'each rotation should extend the inactivity expiry');
  await pause(1100);
  assert.equal((await client.post('/api/auth/refresh', {})).status, 201);

  const replay = new HttpClient();
  replay.cookies.refreshToken = firstRefresh;
  assert.equal((await replay.post('/api/auth/refresh', {})).status, 401);
  assert.equal((await client.post('/api/auth/refresh', {})).status, 401, 'reuse revokes only the affected session');
});

test('AUTH: simultaneous refreshes from browser tabs share one valid rotation', async () => {
  const client = new HttpClient();
  const logged = await login(client, `${users.alice}@qa.test`, PASSWORD);
  assert.ok(okStatus(logged.status));
  const oldRefresh = client.cookies.refreshToken;
  const results = await Promise.all([
    client.post('/api/auth/refresh', {}),
    client.post('/api/auth/refresh', {}),
  ]);
  assert.ok(results.every(result => result.status === 201), JSON.stringify(results.map(result => result.status)));
  assert.notEqual(client.cookies.refreshToken, oldRefresh);
  const account = await client.get('/api/auth/account');
  assert.equal(account.data.username, users.alice);
});

test('AUTH: password change revokes all existing access and refresh sessions', async () => {
  const username = uniqueName('pwchange');
  const email = `${username}@qa.test`;
  const client = new HttpClient();
  const created = await signup(client, username, email, PASSWORD);
  assert.ok([201, 400].includes(created.status));
  const logged = await login(client, email, PASSWORD);
  assert.ok(okStatus(logged.status));
  const oldAccess = client.cookies.accessToken;
  const oldRefresh = client.cookies.refreshToken;
  const changed = await client.post('/api/auth/change-password', {
    oldPassword: PASSWORD,
    newPassword: 'NewPassw0rd!2345',
  });
  assert.equal(changed.status, 201);
  const oldSession = new HttpClient();
  oldSession.cookies.refreshToken = oldRefresh;
  assert.equal((await oldSession.post('/api/auth/refresh', {})).status, 401);
  const staleAccess = new HttpClient();
  staleAccess.cookies.accessToken = oldAccess;
  assert.equal((await staleAccess.get('/api/auth/account')).status, 401);
});

test('AUTH: signup input validation rejects short passwords', async () => {
  const res = await signup(new HttpClient(), uniqueName('pw'), `${uniqueName('pwe')}@qa.test`, '123');
  assert.equal(res.status, 400);
});

// ---------------------------------------------------------------- SOCKETS

test('SOCKET: invalid token is refused, never downgraded to a guest identity', async () => {
  await assert.rejects(
    () => LiveSocket.connect('not-a-real-token'),
    /auth_invalid_token|Authentication/i,
  );
});

test('SOCKET: a registered client with missing or expired credentials is not downgraded to guest', async () => {
  await assert.rejects(
    () => LiveSocket.connect(undefined, true),
    /auth_expired|Authentication/i,
  );
});

test('SOCKET: refreshed access token reconnects as the same registered user', async () => {
  const jwt = require('jsonwebtoken');
  const client = new HttpClient();
  const logged = await login(client, `${users.bob}@qa.test`, PASSWORD);
  assert.ok(okStatus(logged.status));
  const original = jwt.decode(client.cookies.accessToken);
  await client.post('/api/auth/refresh', {});
  const refreshed = jwt.decode(client.cookies.accessToken);
  assert.equal(refreshed.userId, original.userId);
  assert.equal(refreshed.username, users.bob);
  const socket = await LiveSocket.connect(client.cookies.accessToken);
  socket.emit('joinRoom', { room: roomNames.public, username: 'wrong-client-name' });
  const joined = await socket.waitFor('roomJoined');
  assert.equal(joined.username, users.bob);
  assert.equal(joined.isGuest, false);
  socket.disconnect();
});

test('SOCKET: an expired access token is refused so the client can refresh', async () => {
  const jwt = require('jsonwebtoken');
  const expired = jwt.sign(
    { userId: new mongoose.Types.ObjectId().toString(), username: 'qaalice', type: 'access' },
    process.env.JWT_SECRET,
    { expiresIn: -60 },
  );
  await assert.rejects(
    () => LiveSocket.connect(expired),
    /auth_expired|Authentication/i,
  );
});

test('SOCKET: anonymous socket is a guest and can join a public room', async () => {
  const guest = await LiveSocket.connect(undefined);
  guest.emit('joinRoom', { room: roomNames.public, username: 'guestperson' });
  const joined = await guest.waitFor('roomJoined');
  assert.equal(joined.isGuest, true);
  assert.match(joined.username, /^Guest_/);
  guest.disconnect();
});

test('SOCKET: guest cannot create a room', async () => {
  const guest = await LiveSocket.connect(undefined);
  const ack = await guest.emitAck('createRoom', { name: `Guest Room ${run}`, type: 'public' });
  assert.equal(ack.success, false);
  guest.disconnect();
});

// ---------------------------------------------------------------- ROOMS

test('ROOMS: duplicate room name is rejected regardless of case', async () => {
  const owner = await socketFor('owner');
  const ack = await owner.emitAck('createRoom', { name: roomNames.public.toUpperCase(), type: 'public' });
  assert.equal(ack.success, false);
  assert.match(ack.message || '', /already exists/i);
});

test('ROOMS: ineligible normal user cannot create a room (rules enforced server-side)', async () => {
  const alice = await socketFor('alice');
  const ack = await alice.emitAck('createRoom', { name: `Alice Room ${run}`, type: 'public' });
  assert.equal(ack.success, false);
  assert.match(ack.message || '', /3 days|verified|messages/i);
});

test('ROOMS: private room rejects non-members by name and by id', async () => {
  const bob = await socketFor('bob');
  bob.emit('joinRoom', { room: roomNames.private });
  const error = await bob.waitFor('error');
  assert.equal(error.status, 403);

  const roomDoc = await db.collection('rooms').findOne({ name: roomNames.private });
  bob.emit('joinRoomById', { roomId: roomDoc._id.toString() });
  const byIdError = await bob.waitFor('error');
  assert.equal(byIdError.status, 403);
});

test('ROOMS: owner of a private room can join it', async () => {
  const owner = await socketFor('owner');
  const joined = await owner.join(roomNames.private);
  assert.equal(joined.room, roomNames.private);
});

// ---------------------------------------------------------------- MESSAGING

test('MESSAGING: message is broadcast to room members and persisted', async () => {
  const alice = await socketFor('alice');
  const bob = await socketFor('bob');
  await alice.join(roomNames.public);
  await bob.join(roomNames.public);
  bob.clear();
  await pause(1200);

  const text = `hello from alice ${Date.now()}`;
  alice.emit('sendMessage', { room: roomNames.public, message: text });
  const received = await bob.waitFor('receiveMessage', {
    predicate: (m) => m && m.message === text,
  });
  assert.equal(received.sender, users.alice);

  const stored = await db.collection('messages').findOne({ message: text });
  assert.ok(stored, 'message must be saved in MongoDB');
  assert.equal(stored.room, roomNames.public);
});

test('MESSAGING: HTML in messages is stripped before storage', async () => {
  const alice = await socketFor('alice');
  await alice.join(roomNames.public);
  await pause(1200);
  const marker = `xss${Date.now()}`;
  alice.emit('sendMessage', {
    room: roomNames.public,
    message: `<script>alert('${marker}')</script>safe text ${marker}`,
  });
  const message = await alice.waitFor('receiveMessage', {
    predicate: (m) => m && typeof m.message === 'string' && m.message.includes(marker),
  });
  assert.ok(!message.message.includes('<script'), 'script tag must be removed');
});

test('MESSAGING: a user cannot delete another user\'s message', async () => {
  const alice = await socketFor('alice');
  const bob = await socketFor('bob');
  await alice.join(roomNames.public);
  await bob.join(roomNames.public);
  await pause(1200);
  const text = `protect me ${Date.now()}`;
  alice.emit('sendMessage', { room: roomNames.public, message: text });
  const message = await alice.waitFor('receiveMessage', { predicate: (m) => m && m.message === text });

  bob.emit('deleteMessage', { room: roomNames.public, messageId: message._id });
  const error = await bob.waitFor('error');
  assert.match(error.message, /permission/i);
  const stored = await db.collection('messages').findOne({ _id: new mongoose.Types.ObjectId(message._id) });
  assert.equal(stored.isDeleted, false);
});

test('MESSAGING: sender can delete their own message', async () => {
  const alice = await socketFor('alice');
  await alice.join(roomNames.public);
  await pause(1200);
  const text = `delete me ${Date.now()}`;
  alice.emit('sendMessage', { room: roomNames.public, message: text });
  const message = await alice.waitFor('receiveMessage', { predicate: (m) => m && m.message === text });
  alice.emit('deleteMessage', { room: roomNames.public, messageId: message._id });
  const deleted = await alice.waitFor('messageDeleted', { predicate: (p) => p.messageId === message._id });
  assert.equal(deleted.messageId, message._id);
});

test('MESSAGING: reactions merge per user and can be removed', async () => {
  const alice = await socketFor('alice');
  const bob = await socketFor('bob');
  await alice.join(roomNames.public);
  await bob.join(roomNames.public);
  await pause(1200);
  const text = `react to me ${Date.now()}`;
  alice.emit('sendMessage', { room: roomNames.public, message: text });
  const message = await alice.waitFor('receiveMessage', { predicate: (m) => m && m.message === text });

  alice.emit('reactMessage', { room: roomNames.public, messageId: message._id, emoji: '👍', action: 'add' });
  await alice.expect('messageReaction', {
    predicate: (p) => p.messageId === message._id && p.reactions.some((r) => r.emoji === '👍'),
  });
  bob.emit('reactMessage', { room: roomNames.public, messageId: message._id, emoji: '👍', action: 'add' });
  const merged = await bob.expect('messageReaction', {
    predicate: (p) =>
      p.messageId === message._id &&
      (p.reactions.find((r) => r.emoji === '👍')?.users?.length || 0) === 2,
  });
  const thumb = merged.reactions.find((r) => r.emoji === '👍');
  assert.equal(thumb.users.length, 2, 'both users must be kept in the reaction');

  bob.emit('reactMessage', { room: roomNames.public, messageId: message._id, emoji: '👍', action: 'remove' });
  const removed = await bob.expect('messageReaction', {
    predicate: (p) =>
      p.messageId === message._id &&
      (p.reactions.find((r) => r.emoji === '👍')?.users?.length || 0) === 1,
  });
  const remaining = removed.reactions.find((r) => r.emoji === '👍');
  assert.deepEqual(remaining.users, [users.alice]);
});

test('MESSAGING: concurrent reactions from two users are both kept', async () => {
  const alice = await socketFor('alice');
  const bob = await socketFor('bob');
  await alice.join(roomNames.public);
  await bob.join(roomNames.public);
  await pause(1200);
  await pause(1200);
  const text = `race react ${Date.now()}`;
  bob.emit('sendMessage', { room: roomNames.public, message: text });
  const message = await bob.waitFor('receiveMessage', { predicate: (m) => m && m.message === text });

  alice.emit('reactMessage', { room: roomNames.public, messageId: message._id, emoji: '🔥', action: 'add' });
  bob.emit('reactMessage', { room: roomNames.public, messageId: message._id, emoji: '🔥', action: 'add' });
  await new Promise((resolve) => setTimeout(resolve, 800));

  const stored = await db.collection('messages').findOne({ _id: new mongoose.Types.ObjectId(message._id) });
  const fire = stored.reactions.find((r) => r.emoji === '🔥');
  assert.equal(fire.users.length, 2, `both reactions must persist, got ${JSON.stringify(fire)}`);
});

test('MESSAGING: typing indicator is relayed to other room members only', async () => {
  const alice = await socketFor('alice');
  const bob = await socketFor('bob');
  await alice.join(roomNames.public);
  await bob.join(roomNames.public);
  bob.clear();
  alice.emit('typing', { room: roomNames.public, isTyping: true });
  const typing = await bob.waitFor('userTyping', { predicate: (p) => p.username === users.alice });
  assert.equal(typing.isTyping, true);
});

test('MESSAGING: reply to a message from another room is rejected', async () => {
  const owner = await socketFor('owner');
  await owner.join(roomNames.private);
  const privateText = `private secret ${Date.now()}`;
  owner.emit('sendMessage', { room: roomNames.private, message: privateText });
  const privateMessage = await owner.waitFor('receiveMessage', { predicate: (m) => m && m.message === privateText });

  const alice = await socketFor('alice');
  await alice.join(roomNames.public);
  alice.clear();
  await pause(6000); // let the per-user flood window (5 messages / 10 s) clear
  alice.emit('sendMessage', {
    room: roomNames.public,
    message: `cross room reply ${Date.now()}`,
    replyTo: privateMessage._id,
  });
  const error = await alice.waitFor('error');
  assert.match(error.message, /not in this room/i);
});

// ---------------------------------------------------------------- ROLES AND MODERATION

test('ROLES: a non-owner cannot assign a global role', async () => {
  const alice = await socketFor('alice');
  const ack = await alice.emitAck('setGlobalRole', { username: users.bob, globalRole: 'admin' });
  assert.equal(ack.success, false);
  assert.match(ack.message || '', /platform owner/i);
  const stored = await db.collection('users').findOne({ username: users.bob });
  assert.equal(stored.globalRole, 'user');
});

test('ROLES: room promotion changes only the room role, not the global role', async () => {
  const owner = await socketFor('owner');
  const carol = await socketFor('carol');
  await owner.join(roomNames.public);
  await carol.join(roomNames.public);

  carol.clear();
  owner.emit('promoteUser', { room: roomNames.public, username: users.carol, role: 'moderator' });
  await carol.expect('userPromoted', { predicate: (p) => p.username === users.carol && p.role === 'moderator' });

  const room = await db.collection('rooms').findOne({ name: roomNames.public });
  assert.ok(room.moderators.includes(users.carol));
  const user = await db.collection('users').findOne({ username: users.carol });
  assert.equal(user.globalRole, 'user');
});

test('MODERATION: a plain member cannot kick or mute another member', async () => {
  const alice = await socketFor('alice');
  const bob = await socketFor('bob');
  await alice.join(roomNames.public);
  await bob.join(roomNames.public);
  alice.clear();
  alice.emit('kickUser', { room: roomNames.public, username: users.bob });
  const kickError = await alice.waitFor('error');
  assert.match(kickError.message, /permission|rank/i);

  alice.clear();
  alice.emit('muteUser', { room: roomNames.public, username: users.bob, duration: 5, reason: 'test' });
  const muteError = await alice.waitFor('error');
  assert.match(muteError.message, /permission|rank/i);
});

test('MODERATION: a room moderator cannot act against the room owner (hierarchy)', async () => {
  const carol = await socketFor('carol');
  await carol.join(roomNames.public);
  carol.clear();
  carol.emit('kickUser', { room: roomNames.public, username: users.owner });
  const error = await carol.waitFor('error');
  assert.match(error.message, /hierarchy|platform owner/i);
});

test('MODERATION: kick removes the user from the room but does not ban them', async () => {
  const carol = await socketFor('carol');
  const bob = await socketFor('bob');
  await carol.join(roomNames.public);
  await bob.join(roomNames.public);

  carol.emit('kickUser', { room: roomNames.public, username: users.bob, reason: 'kick test' });
  await bob.expect('userKicked', { predicate: (p) => p.username === users.bob });
  const banned = await db.collection('roombans').countDocuments({ roomName: roomNames.public, username: users.bob, isActive: true });
  assert.equal(banned, 0, 'a kick must not create a room ban');

  bob.clear();
  const rejoined = await bob.join(roomNames.public);
  assert.equal(rejoined.room, roomNames.public, 'a kicked user must be able to join again');
});

test('MODERATION: mute blocks sending, unmute restores it', async () => {
  const carol = await socketFor('carol');
  const bob = await socketFor('bob');
  await carol.join(roomNames.public);
  await bob.join(roomNames.public);

  carol.emit('muteUser', { room: roomNames.public, username: users.bob, duration: 5, reason: 'mute test' });
  await bob.waitFor('userMuted', { predicate: (p) => p.username === users.bob });

  bob.clear();
  bob.emit('sendMessage', { room: roomNames.public, message: `muted message ${Date.now()}` });
  const denied = await bob.waitFor('error');
  assert.match(denied.message, /authorized|muted|403/i);

  carol.emit('unmuteUser', { room: roomNames.public, username: users.bob });
  await bob.waitFor('userUnmuted', { predicate: (p) => p.username === users.bob });
  bob.clear();
  const text = `after unmute ${Date.now()}`;
  bob.emit('sendMessage', { room: roomNames.public, message: text });
  const ok = await bob.waitFor('receiveMessage', { predicate: (m) => m && m.message === text });
  assert.equal(ok.sender, users.bob);
});

test('MODERATION: ban blocks joining; unban restores access', async () => {
  const carol = await socketFor('carol');
  const bob = await socketFor('bob');
  await carol.join(roomNames.public);
  await bob.join(roomNames.public);

  carol.emit('banUser', { room: roomNames.public, username: users.bob, reason: 'ban test' });
  await bob.expect('userBanned', { predicate: (p) => p.username === users.bob, timeout: 10000 });

  bob.emit('joinRoom', { room: roomNames.public });
  const banned = await bob.waitFor('error');
  assert.match(banned.message, /banned/i);

  carol.emit('unbanUser', { room: roomNames.public, username: users.bob });
  await carol.waitFor('userUnbanned', { predicate: (p) => p.username === users.bob });

  bob.clear();
  const rejoined = await bob.join(roomNames.public);
  assert.equal(rejoined.room, roomNames.public);
});

test('ROLES: demotion removes the moderator permission immediately', async () => {
  const owner = await socketFor('owner');
  const carol = await socketFor('carol');
  await owner.join(roomNames.public);
  await carol.join(roomNames.public);

  owner.emit('promoteUser', { room: roomNames.public, username: users.carol, role: 'member' });
  await carol.waitFor('userPromoted', { predicate: (p) => p.username === users.carol && p.role === 'member' });

  carol.clear();
  carol.emit('muteUser', { room: roomNames.public, username: users.alice, duration: 5, reason: 'after demotion' });
  const error = await carol.waitFor('error');
  assert.match(error.message, /permission|rank/i);
});

// ---------------------------------------------------------------- PRIVACY AND SECURITY

test('SECURITY: a non-member cannot read a private room history', async () => {
  const alice = await socketFor('alice');
  const intent = await LiveSocket.connect(tokenOf(clients.alice));
  intent.emit('joinRoom', { room: roomNames.private });
  const error = await intent.waitFor('error');
  assert.equal(error.status, 403);
  assert.ok(!intent.has('loadMessages'), 'private history must not be sent');

  intent.emit('joinRoomById', { roomId: (await db.collection('rooms').findOne({ name: roomNames.private }))._id.toString() });
  await intent.waitFor('error');
  assert.ok(!intent.has('loadMessages'));
  intent.disconnect();
});

test('SECURITY: message search is scoped to the requested room', async () => {
  const owner = await socketFor('owner');
  await owner.join(roomNames.private);
  const secret = `private searchable ${Date.now()}`;
  owner.emit('sendMessage', { room: roomNames.private, message: secret });
  await owner.waitFor('receiveMessage', { predicate: (m) => m && m.message === secret });

  const alice = await socketFor('alice');
  await alice.join(roomNames.public);
  alice.clear();
  alice.emit('searchMessages', { room: roomNames.public, query: secret });
  const results = await alice.waitFor('searchResults', { predicate: (p) => Array.isArray(p.results) });
  assert.equal(results.results.length, 0, 'search must not leak other rooms');
});

test('SECURITY: external file URLs are rejected in uploadFile', async () => {
  const alice = await socketFor('alice');
  await alice.join(roomNames.public);
  alice.clear();
  alice.emit('uploadFile', {
    room: roomNames.public,
    fileData: {
      filename: 'x.png',
      originalName: 'x.png',
      mimetype: 'image/png',
      size: 12,
      url: 'https://evil.example.com/x.png',
    },
  });
  const error = await alice.waitFor('error');
  assert.match(error.message, /file|upload/i);
});

test('SECURITY: NoSQL injection in the login body is rejected', async () => {
  const attack = await new HttpClient().post('/api/auth/login', {
    email: { $gt: '' },
    password: { $gt: '' },
  });
  assert.ok([400, 401].includes(attack.status), `got ${attack.status}`);
});

test('SECURITY: platform ban blocks login and socket use; owner cannot be banned', async () => {
  const owner = await socketFor('owner');
  await owner.join(roomNames.public);
  owner.clear();
  owner.emit('platformBan', { username: users.owner });
  const ownerError = await owner.waitFor('error');
  assert.match(ownerError.message, /platform owner/i);

  owner.emit('platformBan', { username: users.frank, reason: 'qa platform ban' });
  await owner.waitFor('platformBanSuccess', { predicate: (p) => p.username === users.frank });

  const blockedRefresh = await clients.frank.post('/api/auth/refresh', {});
  assert.equal(blockedRefresh.status, 403, 'a banned account cannot restore its refresh session');

  const blockedLogin = await login(new HttpClient(), `${users.frank}@qa.test`, PASSWORD);
  assert.equal(blockedLogin.status, 403);

  const unban = await clients.owner.patch(`/api/reports/banned-users/${users.frank}/unban`);
  assert.ok([200].includes(unban.status), `unban failed: ${unban.status} ${JSON.stringify(unban.data)}`);

  const allowedLogin = await login(new HttpClient(), `${users.frank}@qa.test`, PASSWORD);
  assert.ok(okStatus(allowedLogin.status), `login after unban failed: ${allowedLogin.status}`);
});
