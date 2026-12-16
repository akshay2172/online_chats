#!/usr/bin/env node
/**
 * Safe, repeatable message-counter backfill for the Badges & Achievements system.
 *
 * Usage:
 *   MONGODB_URI=mongodb://localhost:27017/db_user node scripts/backfill-user-stats.js
 *
 * Rules:
 * - Uses MongoDB aggregation; no message documents are loaded into Node memory.
 * - Counts every persisted user room/DM message, including soft-deleted messages
 *   (lifetime messages sent). Deleted messages never reduce lifetime counters.
 * - Separates room, direct and total message counts.
 * - Upserts user_stats counters only; it does NOT award historical badges.
 *   Badges are evaluated on later qualifying activity or by an authorized admin.
 * - Rerunning overwrites the same counters from the same source data, so it is
 *   idempotent. Other stats fields (dates, reactions, processed events) are kept.
 */
require('dotenv').config();
const mongoose = require('mongoose');

const DRY_RUN = process.argv.includes('--dry-run');
const isoTimestamp = new Date();

async function main() {
  const uri = process.env.MONGODB_URI || 'mongodb://localhost:27017/db_user';
  await mongoose.connect(uri);
  const db = mongoose.connection.db;

  const roomMessages = await db.collection('messages').aggregate([
    { $match: { sender: { $type: 'string', $not: /^Guest_/ }, messageType: { $nin: ['system'] } } },
    { $group: { _id: { sender: '$sender', room: '$room' }, count: { $sum: 1 } } },
  ]).toArray();

  const dmMessages = await db.collection('dmmessages').aggregate([
    { $match: { sender: { $type: 'string', $not: /^Guest_/ } } },
    { $group: { _id: '$sender', count: { $sum: 1 } } },
  ]).toArray();

  const rooms = await db.collection('rooms').find({}, { projection: { _id: 1, name: 1 } }).toArray();
  const roomIdByName = new Map(rooms.map(room => [room.name, String(room._id)]));

  const roomCreatedRows = await db.collection('rooms').aggregate([
    { $match: { createdBy: { $type: 'string', $not: /^Guest_/ } } },
    { $group: { _id: '$createdBy', count: { $sum: 1 } } },
  ]).toArray();

  const users = await db.collection('users').find(
    {},
    { projection: { _id: 1, username: 1 } },
  ).toArray();
  const userIdByUsername = new Map(users.map(user => [user.username, user._id]));

  const perUser = new Map();
  const ensure = (username) => {
    if (!perUser.has(username)) {
      perUser.set(username, {
        userId: userIdByUsername.get(username),
        roomMessages: 0,
        directMessages: 0,
        roomMessageCounts: {},
        totalRoomsCreated: 0,
      });
    }
    return perUser.get(username);
  };

  for (const row of roomMessages) {
    const username = row._id.sender;
    if (!userIdByUsername.has(username)) continue;
    const entry = ensure(username);
    entry.roomMessages += row.count;
    const roomId = roomIdByName.get(row._id.room);
    if (roomId) {
      entry.roomMessageCounts[roomId] = (entry.roomMessageCounts[roomId] || 0) + row.count;
    }
  }
  for (const row of dmMessages) {
    if (!userIdByUsername.has(row._id)) continue;
    ensure(row._id).directMessages += row.count;
  }
  for (const row of roomCreatedRows) {
    if (!userIdByUsername.has(row._id)) continue;
    ensure(row._id).totalRoomsCreated += row.count;
  }

  let updated = 0;
  for (const [username, entry] of perUser) {
    if (!entry.userId) continue;
    const totalMessagesSent = entry.roomMessages + entry.directMessages;
    if (DRY_RUN) {
      updated += 1;
      continue;
    }
    await db.collection('user_stats').updateOne(
      { userId: entry.userId },
      {
        $set: {
          userId: entry.userId,
          totalMessagesSent,
          roomMessagesSent: entry.roomMessages,
          directMessagesSent: entry.directMessages,
          roomMessageCounts: entry.roomMessageCounts,
          totalRoomsCreated: entry.totalRoomsCreated,
          updatedAt: isoTimestamp,
        },
        $setOnInsert: {
          totalReactionsReceived: 0,
          funnyReactionsReceived: 0,
          activeDates: [],
          lateNightDates: [],
          interactedUsers: [],
          currentDate: '',
          dailyMessageCount: 0,
          maxDailyMessages: 0,
          processedEventIds: [],
          createdAt: isoTimestamp,
        },
      },
      { upsert: true },
    );
    updated += 1;
  }

  console.log(JSON.stringify({
    dryRun: DRY_RUN,
    usersWithActivity: updated,
    roomMessageRows: roomMessages.length,
    directMessageRows: dmMessages.length,
    roomCreatedRows: roomCreatedRows.length,
    badgesAwarded: 0,
  }, null, 2));
}

main()
  .catch(error => {
    console.error('Backfill failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect().catch(() => undefined);
  });
