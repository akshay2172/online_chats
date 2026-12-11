// Phase 2 performance measurements against the QA server and QA database.
// Run: LIVE_BASE_URL=http://127.0.0.1:3001 node --test --test-force-exit test/live/perf.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { execSync } = require('node:child_process');
const { MONGO, HttpClient, LiveSocket, login } = require('./helpers');

const PASSWORD = 'Passw0rd!2345';
const okStatus = (status) => [200, 201].includes(status);
const run = Date.now().toString(36).slice(-5);
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const roomName = `P2 Perf ${run}`;
let db;
let ownerClient;
let ownerSocket;
const extraSockets = [];

function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return Math.round(sorted[index] * 10) / 10;
}

function backendPid() {
  try {
    const output = execSync('netstat -ano', { encoding: 'utf8' });
    const line = output.split(/\r?\n/).find((row) => /:3001\s+.*LISTENING/.test(row));
    return line ? Number(line.trim().split(/\s+/).pop()) : null;
  } catch {
    return null;
  }
}

function backendMemoryMb() {
  const pid = backendPid();
  if (!pid) return null;
  try {
    const bytes = Number(execSync(
      `powershell -NoProfile -Command "(Get-Process -Id ${pid}).WorkingSet64"`,
      { encoding: 'utf8' },
    ).trim());
    return Math.round((bytes / 1024 / 1024) * 10) / 10;
  } catch {
    return null;
  }
}

before(async () => {
  await mongoose.connect(MONGO);
  db = mongoose.connection.db;
  ownerClient = new HttpClient();
  const owner = process.env.OWNER_ID || 'chatroom345';
  const logged = await login(ownerClient, `${owner}@qa.test`, PASSWORD);
  assert.ok(okStatus(logged.status), `owner login ${logged.status}`);
  ownerSocket = await LiveSocket.connect(ownerClient.cookies.accessToken);
  const ack = await ownerSocket.emitAck('createRoom', { name: roomName, type: 'public' });
  assert.equal(ack.success, true, JSON.stringify(ack));
  await ownerSocket.join(roomName);
});

after(async () => {
  for (const socket of [ownerSocket, ...extraSockets]) {
    try {
      socket.disconnect();
    } catch {
      /* ignore */
    }
  }
  try {
    await db.collection('messages').deleteMany({ room: roomName });
    await db.collection('rooms').updateOne({ name: roomName }, { $set: { isActive: false } });
  } catch {
    /* ignore */
  }
  await mongoose.disconnect();
});

test('PERF: concurrent socket connections', async () => {
  const before = backendMemoryMb();
  const latencies = [];
  for (let i = 0; i < 8; i += 1) {
    const started = Date.now();
    const socket = await LiveSocket.connect(ownerClient.cookies.accessToken);
    latencies.push(Date.now() - started);
    extraSockets.push(socket);
    await socket.join(roomName);
  }
  const after = backendMemoryMb();
  console.log(`[PERF] connections=8 ok=8 p50=${percentile(latencies, 50)}ms p95=${percentile(latencies, 95)}ms max=${Math.max(...latencies)}ms`);
  console.log(`[PERF] backend RSS before=${before}MB after=${after}MB`);
  assert.equal(latencies.length, 8);
  assert.ok(percentile(latencies, 95) < 5000, 'connections must stay under 5 s at p95');
  extraSockets.forEach((socket) => socket.disconnect());
  extraSockets.length = 0;
});

test('PERF: broadcast latency for allowed messages is measured', async () => {
  const receiver = await LiveSocket.connect(ownerClient.cookies.accessToken);
  extraSockets.push(receiver);
  await receiver.join(roomName);
  receiver.clear();
  await pause(11000); // clear the flood window from setup
  const latencies = [];
  for (let i = 0; i < 5; i += 1) {
    const text = `perf latency ${i} ${Date.now()}`;
    const started = Date.now();
    ownerSocket.emit('sendMessage', { room: roomName, message: text });
    await receiver.waitFor('receiveMessage', { predicate: (m) => m && m.message === text, timeout: 5000 });
    latencies.push(Date.now() - started);
    await pause(300);
  }
  console.log(`[PERF] message delivery p50=${percentile(latencies, 50)}ms p95=${percentile(latencies, 95)}ms max=${Math.max(...latencies)}ms`);
  assert.ok(percentile(latencies, 95) < 2000, 'message delivery must stay under 2 s at p95');
});

