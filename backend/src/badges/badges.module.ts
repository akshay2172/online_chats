import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { BadgesService } from './badges.service';
import { NotificationModule } from '../notification/notification.module';
import { Badge, BadgeSchema } from '../schemas/badge.schema';
import { UserBadge, UserBadgeSchema } from '../schemas/user-badge.schema';
import { BadgeAudit, BadgeAuditSchema } from '../schemas/badge-audit.schema';
import { User, UserSchema } from '../schemas/user.schema';
import { Room, RoomSchema } from '../schemas/room.schema';
import { UserStats, UserStatsSchema } from '../schemas/user-stats.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Badge.name, schema: BadgeSchema },
      { name: UserBadge.name, schema: UserBadgeSchema },
      { name: BadgeAudit.name, schema: BadgeAuditSchema },
      { name: User.name, schema: UserSchema },
      { name: Room.name, schema: RoomSchema },
      { name: UserStats.name, schema: UserStatsSchema },
    ]),
    NotificationModule,
  ],
  providers: [BadgesService],
  exports: [BadgesService],
})
export class BadgesModule {}
