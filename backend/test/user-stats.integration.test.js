const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { randomUUID } = require('node:crypto');

test('replayed messages earn activity credit once on Mongoose 9', {
  skip: !process.env.APPEAL_TEST_MONGO_URI,
}, async t => {
  require('reflect-metadata');
  require('ts-node/register/transpile-only');
  const { UserStatsService } = require('../src/user-stats/user-stats.service');
  const dbName = 'stats_test_' + randomUUID().replaceAll('-', '');
  const db = await mongoose.createConnection(process.env.APPEAL_TEST_MONGO_URI, { dbName }).asPromise();
  t.after(async () => {
    try { if (db.name === dbName) await db.dropDatabase(); }
    finally { await db.close(); }
  });
  const model = (name, file) => db.model(name, require('../src/schemas/' + file + '.schema')[name + 'Schema']);
  const User = model('User', 'user');
  const Stats = model('UserStats', 'user-stats');
  const Event = model('ActivityEvent', 'activity-event');
  await Promise.all([Event.init(), Stats.init()]);
  const service = new UserStatsService(Event, Stats, User);
  const username = randomUUID().slice(0, 8);
  const { insertedId: userId } = await User.collection.insertOne({ username });
  const input = { messageId: randomUUID(), username, scope: 'room', roomId: 'abc' };
  await service.recordMessage(input);
  await service.recordMessage(input);
  await service.recordMessage({ messageId: randomUUID(), username, scope: 'dm' });
  const stats = await Stats.findOne({ userId }).lean();
  assert.equal(stats.totalMessagesSent, 2);
  assert.equal(stats.roomMessagesSent, 1);
  assert.equal(stats.directMessagesSent, 1);
  assert.equal(stats.roomMessageCounts.abc, 1);
  assert.equal(await Event.countDocuments({ userId, status: 'processed' }), 2);
});
