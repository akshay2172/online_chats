import { AppealModule } from '../appeal/appeal.module';
import { MiddlewareConsumer, Module, NestModule, RequestMethod } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { EmailService } from './email.service';
import { User, UserSchema } from '../schemas/user.schema';
import { Message, MessageSchema } from '../schemas/message.schema';
import { Room, RoomSchema } from '../schemas/room.schema';
import { RoomBan, RoomBanSchema } from '../schemas/room-ban.schema';
import { ModerationLog, ModerationLogSchema } from '../schemas/moderation-log.schema';
import { DMConversation, DMConversationSchema } from '../schemas/dm-conversation.schema';
import { DMMessage, DMMessageSchema } from '../schemas/dm-message.schema';
import { FriendRequest, FriendRequestSchema } from '../schemas/friend-request.schema';
import { Notification, NotificationSchema } from '../schemas/notification.schema';
import { Invite, InviteSchema } from '../schemas/invite.schema';
import { Appeal, AppealSchema } from '../schemas/appeal.schema';
import { RefreshSession, RefreshSessionSchema } from '../schemas/refresh-session.schema';
import { authRateLimiter, devLoginRateLimiter } from './auth-rate-limit.middleware';
import { ChatModule } from '../chat/chat.module';

@Module({
  imports: [
    ChatModule,
    AppealModule,
    MongooseModule.forFeature([
      { name: User.name, schema: UserSchema },
      { name: Message.name, schema: MessageSchema },
      { name: Room.name, schema: RoomSchema },
      { name: RoomBan.name, schema: RoomBanSchema },
      { name: ModerationLog.name, schema: ModerationLogSchema },
      { name: DMConversation.name, schema: DMConversationSchema },
      { name: DMMessage.name, schema: DMMessageSchema },
      { name: FriendRequest.name, schema: FriendRequestSchema },
      { name: Notification.name, schema: NotificationSchema },
      { name: Invite.name, schema: InviteSchema },
      { name: Appeal.name, schema: AppealSchema },
      { name: RefreshSession.name, schema: RefreshSessionSchema },
    ]),
  ],
  controllers: [AuthController],
  providers: [AuthService, EmailService],
})
export class AuthModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(authRateLimiter).forRoutes(AuthController);
    consumer.apply(devLoginRateLimiter).forRoutes({
      path: 'api/auth/dev-owner-login',
      method: RequestMethod.POST,
    });
  }
}
