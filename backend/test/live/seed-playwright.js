// Prepare isolated QA users and the General room for the Playwright browser suite.
// Run only against the dedicated CI database (db_user_qa), never production.
const mongoose = require('mongoose');
const { MONGO, HttpClient, LiveSocket, signup, login } = require('./helpers');

const PASSWORD = process.env.E2E_TEST_PASSWORD || 'Passw0rd!2345';
const OWNER = process.env.OWNER_ID || 'chatroom345';
const USERS = [
  { username: 'qaalice', email: 'qaalice@qa.test' },
  { username: 'qabob', email: 'qabob@qa.test' },
  { username: OWNER, email: `${OWNER}@qa.test` },
];

async function ensureUser(user) {
  const client = new HttpClient();
  let result = await login(client, user.email, PASSWORD);
  if (![200, 201].includes(result.status)) {
    const created = await signup(client, user.username, user.email, PASSWORD);
    if (![201, 400, 409].includes(created.status)) {
      throw new Error(`Could not create QA user ${user.username}: ${created.status} ${JSON.stringify(created.data)}`);
    }
    result = await login(client, user.email, PASSWORD);
  }
  if (![200, 201].includes(result.status) || !client.cookies.accessToken) {
    throw new Error(`Could not log in QA user ${user.username}: ${result.status} ${JSON.stringify(result.data)}`);
  }
  return client;
}

async function main() {
  await mongoose.connect(MONGO);
  const db = mongoose.connection.db;
  const clients = {};
  for (const user of USERS) {
    clients[user.username] = await ensureUser(user);
    if (user.username !== OWNER) {
      await db.collection('users').updateOne(
        { username: user.username },
        { $set: { isVerified: true } },
      );
    }
  }

  const existingGeneral = await db.collection('rooms').findOne({ name: /^general$/i });
  if (!existingGeneral) {
    const ownerSocket = await LiveSocket.connect(clients[OWNER].cookies.accessToken);
    try {
      const ack = await ownerSocket.emitAck('createRoom', { name: 'general', type: 'public' });
      if (!ack || ack.success !== true) {
        throw new Error(`Could not create General room: ${JSON.stringify(ack)}`);
      }
    } finally {
      ownerSocket.disconnect();
    }
  }
  console.log('Playwright QA users and General room are ready.');
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });
