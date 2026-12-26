require('ts-node/register/transpile-only');
require('reflect-metadata');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { UnauthorizedException } = require('@nestjs/common');
const { ChatGateway } = require('../src/chat/chat.gateway');
const { JwtAuthGuard } = require('../src/auth/jwt-auth.guard');

function makeGateway(overrides = {}) {
  const gateway = Object.create(ChatGateway.prototype);
  const events = [];
  const state = { addedUsers: [], emitted: events, joinedRooms: [] };

  gateway.server = {
    in: () => ({ fetchSockets: async () => [] }),
    to: () => ({ emit: () => {} }),
  };
  gateway.chatService = {
    getUserById: async () => overrides.user || null,
    isPlatformBanned: async () => false,
    isUserBanned: async () => false,
    getRoomByName: async name => ({ _id: 'room-1', name, displayName: name, type: overrides.roomType || 'public', isActive: true, members: [] }),
    findOrCreatePublicRoom: async () => ({ _id: 'room-1', name: 'general', displayName: 'General', type: 'public', isActive: true, members: [] }),
    addMemberToRoom: async () => {},
    getUserWithRole: async () => overrides.user || null,
    getUsersInRoom: async () => [],
    removeStaleSocketEntry: async () => {},
    addUserToRoom: async (_room, payload) => { state.addedUsers.push(payload); },
    updateUserStatus: async () => {},
    getMessages: async () => [],
    getPinnedMessages: async () => [],
    getUnreadCount: async () => 0,
    getUsersInRoomWithRoles: async () => [],
    getRoomById: async () => overrides.room || null,
    ...overrides.chatService,
  };
  return { gateway, state };
}

function makeClient(dataUser, payloadEmitted) {
  return {
    id: 'socket-1',
    handshake: { address: '127.0.0.1' },
    data: { user: dataUser },
    rooms: new Set(),
    join(room) { this.rooms.add(room); this.joined = room; },
    emit(event, payload) { payloadEmitted.push({ event, payload }); },
  };
}

const realUser = {
  _id: 'u-real',
  username: 'realuser',
  displayName: 'Real Name',
  gender: 'female',
  country: 'Canada',
  avatar: '/uploads/real.png',
};

test('socket joinRoom for a registered user ignores forged payload identity and profile', async () => {
  const { gateway, state } = makeGateway({ user: realUser });
  const emitted = [];
  const client = makeClient({ userId: 'u-real', username: 'realuser', type: 'access' }, emitted);

  await gateway.handleJoinRoom({
    room: 'general',
    username: 'victim',
    displayName: 'Fake Name',
    gender: 'male',
    country: 'Fake Country',
    avatar: 'https://evil.example/avatar.png',
  }, client);

  assert.equal(state.addedUsers.length, 1);
  assert.equal(state.addedUsers[0].name, 'realuser');
  assert.equal(state.addedUsers[0].displayName, 'Real Name');
  assert.equal(state.addedUsers[0].gender, 'female');
  assert.equal(state.addedUsers[0].country, 'Canada');
  assert.equal(state.addedUsers[0].avatar, '/uploads/real.png');
  const joined = emitted.find(item => item.event === 'roomJoined');
  assert.ok(joined);
  assert.equal(joined.payload.username, 'realuser');
  assert.equal(joined.payload.isGuest, false);
});

test('socket joinRoom handles stale auth context when the DB username no longer matches the token', async () => {
  const { gateway, state } = makeGateway({
    user: { ...realUser, username: 'renameduser' },
  });
  const emitted = [];
  const client = makeClient({ userId: 'u-real', username: 'realuser', type: 'access' }, emitted);

  await gateway.handleJoinRoom({ room: 'general', username: 'realuser' }, client);

  assert.equal(state.addedUsers.length, 0);
  assert.equal(client.rooms.size, 0);
  const error = emitted.find(item => item.event === 'error');
  assert.ok(error);
  assert.equal(error.payload.status, 401);
});

test('socket joinRoom rejects unauthenticated access to private rooms', async () => {
  const { gateway, state } = makeGateway({ roomType: 'private' });
  const emitted = [];
  const client = makeClient({ userId: '', username: null, type: 'guest' }, emitted);

  await gateway.handleJoinRoom({ room: 'secret-room', username: 'intruder' }, client);

  assert.equal(state.addedUsers.length, 0);
  assert.equal(client.rooms.size, 0);
  const error = emitted.find(item => item.event === 'error');
  assert.ok(error);
  assert.equal(error.payload.status, 403);
});

test('guest join keeps the existing prefixed guest identity model', async () => {
  const { gateway, state } = makeGateway();
  const emitted = [];
  const client = makeClient({ userId: '', username: null, type: 'guest' }, emitted);

  await gateway.handleJoinRoom({
    room: 'general',
    username: 'visitor',
    gender: 'other',
    country: 'India',
  }, client);

  assert.equal(state.addedUsers.length, 1);
  assert.equal(state.addedUsers[0].name, 'Guest_visitor');
  assert.equal(state.addedUsers[0].country, 'India');
});

