require('ts-node/register/transpile-only');

require('reflect-metadata');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'guest-moderation-test-secret';
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { test } = require('node:test');
const { ChatService } = require('../src/chat/chat.service');
const { ChatGatewayModerationHandlers } = require('../src/chat/gateway/chat.gateway-moderation');
const { ChatGatewayProfileHandlers } = require('../src/chat/gateway/chat.gateway-profiles');
const { SecurityLogger } = require('../src/utils/security-logger');

function makeMemoryRedis() {
  const strings = new Map();
  const hashes = new Map();
  const sets = new Map();
  return {
    strings,
    async get(key) { return strings.has(key) ? strings.get(key) : null; },
    async set(key, value, options = {}) {
      strings.set(key, value);
      if (options.EX) strings.set(`${key}:ttl`, options.EX);
      return 'OK';
    },
    async del(key) { strings.delete(key); return 1; },
    async incr(key) {
      const next = Number(strings.get(key) || 0) + 1;
      strings.set(key, String(next));
      return next;
    },
    async expire() { return 1; },
    async hSet(key, field, value) {
      if (!hashes.has(key)) hashes.set(key, new Map());
      hashes.get(key).set(field, value);
      return 1;
    },
    async hGet(key, field) {
      return hashes.get(key)?.get(field) ?? null;
    },
    async hGetAll(key) {
      return Object.fromEntries(hashes.get(key) || new Map());
    },
    async hDel(key, field) {
      return hashes.get(key)?.delete(field) ? 1 : 0;
    },
    async sAdd(key, value) {
      if (!sets.has(key)) sets.set(key, new Set());
      sets.get(key).add(value);
      return 1;
    },
    async sRem(key, value) {
      return sets.get(key)?.delete(value) ? 1 : 0;
    },
    async sCard(key) { return sets.get(key)?.size || 0; },
    async keys(pattern) {
      const prefix = pattern.replace('*', '');
      return Array.from(new Set([...hashes.keys(), ...strings.keys()]))
        .filter(key => key.startsWith(prefix));
    },
  };
}

function makeGatewayBase(overrides = {}) {
  const events = [];
  const state = {
    addedUsers: [],
    removed: [],
    logs: [],
    mutes: [],
    bans: [],
    platformBans: [],
    kicked: [],
    leftRooms: [],
  };
  const logger = SecurityLogger.getLogger();
  const gateway = Object.create(ChatGatewayModerationHandlers.prototype);
  const presence = [
    { name: 'moderator', socketId: 'mod-socket', role: 'moderator', identityType: 'registered' },
    { name: 'Guest_visitor', guestId: 'guest-1', socketId: 'guest-socket', identityType: 'guest' },
  ];
  const room = {
    _id: { toString: () => 'room-object-id' },
    name: 'lobby',
    isActive: true,
    type: 'public',
    createdBy: 'owner',
    members: ['moderator'],
    moderators: ['moderator'],
  };
  gateway.chatService = {
    getRoomByName: async () => room,
    isPlatformBanned: async () => false,
    isGuestPlatformBanned: async () => false,
    isUserBanned: async () => false,
    isUserMuted: async () => false,
    getUserById: async () => ({ username: 'moderator', globalRole: 'user' }),
    getUsersInRoom: async () => presence,
    getUserHierarchyWeight: async (username) => username === 'moderator' ? 20 : 0,
    removeUserFromRoom: async (r, id) => { state.removed.push([r, id]); return []; },
    addUserToRoom: async (_r, user) => { state.addedUsers.push(user); },
    updateGuestProfile: async () => {},
    resolveGuestTarget: async ({ guestId, username }) => {
      if (guestId && guestId !== 'guest-1') return null;
      if (!guestId && username && username !== 'Guest_visitor') return null;
      return {
        guestId: 'guest-1',
        username: 'Guest_visitor',
        displayName: 'Guest_visitor',
        ipHash: 'ip-hash',
        fingerprint: 'fingerprint',
      };
    },
    banUserFromRoom: async (...args) => {
      state.bans.push(args);
      return { _id: { toString: () => 'ban-record-1' }, expiresAt: new Date(Date.now() + 60000) };
    },
    banGuestPlatform: async (...args) => {
      state.platformBans.push(args);
      return { _id: { toString: () => 'platform-ban-1' }, expiresAt: new Date(Date.now() + 60000) };
    },
    muteUser: async (...args) => {
      state.mutes.push(args);
      return { id: 'mute-record-1', expiresAt: new Date(Date.now() + 60000) };
    },
    unmuteUser: async () => {},
    unbanUserFromRoom: async () => {},
    logModerationAction: async (...args) => { state.logs.push(args); },
    updateUserStatus: async () => {},
    getUsersInRoomWithRoles: async () => [],
    ...overrides.chatService,
  };
  gateway.moderationPermissionService = {
    canKick: async () => ({ allowed: true }),
    canBan: async () => ({ allowed: true }),
    canMute: async () => ({ allowed: true }),
    canUnmute: async () => ({ allowed: true, recordReason: 'spam', relatedRecordId: 'mute-record-1' }),
    canUnban: async () => ({ allowed: true, relatedRecordId: 'ban-record-1' }),
    ...overrides.permissions,
  };
  gateway.notificationService = {
    createKickedNotification: async () => {},
    createBannedNotification: async () => {},
    createMutedNotification: async () => {},
    createUnmutedNotification: async () => {},
    createUnbannedNotification: async () => ({ toObject: () => ({}) }),
    createPlatformBannedNotification: async () => {},
  };
  gateway.server = {
    to: (target) => ({
      emit: (event, payload) => events.push({ target, event, payload }),
      socketsLeave: async (r) => { state.leftRooms.push([target, r]); },
    }),
    in: (target) => ({
      socketsLeave: async (r) => { state.leftRooms.push([target, r]); },
    }),
    sockets: {
      sockets: new Map([
        ['guest-socket', {
          data: { user: { type: 'guest', guestId: 'guest-1', username: 'Guest_visitor' } },
          disconnect: (force) => events.push({ event: 'disconnected', payload: { force } }),
        }],
      ]),
    },
  };
  gateway.logger = logger;
  return { gateway, events, state, presence, room };
}