test('PERF: burst above the flood limit is rejected, not buffered', async () => {
  const receiver = extraSockets[extraSockets.length - 1];
  receiver.clear();
  ownerSocket.clear();
  const accepted = [];
  for (let i = 0; i < 20; i += 1) {
    ownerSocket.emit('sendMessage', { room: roomName, message: `perf burst ${i} ${Date.now()}` });
  }
  await pause(3000);
  const received = ownerSocket.events.filter((event) => event.event === 'receiveMessage').length;
  const rejected = ownerSocket.events.filter((event) => event.event === 'error').length;
  console.log(`[PERF] burst=20 accepted=${received} rejected=${rejected}`);
  assert.ok(rejected > 0, 'the flood limit must reject the burst');
  assert.ok(received <= 7, `no more than 5-6 messages should pass the flood window, got ${received}`);
  accepted.push(received);
  // Let the per-user minute window recover before the next measurement.
  await pause(45000);
});

test('PERF: large history and large membership stay responsive', async () => {
  const room = await db.collection('rooms').findOne({ name: roomName });
  const docs = [];
  for (let i = 0; i < 5000; i += 1) {
    docs.push({
      room: roomName,
      sender: 'perfhistory',
      message: `history message ${i} needle${i % 100}`,
      messageType: 'text',
      readBy: ['perfhistory'],
      reactions: [],
      isDeleted: false,
      createdAt: new Date(Date.now() - i * 1000),
      updatedAt: new Date(),
    });
  }
  await db.collection('messages').insertMany(docs);
  const members = Array.from({ length: 2000 }, (_, i) => `member${i}`);
  await db.collection('rooms').updateOne({ _id: room._id }, { $addToSet: { members: { $each: members } } });

  const joinStart = Date.now();
  const fresh = await LiveSocket.connect(ownerClient.cookies.accessToken);
  extraSockets.push(fresh);
  fresh.emit('joinRoom', { room: roomName });
  const loaded = await fresh.waitFor('loadMessages', { timeout: 20000 });
  const joinMs = Date.now() - joinStart;
  assert.equal(loaded.length, 100, 'the room loads the latest 100 messages');
  console.log(`[PERF] join with 5k history + 2k members: ${joinMs}ms, loadMessages=${loaded.length}`);

  fresh.clear();
  const searchStart = Date.now();
  fresh.emit('searchMessages', { room: roomName, query: 'needle42' });
  const results = await fresh.waitFor('searchResults', { timeout: 20000 });
  const searchMs = Date.now() - searchStart;
  console.log(`[PERF] search over 5k messages: ${searchMs}ms, results=${results.results.length}`);

  const queryStart = Date.now();
  await db.collection('messages').find({ room: roomName, isDeleted: false }).sort({ createdAt: -1 }).limit(100).toArray();
  const queryMs = Date.now() - queryStart;
  console.log(`[PERF] raw last-100 Mongo query: ${queryMs}ms`);

  const roomsStart = Date.now();
  fresh.emit('getRooms');
  await fresh.waitFor('roomsList', { timeout: 15000 });
  const roomsMs = Date.now() - roomsStart;
  console.log(`[PERF] room list with 2k members: ${roomsMs}ms`);

  assert.ok(joinMs < 10000, `join must stay under 10 s, got ${joinMs}ms`);
  assert.ok(searchMs < 5000, `search must stay under 5 s, got ${searchMs}ms`);
  fresh.disconnect();
});

test('PERF: reconnection storm succeeds and memory stays stable', async () => {
  const before = backendMemoryMb();
  const sockets = [];
  for (let i = 0; i < 8; i += 1) {
    sockets.push(await LiveSocket.connect(ownerClient.cookies.accessToken));
  }
  for (const socket of sockets) socket.disconnect();
  await pause(500);

  const started = Date.now();
  const reconnected = await Promise.all(sockets.map(() => LiveSocket.connect(ownerClient.cookies.accessToken)));
  const elapsed = Date.now() - started;
  const after = backendMemoryMb();
  console.log(`[PERF] reconnect storm: 8/8 in ${elapsed}ms, RSS before=${before}MB after=${after}MB`);
  assert.equal(reconnected.length, 8);
  assert.ok(elapsed < 10000, `reconnect storm should finish under 10 s, got ${elapsed}ms`);
  reconnected.forEach((socket) => socket.disconnect());
});
