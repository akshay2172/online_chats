// Run after the live suite has prepared the QA identities and global roles.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { BASE, MONGO, HttpClient, LiveSocket, login, uniqueName } = require('./helpers');

const sockets = [];
const room = { kind: 'room', id: uniqueName('Appearance') };
let db, alice, bob, carol, guest, dm;
const read = (client, chat) => client.emitAck('getChatAppearance', chat);
const write = (client, chat, backgroundId) =>
  client.emitAck('updateChatAppearance', { ...chat, backgroundId });
const received = (client, chat, result) => client.waitFor('chatAppearanceUpdated', {
  predicate: event => event.kind === chat.kind && event.id === chat.id &&
    event.revision === result.revision && event.backgroundId === result.backgroundId,
});

async function connect(username) {
  const client = new HttpClient();
  if (username) {
    const response = await login(client, username + '@qa.test');
    assert.ok([200, 201].includes(response.status), 'Missing QA fixture ' + username);
  }
  const socket = await LiveSocket.connect(client.cookies.accessToken, !!username);
  sockets.push(socket);
  return socket;
}

before(async () => {
  assert.match(BASE, /^http:\/\/(localhost|127\.0\.0\.1):\d+$/);
  assert.match(MONGO, /^mongodb:\/\/(localhost|127\.0\.0\.1):\d+\/db_user_qa$/);
  await mongoose.connect(MONGO);
  db = mongoose.connection.db;
  alice = await connect('qaalice');
  bob = await connect('qabob');
  carol = await connect('qacarol');
  guest = await connect();
  await db.collection('rooms').insertOne({
    name: room.id, createdBy: 'qaalice', moderators: ['qacarol'], members: ['qaalice', 'qacarol'],
    isActive: true, type: 'public', settings: { slowMode: 3 },
  });
  for (const client of [alice, bob, carol]) await client.join(room.id);
  guest.emit('joinRoom', { room: room.id, username: uniqueName('visitor') });
  await guest.expect('roomJoined');
  alice.emit('startDM', { targetUsername: 'qabob' });
  dm = { kind: 'dm', id: (await alice.expect('dmConversationStarted')).conversation._id };
});

after(async () => {
  sockets.forEach(s => s.disconnect());
  if (db) await db.collection('rooms').deleteOne({ name: room.id, createdBy: 'qaalice' });
  await mongoose.disconnect();
});

test('both DM participants and their tabs receive successive choices and reconnect to the latest', async () => {
  const tab = await connect('qabob');
  const initial = await read(alice, dm);
  assert.equal(initial.canEdit, true);
  assert.equal(initial.wallpapers.length, 10);
  const first = await write(alice, dm, 'planet-01');
  assert.equal(first.revision, initial.revision + 1);
  await Promise.all([bob, tab].map(client => received(client, dm, first)));
  const second = await write(bob, dm, 'waves-01');
  assert.equal(second.revision, first.revision + 1);
  await received(alice, dm, second);
  assert.equal(carol.has('chatAppearanceUpdated'), false);
  tab.disconnect();
  assert.equal((await read(await connect('qabob'), dm)).backgroundId, 'waves-01');
  assert.ok((await write(alice, dm, 'default')).success);
});

test('nonparticipants, guests, unknown IDs, URLs and extra fields cannot change appearance', async () => {
  for (const client of [carol, guest]) {
    assert.equal((await write(client, dm, 'planet-01')).status, 403);
    assert.equal((await read(client, dm)).status, 403);
  }
  const before = await read(alice, dm);
  assert.equal((await write(alice, dm, 'unknown')).status, 400);
  for (const data of [{ backgroundId: 'https://example.com' }, { backgroundId: 'waves-01', globalRole: 'admin' }]) {
    alice.clear();
    alice.emit('updateChatAppearance', { ...dm, ...data });
    await alice.waitFor('error', { predicate: p => /backgroundId|globalRole/.test(p.message) });
  }
  assert.equal((await read(alice, dm)).revision, before.revision);
});

test('room permissions, revocation, room broadcast, late join, persistence and reset', async () => {
  for (const client of [bob, guest]) {
    assert.equal((await read(client, room)).canEdit, false);
    assert.equal((await write(client, room, 'dark-01')).status, 403);
  }
  const first = await write(carol, room, 'dark-01');
  assert.equal(first.revision, 1);
  await Promise.all([alice, bob, carol, guest].map(client => received(client, room, first)));
  await db.collection('rooms').updateOne({ name: room.id }, { $pull: { moderators: 'qacarol' } });
  assert.equal((await write(carol, room, 'planet-01')).status, 403);
  assert.equal((await read(carol, room)).canEdit, false);
  assert.ok((await write(alice, room, 'mountains-01')).success);
  for (const username of ['qadave', 'qaerin', process.env.OWNER_ID || 'chatroom345']) {
    const staff = await connect(username);
    assert.equal((await write(staff, room, 'dark-01')).status, 403);
    await staff.join(room.id);
    assert.equal((await read(staff, room)).canEdit, true);
    assert.ok((await write(staff, room, 'planet-01')).success);
  }
  const late = await connect('qabob');
  await late.join(room.id);
  assert.equal((await read(late, room)).backgroundId, 'planet-01');
  const reset = await write(alice, room, 'default');
  await received(late, room, reset);
  const stored = await db.collection('rooms').findOne({ name: room.id });
  assert.equal(stored.appearance.backgroundId, 'default');
  assert.equal(stored.appearance.updatedBy, String((await db.collection('users').findOne({ username: 'qaalice' }))._id));
  assert.ok(stored.appearance.updatedAt instanceof Date);
  assert.equal(stored.settings.slowMode, 3);
  assert.equal(stored.createdBy, 'qaalice');
  assert.deepEqual(stored.moderators, []);
  assert.equal(await db.collection('moderationlogs').countDocuments({ roomName: room.id, action: 'chat_appearance' }), 6);
});

test('racing DM updates are ordered by the persisted revision', async () => {
  const results = await Promise.all([write(alice, dm, 'waves-01'), write(bob, dm, 'dark-01')]);
  assert.ok(results.every(result => result.success));
  const [earlier, later] = results.sort((a, b) => a.revision - b.revision);
  assert.equal(later.revision, earlier.revision + 1);
  for (const client of [alice, bob]) {
    const latest = await read(client, dm);
    assert.equal(latest.revision, later.revision);
    assert.equal(latest.backgroundId, later.backgroundId);
  }
  assert.ok((await write(bob, dm, 'default')).success);
});
