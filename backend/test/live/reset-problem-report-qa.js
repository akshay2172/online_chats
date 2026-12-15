// Clear QA-only problem report fixtures and their Redis rate limit buckets.
const mongoose = require('mongoose');
const { createClient } = require('redis');
const { MONGO } = require('./helpers');

const usernames = ['qaalice', 'qabob', 'qacarol', 'qadave', 'qaerin', 'qafrank', 'qatina', process.env.OWNER_ID || 'chatroom345'];

async function main() {
  await mongoose.connect(MONGO);
  const db = mongoose.connection.db;
  await db.collection('problemreports').deleteMany({ reporterUsername: { $in: usernames } });
  await db.collection('notifications').deleteMany({
    recipientUsername: { $in: usernames },
    type: 'problem_report_update',
  });
  await mongoose.disconnect();

  const redis = createClient({ url: process.env.REDIS_URL || 'redis://localhost:6379' });
  await redis.connect();
  const keys = await redis.keys('problem-report:limit:*');
  if (keys.length) await redis.del(keys);
  await redis.quit();
  console.log('QA problem reports cleared.');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