function makeClient(user = { username: 'moderator', type: 'access', userId: 'mod-id' }, socketId = 'mod-socket') {
  const events = [];
  return {
    id: socketId,
    rooms: new Set(['lobby']),
    handshake: { address: '127.0.0.1', headers: {} },
    data: { user },
    emit: (event, payload) => events.push({ event, payload }),
    events,
  };
}

// 1. Moderator opens a guest profile.
test('moderator opens a guest profile through the unified profile lookup', async () => {
  const gateway = Object.create(ChatGatewayProfileHandlers.prototype);
  gateway.chatService = {
    getUserFullProfile: async () => null,
    getGuestFullProfile: async ({ guestId, username }) => ({
      identityType: 'guest',
      isGuest: true,
      guestId,
      username,
      displayName: username,
      avatar: null,
      status: 'online',
      currentRoom: 'lobby',
      guestLabel: 'Guest',
      availableModerationActions: ['kick', 'mute', 'ban'],
    }),
  };
  const events = [];
  const client = {
    data: { user: { type: 'access', username: 'moderator' } },
    emit: (event, payload) => events.push({ event, payload }),
  };

  await gateway.handleGetUserProfile({ username: 'Guest_visitor', guestId: 'guest-1' }, client);

  const profileEvent = events.find(event => event.event === 'userProfileData');
  assert.ok(profileEvent, 'profile data must be emitted');
  assert.equal(profileEvent.payload.identityType, 'guest');
  assert.equal(profileEvent.payload.guestId, 'guest-1');
  assert.equal(profileEvent.payload.currentRoom, 'lobby');
  assert.equal(profileEvent.payload.guestLabel, 'Guest');
  assert.ok(profileEvent.payload.availableModerationActions.includes('kick'));
  assert.equal(events.some(event => event.event === 'userProfileError'), false);
});

test('guest profile record never exposes secret session fields', async () => {
  const service = Object.create(ChatService.prototype);
  const guest = {
    guestId: 'guest-1',
    username: 'Guest_visitor',
    displayName: 'Guest_visitor',
    currentRoom: 'lobby',
    online: true,
    createdAt: new Date().toISOString(),
    lastSeenAt: new Date().toISOString(),
    ipHash: 'secret-ip-hash',
    fingerprint: 'secret-fingerprint',
  };
  service.getGuestProfileRecord = async () => guest;
  service.getGuestSession = async () => ({
    guestId: 'guest-1', username: 'Guest_visitor', tokenHash: 'secret-token-hash',
    createdAt: guest.createdAt, lastSeenAt: guest.lastSeenAt,
  });
  service.getUsersInRoom = async () => [{ name: 'Guest_visitor', guestId: 'guest-1', avatar: '/uploads/a.png', country: 'India', gender: 'other' }];
  service.getGuestModerationActions = async () => ['kick', 'mute', 'ban'];

  const profile = await service.getGuestFullProfile({ guestId: 'guest-1', viewerUsername: 'moderator' });

  assert.equal(profile.identityType, 'guest');
  assert.equal(profile.status, 'online');
  assert.equal(profile.country, 'India');
  assert.equal('tokenHash' in profile, false);
  assert.equal('ipHash' in profile, false);
  assert.equal('fingerprint' in profile, false);
});

