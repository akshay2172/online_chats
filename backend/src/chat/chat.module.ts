// backend/chat/chat.module.ts
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { MulterModule } from '@nestjs/platform-express';
import { ChatGateway } from './chat.gateway';
import { ChatModerationController } from './chat-moderation.controller';
import { ChatService } from './chat.service';
import { ModerationPermissionService } from './moderation-permission.service';
import { CHAT_GATEWAY } from './chat-gateway.token';
import { Message, MessageSchema } from '../schemas/message.schema';
import { User, UserSchema } from '../schemas/user.schema';
import { Room, RoomSchema } from '../schemas/room.schema';
import { RoomBan, RoomBanSchema } from '../schemas/room-ban.schema';
import { ModerationLog, ModerationLogSchema } from '../schemas/moderation-log.schema';
import { DMConversation, DMConversationSchema } from '../schemas/dm-conversation.schema';
import { DMMessage, DMMessageSchema } from '../schemas/dm-message.schema';
import { FriendRequest, FriendRequestSchema } from '../schemas/friend-request.schema';
import { NotificationModule } from '../notification/notification.module';
import { InviteModule } from '../invite/invite.module';
import { UploadModule } from '../upload/upload.module';
import { RedisModule } from '../redis/redis.module';
import { BadgesModule } from '../badges/badges.module';
import { UserStatsModule } from '../user-stats/user-stats.module';
import { BadgesController } from '../badges/badges.controller';
import { DeletedMessageLogsModule } from '../deleted-message-logs/deleted-message-logs.module';
import { memoryStorage } from 'multer';

@Module({
  controllers: [ChatModerationController, BadgesController],
  imports: [
    MongooseModule.forFeature([
      { name: Message.name, schema: MessageSchema },
      { name: User.name, schema: UserSchema },
      { name: Room.name, schema: RoomSchema },
      { name: RoomBan.name, schema: RoomBanSchema },
      { name: ModerationLog.name, schema: ModerationLogSchema },
      { name: DMConversation.name, schema: DMConversationSchema },
      { name: DMMessage.name, schema: DMMessageSchema },
      { name: FriendRequest.name, schema: FriendRequestSchema },
    ]),
    NotificationModule,
    InviteModule,
    UploadModule,
    RedisModule,
    BadgesModule,
    UserStatsModule,
    DeletedMessageLogsModule,
    MulterModule.register({
      // Never trust client MIME/extension here. Content validation happens in
      // UploadService when the buffer is stored.
      storage: memoryStorage(),
      limits: {
        fileSize: 10 * 1024 * 1024, // 10MB
        files: 1,
      },
    }),
  ],
  providers: [
    ChatGateway,
    ChatService,
    ModerationPermissionService,
    { provide: CHAT_GATEWAY, useExisting: ChatGateway },
  ],
  exports: [ModerationPermissionService, ChatService, ChatGateway, CHAT_GATEWAY],
})
export class ChatModule { }
