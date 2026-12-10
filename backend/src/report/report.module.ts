import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ChatModule } from '../chat/chat.module';
import { ModerationLog, ModerationLogSchema } from '../schemas/moderation-log.schema';
import { ProfileReport, ProfileReportSchema } from '../schemas/profile-report.schema';
import { User, UserSchema } from '../schemas/user.schema';
import { ModerationHide, ModerationHideSchema } from '../schemas/moderation-hide.schema';
import { RoomBan, RoomBanSchema } from '../schemas/room-ban.schema';
import { Room, RoomSchema } from '../schemas/room.schema';
import { NotificationModule } from '../notification/notification.module';
import { ReportController } from './report.controller';
import { ReportService } from './report.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: ProfileReport.name, schema: ProfileReportSchema },
      { name: User.name, schema: UserSchema },
      { name: ModerationLog.name, schema: ModerationLogSchema },
      { name: ModerationHide.name, schema: ModerationHideSchema },
      { name: RoomBan.name, schema: RoomBanSchema },
      { name: Room.name, schema: RoomSchema },
    ]),
    NotificationModule,
    ChatModule,
  ],
  controllers: [ReportController],
  providers: [ReportService],
})
export class ReportModule {}