// 2. Guest identity stability and spoofing resistance.
test('guest session keeps its server-issued identity when the guest changes the username', async () => {
  const redis = makeMemoryRedis();
  const service = Object.create(ChatService.prototype);
  service.redisService = { getClient: () => redis };
  service.isGuestPlatformBanned = async () => false;
  const token = 'guest-secret-token';
  const session = {
    guestId: 'guest-1',
    tokenHash: crypto.createHash('sha256').update(token).digest('hex'),
    username: 'Guest_visitor',
    displayName: 'Guest_visitor',
    createdAt: new Date().toISOString(),
    lastSeenAt: new Date().toISOString(),
    ipHash: 'ip-hash',
    fingerprint: 'fingerprint',
  };
  await redis.set(`guest:session:${session.guestId}`, JSON.stringify(session));
  await redis.hSet('guest:profiles', session.guestId, JSON.stringify({
    guestId: session.guestId, username: session.username, displayName: session.displayName,
    online: true, createdAt: session.createdAt, lastSeenAt: session.lastSeenAt,
    ipHash: session.ipHash, fingerprint: session.fingerprint,
  }));

  const resolved = await service.resolveGuestSession({
    guestId: 'guest-1',
    guestToken: token,
    requestedUsername: 'NewName',
    ip: '127.0.0.1',
    userAgent: 'test',
    room: 'lobby',
  });
  assert.equal(resolved.ok, true);
  assert.equal(resolved.guestId, 'guest-1');
  assert.equal(resolved.username, 'Guest_visitor', 'the username change must not create a new moderation identity');
  assert.equal(resolved.guestToken, undefined, 'existing session token is not re-issued');

  const spoofed = await service.resolveGuestSession({
    guestId: 'guest-1',
    guestToken: 'wrong-token',
    requestedUsername: 'NewName',
    ip: '127.0.0.1',
    userAgent: 'test',
    room: 'lobby',
  });
  assert.equal(spoofed.ok, false);
  assert.match(spoofed.error, /invalid guest session/i);
});

// 3. Moderator mutes a guest, backend enforcement uses guest ID.
test('moderator mutes a guest and the mute is enforced by guest ID', async () => {
  const { gateway, events, state } = makeGatewayBase();
  const client = makeClient();

  await gateway.handleMuteUser({
    room: 'lobby',
    username: 'Guest_visitor',
    guestId: 'guest-1',
    duration: 5,
    reason: 'spam',
  }, client);

  assert.equal(state.mutes.length, 1);
  assert.equal(state.mutes[0][1], 'Guest_visitor');
  assert.equal(state.mutes[0][5], 'guest-1');
  const log = state.logs.find(entry => entry[0] === 'mute');
  assert.ok(log);
  assert.equal(log[7].targetType, 'guest');
  assert.equal(log[7].targetId, 'guest-1');
  assert.equal(log[7].targetUsername, 'Guest_visitor');
  assert.equal(log[7].roomId, 'room-object-id');
  assert.ok(client.events.some(event => event.event === 'moderationSuccess'));

  const muteService = Object.create(ChatService.prototype);
  muteService.roomModel = {
    findOne: async () => ({
      name: 'lobby',
      mutes: {
        Guest_visitor: { guestId: 'guest-1', mutedBy: 'moderator', reason: 'spam', mutedAt: new Date(), durationMinutes: 5 },
      },
    }),
  };
  assert.equal(await muteService.isUserMuted('lobby', 'Guest_new_name', 'guest-1'), true);

  const enforcingGateway = Object.create(ChatGatewayModerationHandlers.prototype);
  enforcingGateway.chatService = {
    getRoomByName: async () => ({ name: 'lobby', isActive: true, type: 'public', members: [] }),
    isPlatformBanned: async () => false,
    isGuestPlatformBanned: async () => false,
    isUserBanned: async () => false,
    isUserMuted: async (_room, _username, guestId) => guestId === 'guest-1',
    getUsersInRoom: async () => [{ name: 'Guest_new_name', guestId: 'guest-1', socketId: 'guest-socket' }],
  };
  const guestClient = makeClient({ username: 'Guest_new_name', type: 'guest', userId: '', guestId: 'guest-1' }, 'guest-socket');
  assert.equal(
    await enforcingGateway.authorizeRoomAccess(guestClient, 'lobby', { requireWritable: true }),
    null,
    'a muted guest must not be allowed to write in the room',
  );
});