test('joinRoomById for a registered user uses database profile fields, not payload fields', async () => {
  const { gateway, state } = makeGateway({
    user: realUser,
    room: { _id: 'room-p', name: 'private-room', type: 'private', isActive: true, members: ['realuser'] },
  });
  const emitted = [];
  const client = makeClient({ userId: 'u-real', username: 'realuser', type: 'access' }, emitted);

  await gateway.handleJoinRoomById({
    roomId: 'room-p',
    displayName: 'Fake',
    gender: 'male',
    country: 'Fake Country',
    avatar: 'https://evil.example/a.png',
  }, client);

  assert.equal(state.addedUsers.length, 1);
  assert.equal(state.addedUsers[0].name, 'realuser');
  assert.equal(state.addedUsers[0].displayName, 'Real Name');
  assert.equal(state.addedUsers[0].gender, 'female');
  assert.equal(state.addedUsers[0].country, 'Canada');
  assert.equal(state.addedUsers[0].avatar, '/uploads/real.png');
});

test('HTTP guard rejects requests without a JWT', async () => {
  const guard = new JwtAuthGuard({}, {});
  const context = {
    switchToHttp: () => ({
      getRequest: () => ({ cookies: {}, headers: {} }),
    }),
  };
  await assert.rejects(() => guard.canActivate(context), error => error instanceof UnauthorizedException);
});


test('a GIF reply in a DM retains the original media URL and reply reference', async () => {
  const conversationId = '507f1f77bcf86cd799439011';
  const replyId = '507f1f77bcf86cd799439012';
  const originalGif = 'https://media.giphy.com/media/' + 'a'.repeat(120) + '/giphy.gif';
  const outgoingGif = 'https://media.giphy.com/media/example/giphy.gif';
  const saved = [];
  const { gateway } = makeGateway({
    chatService: {
      getDMConversationById: async () => ({ participants: ['realuser', 'friend'] }),
      canReceiveDirectMessage: async () => true,
      getDMMessageById: async () => ({ _id: replyId, conversationId, sender: 'friend', message: originalGif, messageType: 'gif' }),
      sendDMMessage: async (...args) => {
        saved.push(args);
        return { _id: 'new-message', message: args[3], replyTo: args[6], replyToMessage: args[7] };
      },
      getUserSocketIds: async () => [],
    },
  });
  gateway.checkRateLimit = async () => true;
  const emitted = [];
  const client = makeClient({ userId: 'u-real', username: 'realuser', type: 'access' }, emitted);

  const { SendDmGifDto } = require('../src/chat/dto/chat.dto');
  const { ValidationPipe } = require('@nestjs/common');
  const pipe = new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true });
  const data = await pipe.transform({ conversationId, receiver: 'friend', gifUrl: outgoingGif, replyTo: replyId }, {
    type: 'body', metatype: SendDmGifDto,
  });
  await gateway.handleSendDMGif(data, client);
  assert.equal(saved.length, 1);
  assert.equal(saved[0][6], replyId);
  assert.equal(saved[0][7].messageType, 'gif');
  assert.equal(saved[0][7].message, originalGif);
  assert.ok(emitted.some(item => item.event === 'receiveDMMessage'));
});

test('a recipient can preview and claim a private room invite through Mongoose', async () => {
  const { Mongoose } = require('mongoose');
  const { InviteSchema } = require('../src/schemas/invite.schema');
  const { InviteService } = require('../src/invite/invite.service');
  const Invite = new Mongoose().model('Invite', InviteSchema);
  const room = { _id: 'room-1', name: 'private-room', type: 'private', isActive: true, members: [] };
  const invite = new Invite({
    code: 'abc123xy', roomId: room._id, roomName: room.name, createdBy: 'owner',
    expiresAt: new Date(Date.now() + 60000), maxUses: 1,
  });
  // Stub only the database calls so Mongoose validates the update pipeline.
  Invite.collection.findOne = async () => invite.toObject();
  Invite.collection.findOneAndUpdate = async (filter, pipeline) => {
    assert.equal(filter.code, invite.code);
    assert.ok(Array.isArray(pipeline));
    return invite.toObject();
  };
  const service = new InviteService(Invite, {
    findOne: () => ({ exec: async () => room }),
    findById: async () => room,
    updateOne: (_, update) => ({ exec: async () => room.members.push(update.$addToSet.members) }),
  });
  assert.equal((await service.getPublicInvite(invite.code)).roomName, room.name);
  assert.deepEqual(await service.useInvite(invite.code, 'recipient'), { success: true, roomName: room.name });
  assert.deepEqual(room.members, ['recipient']);
});
