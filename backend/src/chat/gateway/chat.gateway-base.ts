import {
  WebSocketServer,
  OnGatewayDisconnect,
  OnGatewayConnection,
  OnGatewayInit,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { ChatService } from '../chat.service';
import { ModerationPermissionService } from '../moderation-permission.service';
import { socketAuthMiddleware, socketRateLimitMiddleware, IPBanList, AuthenticatedSocket } from '../../../middleware/socket-auth.middleware';
import { InputSanitizer } from '../../utils/input-sanitizer';
import { SecurityLogger } from '../../utils/security-logger';
import { NotificationService } from '../../notification/notification.service';
import { InviteService } from '../../invite/invite.service';
import { UploadService } from '../../upload/upload.service';
import { createAdapter } from '@socket.io/redis-adapter';
import { createClient } from 'redis';
import { RedisService } from '../../redis/redis.service';
import { WsException } from '@nestjs/websockets';
import * as Dto from '../dto/chat.dto';
import { checkChatPacketPolicy, consumeChatQuota } from '../../utils/chat-policy';
import { checkSessionRevocation } from '../../auth/session-check';

export abstract class ChatGatewayBase implements OnGatewayInit, OnGatewayDisconnect, OnGatewayConnection {

  protected serializeRoom(room: any) {
    const source = typeof room?.toObject === 'function' ? room.toObject() : room;
    return {
      id: source._id?.toString?.() ?? source.id,
      name: source.name,
      displayName: source.displayName || source.name,
      description: source.description || '',
      type: source.type,
      isPrivate: source.type === 'private',
      members: source.members || [],
      moderators: source.moderators || [],
      owner: source.createdBy,
      isSystemRoom: !!source.isSystemRoom || /^general$/i.test(source.name || ''),
      memberCount: (source.members || []).length,
      createdAt: source.createdAt,
      avatar: source.avatar,
    };
  }

  async afterInit(server: Server) {
    // Redis adapter for multi-server Socket.io
    const pubClient = createClient({ url: process.env.REDIS_URL || 'redis://localhost:6379' });
    const subClient = pubClient.duplicate();
    await Promise.all([pubClient.connect(), subClient.connect()]);
    server.adapter(createAdapter(pubClient, subClient));

    // Apply shared connection restrictions before authenticating the socket.
    server.use(socketRateLimitMiddleware);
    server.use((socket: Socket, next) => void IPBanList.middleware(socket, next));
    server.use(socketAuthMiddleware);

    // Apply platform/session policy to every incoming packet, not only at login.
    server.use((socket, next) => {
      const client = socket as AuthenticatedSocket;
      let lastLimitNotice = 0;
      client.use((_packet, nextPacket) => {
        void checkChatPacketPolicy(client.data.user, client.handshake.address || 'unknown', {
          consume: (key, window, max) => consumeChatQuota(this.redisService.getClient(), key, window, max),
          ipBanned: ip => IPBanList.isBanned(ip),
          sessionValid: async identity => {
            const result = await checkSessionRevocation(this.redisService.getClient(), identity);
            if (result.reason === 'unavailable') throw new Error('Session policy unavailable');
            return result.ok;
          },
          userBanned: username => this.chatService.isPlatformBanned(username),
          guestBanned: guestId => this.chatService.isGuestPlatformBanned(guestId),
        }).then(decision => {
          if (decision === 'allow') return nextPacket();
          if (decision === 'limited') {
            if (Date.now() - lastLimitNotice >= 10_000) {
              lastLimitNotice = Date.now();
              client.emit('error', { status: 429, message: 'Too many chat actions. Please slow down.' });
            }
          } else {
            client.emit('error', {
              status: decision === 'restricted' ? 403 : 503,
              message: decision === 'restricted' ? 'Your chat access is restricted.' : 'Chat temporarily unavailable.',
            });
            client.disconnect(true);
          }
          nextPacket(new Error('Chat request rejected'));
        }).catch(() => {
          client.disconnect(true);
          nextPacket(new Error('Chat policy unavailable'));
        });
      });
      next();
    });

    SecurityLogger.logServerStart();
    console.log('✅ Secure WebSocket Gateway initialized with Redis adapter');
  }

  constructor(
    protected chatService: ChatService,
    protected notificationService: NotificationService,
    protected inviteService: InviteService,
    protected uploadService: UploadService,
    protected redisService: RedisService,
    protected moderationPermissionService: ModerationPermissionService,
  ) { }

  @WebSocketServer()
  server: Server;

  protected readonly RATE_LIMIT_WINDOW = 60000; // 1 minute
  protected readonly RATE_LIMIT_MAX = 30; // 30 messages per minute

  async handleConnection(client: AuthenticatedSocket) {
    const username = client.data.user?.username || 'guest';
    const ip = client.handshake.address;
    if (client.data.user?.type === 'access' && username !== 'guest') {
      if (await this.chatService.isPlatformBanned(username)) {
        client.emit('authDowngraded', {
          reason: 'platform_restricted',
          message: 'Your account is currently restricted from using chat.',
        });
        client.disconnect(true);
        return;
      }
      SecurityLogger.logAuthSuccess(username, ip, client.id);
      // Register socket for DM delivery
      await this.chatService.registerUserSocket(username, client.id);
      console.log(`✅ User connected: ${username} (${client.id}) from ${ip} - chat.gateway.ts:54`);

      // Auto-send friends data
      try {
        const [friends, friendReqs] = await Promise.all([
          this.chatService.getFriends(username),
          this.chatService.getFriendRequests(username),
        ]);
        client.emit('friendsList', friends);
        client.emit('friendRequestsList', friendReqs);

        // Mark all undelivered DMs as delivered
        const undeliveredMessages = await this.chatService.markPendingDMsAsDelivered(username);
        for (const msg of undeliveredMessages) {
          const senderSockets = await this.chatService.getUserSocketIds(msg.sender);
          for (const socketId of senderSockets) {
            this.server.to(socketId).emit('dmMessageDelivered', {
              conversationId: msg.conversationId,
              messageId: msg._id.toString(),
              deliveredAt: msg.deliveredAt.toISOString(),
            });
          }
        }
      } catch (err) {
        console.error('Failed to load friends on connect:', err);
      }
    } else {
      console.log(`👤 Guest connected: (${client.id}) from ${ip} - chat.gateway.ts:56`);

      // ✅ FIX: Notify client if their token was invalid/expired
      if (client.data.authError) {
        client.emit('authDowngraded', {
          reason: client.data.authError,
          message: client.data.authError === 'Token expired'
            ? 'Your session has expired. Please log in again.'
            : 'Authentication failed. Please log in again.',
        });
      }
    }
  }

  // Shared message quota across all room and DM send/edit actions.
  protected async checkRateLimit(username: string, ip: string, client?: AuthenticatedSocket): Promise<boolean> {
    const identity = client?.data.user;
    const actor = identity?.type === 'access' && identity.userId
      ? `user:${identity.userId}`
      : identity?.guestId ? `guest:${identity.guestId}` : `name:${username}`;
    try {
      const allowed = await consumeChatQuota(
        this.redisService.getClient(), `chat:messages:${actor}`, this.RATE_LIMIT_WINDOW, this.RATE_LIMIT_MAX,
      );
      if (!allowed) SecurityLogger.logRateLimitExceeded(username, ip);
      return allowed;
    } catch {
      return false;
    }
  }

  // Idempotency deduplication check
  protected async isDuplicateRequest(requestId?: string): Promise<boolean> {
    if (!requestId) return false;
    try {
      const redis = this.redisService.getClient();
      const key = `idempotency:${requestId}`;
      const set = await redis.set(key, '1', { EX: 10, NX: true });
      return set === null;
    } catch {
      return false;
    }
  }

  /**
   * Room authorization is deliberately checked at the gateway boundary for every
   * room-scoped event.  Socket.IO room membership is not an authorization
   * primitive by itself, so both the database room and the Redis presence entry
   * must agree with the requested canonical room.
   */
  protected async authorizeRoomAccess(
    client: AuthenticatedSocket,
    requestedRoom: string,
    options: { requireWritable?: boolean } = {},
  ): Promise<{ room: Awaited<ReturnType<ChatService['getRoomByName']>>; name: string; username: string; displayName?: string } | null> {
    const username = client.data.user?.username;
    if (!username) return null;

    let name: string;
    try {
      name = InputSanitizer.sanitizeRoomName(requestedRoom);
    } catch {
      return null;
    }
    const room = await this.chatService.getRoomByName(name);
    if (!room || !room.isActive) return null;

    // Check Socket.IO room membership
    if (!client.rooms.has(name)) return null;

    const isGuest = client.data.user?.type === 'guest' || username.startsWith('Guest_');
    const guestId = client.data.user?.type === 'guest' ? client.data.user.guestId : undefined;
    if (isGuest && room.type === 'private') return null;
    if (isGuest && guestId && typeof this.chatService.isGuestPlatformBanned === 'function' &&
      await this.chatService.isGuestPlatformBanned(guestId)) return null;
    if (!isGuest && await this.chatService.isPlatformBanned(username)) return null;
    if (await this.chatService.isUserBanned(name, username, guestId)) return null;
    if (options.requireWritable && await this.chatService.isUserMuted(name, username, guestId)) return null;
    if (room.type === 'private' && !room.members?.includes(username)) return null;

    // Require this exact socket to be present so a stale connection cannot
    // use another tab's presence record.
    const presence = await this.chatService.getUsersInRoom(name);
    const sender = presence.find(user => user.name === username && user.socketId === client.id);
    if (!sender) return null;

    return { room, name, username, displayName: sender.displayName };
  }

  protected async authorizeMessageRoom(
    client: AuthenticatedSocket,
    requestedRoom: string,
    messageId: string,
    options: { requireWritable?: boolean } = {},
  ) {
    const access = await this.authorizeRoomAccess(client, requestedRoom, options);
    if (!access) return null;
    const message = await this.chatService.getMessageById(messageId, access.username);
    if (!message || message.room !== access.name) return null;
    return { ...access, message };
  }

  protected validateRoomFileData(fileData: Dto.FileDataDto): Dto.FileDataDto {
    // File metadata is client supplied, but the URL must point at our upload
    // endpoint; otherwise a client can persist arbitrary external content.
    let isServerUpload = fileData.url.startsWith('/uploads/') && !fileData.url.includes('..');
    if (!isServerUpload) {
      try {
        const parsed = new URL(fileData.url);
        const configuredOrigins = [
          process.env.API_URL,
          process.env.PUBLIC_API_URL,
          process.env.NEXT_PUBLIC_API_URL,
          process.env.NEXT_PUBLIC_SOCKET_URL,
          'http://localhost:3001',
          'http://127.0.0.1:3001',
        ].filter(Boolean).map(origin => new URL(origin as string).origin);
        isServerUpload = parsed.pathname.startsWith('/uploads/') &&
          configuredOrigins.includes(parsed.origin);
      } catch {
        isServerUpload = false;
      }
    }
    if (!isServerUpload) {
      throw new WsException('Invalid file URL');
    }
    if (fileData.size > 30 * 1024 * 1024) {
      throw new WsException('File size exceeds limit');
    }
    const allowedTypes = /^(image\/(jpeg|png|gif|webp)|application\/(pdf|msword|vnd\.openxmlformats-officedocument\.wordprocessingml\.document|zip|x-zip-compressed)|audio\/|video\/)/;
    if (!allowedTypes.test(fileData.mimetype)) {
      throw new WsException('File type not allowed');
    }
    return fileData;
  }

  /**
   * Build a self-contained reply preview from the original message.
   * The structured type and attachment metadata let the client render a GIF,
   * sticker, image, video or audio preview instead of a raw URL.
   * A deleted message keeps only its id and sender; no content leaks.
   */
  async notifyBadgeAwards(username: string, awards: any[]): Promise<void> {
    if (!username || !Array.isArray(awards) || awards.length === 0) return;
    try {
      const socketIds = await this.chatService.getUserSocketIds(username);
      for (const raw of awards) {
        const award = { ...raw, recipientUsername: raw.recipientUsername || username };
        for (const socketId of socketIds) {
          this.server?.to(socketId).emit('badgeUnlocked', award);
        }
      }
      await this.broadcastProfileUpdateInternal(username, { badgesChanged: true });
    } catch (error) {
      SecurityLogger.logError(error, { event: 'emitBadgeAwards', user: username });
    }
  }

  protected async broadcastProfileUpdateInternal(username: string, updates: Record<string, any>): Promise<void> {
    try {
      const rooms = await this.chatService.getRoomsByUser(username);
      for (const room of rooms) {
        this.server?.to(room.name).emit('userProfileUpdated', { username, updates });
      }
      const socketIds = await this.chatService.getUserSocketIds(username);
      for (const socketId of socketIds) {
        this.server?.to(socketId).emit('badgeProfileUpdated', { username, updates });
      }
    } catch (error) {
      SecurityLogger.logError(error, { event: 'broadcastProfileUpdate', user: username });
    }
  }

  protected buildReplyPreview(reply: any) {
    if (!reply) return null;
    if (reply.isDeleted) {
      return {
        messageId: reply._id.toString(),
        sender: reply.sender,
        ...(reply.senderDisplayName ? { senderDisplayName: reply.senderDisplayName } : {}),
        message: '',
        messageType: 'text',
        isDeleted: true,
      };
    }
    const fileData = reply.fileData
      ? {
          filename: reply.fileData.filename,
          originalName: reply.fileData.originalName,
          mimetype: reply.fileData.mimetype,
          size: reply.fileData.size,
          url: reply.fileData.url,
          preview: reply.fileData.preview,
        }
      : undefined;
    return {
      messageId: reply._id.toString(),
      sender: reply.sender,
      ...(reply.senderDisplayName ? { senderDisplayName: reply.senderDisplayName } : {}),
      message: typeof reply.message === 'string'
        ? (['gif', 'sticker'].includes(reply.messageType) ? reply.message : reply.message.substring(0, 100))
        : '',
      messageType: reply.messageType || 'text',
      fileData,
      isDeleted: false,
    };
  }

  async handleDisconnect(client: AuthenticatedSocket) {
    // Unregister socket for DM delivery
    const username = client.data.user?.username;
    const isGuest = client.data.user?.type === 'guest' || (username || '').startsWith('Guest_');
    if (isGuest) {
      const guestId = client.data.user?.guestId;
      if (guestId && typeof this.chatService.unregisterGuestSocket === 'function') {
        await this.chatService.unregisterGuestSocket(guestId, client.id);
      }
    } else if (username) {
      await this.chatService.unregisterUserSocket(username, client.id);

      // If no other tabs/devices are connected for this user, mark as offline
      const remainingIds = await this.chatService.getUserSocketIds(username);
      if (remainingIds.length === 0) {
        await this.chatService.updateUserStatus(username, 'offline');
      }
    }

    const results = await this.chatService.getRoomsBySocket(client.id);

    for (const { room, user } of results) {
      const removedUsers = await this.chatService.removeUserFromRoom(room, client.id);
      if (removedUsers.length === 0) continue;

      const remainingUsers = await this.chatService.getUsersInRoom(room);
      if (!remainingUsers.some(activeUser => activeUser.name === user.name)) {
        this.server.to(room).emit('userEvent', {
          type: 'leave',
          username: user.name,
        });
      }

      this.server.to(room).emit(
        'updateUsers',
        await this.chatService.getUsersInRoomWithRoles(room),
      );
    }
  }



}