// 4. Moderator kicks a guest.
test('moderator kicks a guest from the current room and logs the guest target', async () => {
  const { gateway, events, state } = makeGatewayBase();
  const client = makeClient();

  await gateway.handleKickUser({ room: 'lobby', username: 'Guest_visitor', guestId: 'guest-1' }, client);

  assert.ok(state.removed.some(([, id]) => id === 'guest-socket'));
  const targetsSocket = (target) => Array.isArray(target) ? target.includes('guest-socket') : target === 'guest-socket';
  assert.ok(events.some(event => event.event === 'userKicked' && targetsSocket(event.target)));
  assert.ok(events.some(event => event.event === 'userKicked' && event.target === 'lobby'));
  const log = state.logs.find(entry => entry[0] === 'kick');
  assert.ok(log);
  assert.equal(log[7].targetType, 'guest');
  assert.equal(log[7].targetId, 'guest-1');
});

// 5. Room ban persists and banned guest reconnect is rejected.
test('room ban persists guest identity and blocks the guest reconnect', async () => {
  const { gateway, client: _unused, state } = makeGatewayBase();
  const client = makeClient();
  await gateway.handleBanUser({
    room: 'lobby',
    username: 'Guest_visitor',
    guestId: 'guest-1',
    reason: 'abuse',
    duration: 60,
  }, client);
  assert.equal(state.bans.length, 1);
  assert.equal(state.bans[0][5].targetType, 'guest');
  assert.equal(state.bans[0][5].targetId, 'guest-1');
  assert.equal(state.bans[0][5].targetUsername, 'Guest_visitor');

  const banService = Object.create(ChatService.prototype);
  let capturedFilter;
  banService.roomBanModel = {
    findOne: async (filter) => { capturedFilter = filter; return { targetId: 'guest-1' }; },
    updateMany: async () => ({ modifiedCount: 0 }),
  };
  banService.roomModel = { findOne: async () => null };
  assert.equal(await banService.isUserBanned('lobby', 'Guest_changed_name', 'guest-1'), true);
  const identity = capturedFilter.$and[0].$or;
  assert.ok(identity.some(clause => clause.targetId === 'guest-1'));

  const events = [];
  const reconnectGateway = Object.create(ChatGatewayModerationHandlers.prototype);
  reconnectGateway.chatService = {
    resolveGuestSession: async () => ({ ok: true, guestId: 'guest-1', username: 'Guest_visitor', isNew: false }),
    getRoomByName: async () => ({ name: 'general', isActive: true, type: 'public', members: [] }),
    isPlatformBanned: async () => false,
    isGuestPlatformBanned: async () => false,
    isUserBanned: async (_room, _username, guestId) => guestId === 'guest-1',
    addUserToRoom: async () => { throw new Error('banned guest must not be added'); },
  };
  reconnectGateway.server = { in: () => ({ fetchSockets: async () => [] }), to: () => ({ emit: () => {} }) };
  const guestClient = {
    id: 'guest-socket-2',
    rooms: new Set(),
    handshake: { address: '127.0.0.1', headers: {} },
    data: { user: { type: 'guest', userId: '', username: null } },
    join: () => {},
    emit: (event, payload) => events.push({ event, payload }),
  };
  await reconnectGateway.handleJoinRoom({
    room: 'general',
    username: 'Guest_visitor',
    guestId: 'guest-1',
    guestToken: 'token',
  }, guestClient);
  assert.ok(events.some(event => event.event === 'error' && /banned from this room/i.test(event.payload.message)));
  assert.equal(guestClient.rooms.size, 0);
});

// 7. Unauthorized room moderator cannot platform-ban; guest cannot moderate.
test('room moderator cannot platform-ban a guest and guests cannot perform moderation', async () => {
  const { gateway, events, state } = makeGatewayBase({
    chatService: {
      isOwner: () => false,
      isGlobalModOrAdmin: async (username) => username === 'global-mod',
    },
  });
  const roomMod = makeClient({ username: 'moderator', type: 'access', userId: 'mod-id' });

  await gateway.handlePlatformBan({ username: 'Guest_visitor', guestId: 'guest-1', reason: 'abuse' }, roomMod);
  assert.equal(state.platformBans.length, 0);
  assert.ok(roomMod.events.some(event => event.event === 'error' && /only global moderators and admins/i.test(event.payload.message)));

  const guestClient = makeClient({ username: 'Guest_visitor', type: 'guest', userId: '', guestId: 'guest-1' }, 'guest-socket');
  const guestEvents = guestClient.events;
  await gateway.handleKickUser({ room: 'lobby', username: 'Guest_other' }, guestClient);
  await gateway.handleMuteUser({ room: 'lobby', username: 'Guest_other', duration: 5, reason: 'spam' }, guestClient);
  assert.ok(guestEvents.some(event => event.event === 'error' && /guests cannot perform moderation actions/i.test(event.payload.message)));
  assert.equal(state.kicked.length, 0);
});

