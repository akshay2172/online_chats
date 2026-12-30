import { WebSocketGateway, WsException } from '@nestjs/websockets';
import { ChatService } from './chat.service';
import { ContentModerator } from '../utils/input-sanitizer';
import { SecurityLogger } from '../utils/security-logger';
import { NotificationService } from '../notification/notification.service';
import { InviteService } from '../invite/invite.service';
import { UploadService } from '../upload/upload.service';
import { RedisService } from '../redis/redis.service';
import { ModerationPermissionService } from './moderation-permission.service';
import { ChatNotificationGateway } from './chat-gateway.token';
import { OnModuleDestroy, UsePipes, UseFilters, ValidationPipe } from '@nestjs/common';
import { WsExceptionFilter } from './filters/ws-exception.filter';
import { NotificationDocument } from '../schemas/notification.schema';

import { ChatGatewayAppearanceHandlers } from './gateway/chat.gateway-appearance';
import { getAllowedOrigins, socketOriginGuard } from '../utils/allowed-origins';

const allowedOrigins = getAllowedOrigins();

@WebSocketGateway({
  cors: {
    origin: allowedOrigins,
    credentials: true,
  },
  allowRequest: socketOriginGuard(allowedOrigins, process.env.NODE_ENV === 'production'),
  maxHttpBufferSize: 10 * 1024 * 1024 // 10MB for file uploads
})
@UsePipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, exceptionFactory: (errors) => new WsException(errors) }))
@UseFilters(WsExceptionFilter)
export class ChatGateway extends ChatGatewayAppearanceHandlers implements OnModuleDestroy, ChatNotificationGateway {
  private readonly muteExpiryInterval: NodeJS.Timeout;

  constructor(
    chatService: ChatService,
    notificationService: NotificationService,
    inviteService: InviteService,
    uploadService: UploadService,
    redisService: RedisService,
    moderationPermissionService: ModerationPermissionService,
  ) {
    super(
      chatService,
      notificationService,
      inviteService,
      uploadService,
      redisService,
      moderationPermissionService,
    );
    this.muteExpiryInterval = setInterval(() => {
      void this.notifyExpiredMutes();
    }, 30_000);
  }

  private async notifyExpiredMutes(): Promise<void> {
    try {
      const expiredMutes = await this.chatService.expireRoomMutes();
      for (const mute of expiredMutes) {
        try {
          await this.notificationService.createUnmutedNotification(
            mute.username,
            mute.roomName,
            undefined,
            true,
          );
          this.server?.to(mute.roomName).emit('userUnmuted', {
            username: mute.username,
            expired: true,
          });
          this.server?.to(mute.roomName).emit(
            'updateUsers',
            await this.chatService.getUsersInRoomWithRoles(mute.roomName),
          );
        } catch (error) {
          SecurityLogger.logError(error, {
            event: 'notifyExpiredMute',
            user: mute.username,
            room: mute.roomName,
          });
        }
      }
    } catch (error) {
      SecurityLogger.logError(error, { event: 'expireRoomMutes' });
    }
  }

  async emitNotificationToUser(username: string, notification: NotificationDocument): Promise<void> {
    const socketIds = await this.chatService.getUserSocketIds(username);
    const payload = typeof notification.toObject === 'function'
      ? notification.toObject()
      : notification;
    for (const socketId of socketIds) {
      this.server.to(socketId).emit('notificationCreated', payload);
    }
  }

  async disconnectUserSockets(username: string): Promise<void> {
    const socketIds = await this.chatService.getUserSocketIds(username);
    if (socketIds.length > 0) {
      this.server.in(socketIds).disconnectSockets(true);
    }
  }

  async emitRoomEvent(roomName: string, event: string, payload: unknown): Promise<void> {
    this.server?.to(roomName).emit(event, payload);
  }

  async broadcastProfileUpdate(username: string, updates: Record<string, any>): Promise<void> {
    await this.broadcastProfileUpdateInternal(username, updates);
  }

  async emitBadgeRevoked(username: string, badge: any): Promise<void> {
    try {
      const socketIds = await this.chatService.getUserSocketIds(username);
      const payload = { ...badge, recipientUsername: username };
      for (const socketId of socketIds) {
        this.server?.to(socketId).emit('badgeRevoked', payload);
      }
    } catch (error) {
      SecurityLogger.logError(error, { event: 'emitBadgeRevoked', user: username });
    }
  }

  onModuleDestroy(): void {
    clearInterval(this.muteExpiryInterval);
  }
}

// Initialize security logger
SecurityLogger.initialize();

// Cleanup tasks
setInterval(() => {
  ContentModerator.clearOldHistory();
}, 5 * 60 * 1000); // Every 5 minutes
