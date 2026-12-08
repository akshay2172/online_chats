require('ts-node/register/transpile-only');

require('reflect-metadata');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'moderation-test-secret';
const assert = require('node:assert/strict');
const { after, test } = require('node:test');
const { Types } = require('mongoose');
const redis = require('redis');
const createRedisClient = redis.createClient;
redis.createClient = () => ({
  isOpen: false,
  on() { return this; },
  connect() { return Promise.resolve(); },
});
const { ChatGatewayMessageHandlers } = require('../src/chat/gateway/chat.gateway-messages');
redis.createClient = createRedisClient;
const { ChatService } = require('../src/chat/chat.service');
const { ReportService } = require('../src/report/report.service');
const { SecurityLogger } = require('../src/utils/security-logger');

after(() => {
  const logger = SecurityLogger.getLogger();
  logger.close();
  for (const transport of logger.transports) transport.close?.();
});

test('muted users are rejected by the Socket.IO message handler', async () => {
  const gateway = Object.create(ChatGatewayMessageHandlers.prototype);
  let createdMessages = 0;
  gateway.chatService = {
    getRoomByName: async () => ({ name: 'lobby', isActive: true, type: 'public', members: [] }),
    isPlatformBanned: async () => false,
    isUserBanned: async () => false,
    isUserMuted: async () => true,
    getUsersInRoom: async () => [{ name: 'alice', socketId: 'socket-1' }],
    createMessage: async () => { createdMessages += 1; },
  };
  const events = [];
  const client = {
    id: 'socket-1',
    rooms: new Set(['lobby']),
    data: { user: { username: 'alice', type: 'access' } },
    handshake: { address: '127.0.0.1' },
    emit: (event, payload) => events.push({ event, payload }),
  };

  await gateway.handleMessage({ room: 'lobby', message: 'hello' }, client);

  assert.equal(createdMessages, 0);
  assert.equal(events.some(event =>
    event.event === 'error' && event.payload.status === 403,
  ), true);
});

test('normal users receive HTTP 403 when accessing the report dashboard', async () => {
  const service = Object.create(ReportService.prototype);
  service.userModel = {
    findOne: async () => ({ globalRole: 'user' }),
  };

  await assert.rejects(
    service.listReports('regular'),
    error => error.getStatus() === 403,
  );
});

test('only one moderator can resolve a report at a time', async () => {
  const reportId = new Types.ObjectId();
  const targetId = new Types.ObjectId();
  const state = {
    _id: reportId,
    reporterUserId: new Types.ObjectId(),
    reportedUserId: targetId,
    reporterUsername: 'reporter',
    reportedUsername: 'target',
    details: 'details',
    status: 'pending',
  };
  const cloneReport = () => ({ ...state });
  const queryResult = value => {
    const promise = Promise.resolve(value);
    return {
      then: promise.then.bind(promise),
      select: () => Promise.resolve(value),
    };
  };
  const reportModel = {
    findById: () => queryResult(cloneReport()),
    findOneAndUpdate: (filter, update) => {
      const requestedToken = update.$set?.processingToken;
      if (requestedToken) {
        const mayClaim = ['pending', 'under_review'].includes(state.status) &&
          !state.processingToken &&
          (!state.processingAction || state.processingAction === update.$set.processingAction);
        if (!mayClaim) return Promise.resolve(null);
      } else if (state.processingToken !== filter.processingToken) {
        return Promise.resolve(null);
      }

      Object.assign(state, update.$set || {});
      for (const field of Object.keys(update.$unset || {})) delete state[field];
      return Promise.resolve(cloneReport());
    },
    updateOne: async () => ({ matchedCount: 1 }),
  };
  const target = { _id: targetId, username: 'target', globalRole: 'user' };
  const service = Object.create(ReportService.prototype);
  service.reportModel = reportModel;
  service.userModel = {
    findOne: async () => ({ globalRole: 'admin' }),
    findById: async () => target,
  };
  service.moderationLogModel = { updateOne: async () => ({ upsertedCount: 1 }) };
  service.notificationService = {
    createPlatformModerationNotification: async () => ({ id: 'target-notification' }),
    createNotification: async () => ({ id: 'report-notification' }),
  };
  service.chatGateway = {
    emitNotificationToUser: async () => undefined,
    disconnectUserSockets: async () => undefined,
  };

  const outcomes = await Promise.allSettled([
    service.resolveReport('moderator-a', reportId.toString(), 'warn'),
    service.resolveReport('moderator-b', reportId.toString(), 'warn'),
  ]);

  assert.equal(outcomes.filter(outcome => outcome.status === 'fulfilled').length, 1);
  assert.equal(state.status, 'resolved');
});

test('platform warning records count toward warning eligibility', async () => {
  const service = Object.create(ChatService.prototype);
  let filter;
  service.moderationLogModel = {
    countDocuments: async query => {
      filter = query;
      return 1;
    },
  };

  assert.equal(await service.hasActiveWarnings('alice'), true);
  assert.deepEqual(filter.action, { $in: ['platform_warning', 'warn'] });
});