// 8. Global moderator performs permitted guest platform ban.
test('global moderator can platform-ban a guest and the session sockets disconnect', async () => {
  const { gateway, events, state } = makeGatewayBase({
    chatService: {
      isOwner: () => false,
      isGlobalModOrAdmin: async (username) => username === 'global-mod',
    },
  });
  const globalMod = makeClient({ username: 'global-mod', type: 'access', userId: 'gm-id' }, 'gm-socket');

  await gateway.handlePlatformBan({
    username: 'Guest_visitor',
    guestId: 'guest-1',
    reason: 'severe abuse',
    duration: 0,
  }, globalMod);

  assert.equal(state.platformBans.length, 1);
  assert.equal(state.platformBans[0][0].guestId, 'guest-1');
  const log = state.logs.find(entry => entry[0] === 'platform_ban');
  assert.ok(log);
  assert.equal(log[7].targetType, 'guest');
  assert.equal(log[7].targetId, 'guest-1');
  assert.ok(events.some(event => event.event === 'disconnected'));
  assert.ok(globalMod.events.some(event => event.event === 'platformBanSuccess'));
  assert.ok(globalMod.events.some(event => event.event === 'moderationSuccess'));
});

// 9. Moderation records remain after guest disconnection.
test('guest moderation records remain accessible after the guest disconnects', async () => {
  const service = Object.create(ChatService.prototype);
  const records = [];
  service.moderationLogModel = {
    create: async (doc) => { records.push(doc); return doc; },
  };
  service.getModerationActorRole = async () => 'moderator';

  await service.logModerationAction(
    'ban',
    'moderator',
    'Guest_visitor',
    'lobby',
    'spam',
    'ban-record-1',
    'room',
    {
      targetType: 'guest',
      targetId: 'guest-1',
      targetUsername: 'Guest_visitor',
      roomId: 'room-object-id',
      expiresAt: new Date(Date.now() + 60000),
    },
  );

  // The guest disconnects: presence is gone, but the log record stays queryable by guest ID.
  const stored = records.filter(doc => doc.targetId === 'guest-1');
  assert.equal(stored.length, 1);
  assert.equal(stored[0].targetType, 'guest');
  assert.equal(stored[0].targetUsername, 'Guest_visitor');
  assert.equal(stored[0].roomId, 'room-object-id');
  assert.ok(stored[0].expiresAt instanceof Date);
});

// 10. Registered-user moderation keeps working.
test('registered-user moderation still uses the registered target path', async () => {
  const { gateway, state } = makeGatewayBase({
    chatService: {
      resolveGuestTarget: async () => null,
      getUsersInRoom: async () => [
        { name: 'moderator', socketId: 'mod-socket', role: 'moderator' },
        { name: 'regular-user', socketId: 'regular-socket', identityType: 'registered' },
      ],
    },
    permissions: {
      canKick: async () => ({ allowed: true }),
    },
  });
  const client = makeClient();

  await gateway.handleKickUser({ room: 'lobby', username: 'regular-user' }, client);

  assert.ok(state.removed.some(([, id]) => id === 'regular-user'));
  const log = state.logs.find(entry => entry[0] === 'kick');
  assert.ok(log);
  assert.equal(log[2], 'regular-user');
  assert.equal(log[7].targetType, 'user');
});

test('registered guest session creation issues a server ID and stores only a token hash', async () => {
  const redis = makeMemoryRedis();
  const service = Object.create(ChatService.prototype);
  service.redisService = { getClient: () => redis };
  service.isGuestPlatformBanned = async () => false;

  const created = await service.resolveGuestSession({
    requestedUsername: 'visitor',
    ip: '127.0.0.1',
    userAgent: 'test',
    room: 'lobby',
  });

  assert.equal(created.ok, true);
  assert.ok(created.guestId);
  assert.ok(created.guestToken);
  assert.equal(created.username, 'Guest_visitor');
  const stored = JSON.parse(await redis.get(`guest:session:${created.guestId}`));
  assert.notEqual(stored.tokenHash, created.guestToken);
  assert.equal(stored.tokenHash, crypto.createHash('sha256').update(created.guestToken).digest('hex'));
});
