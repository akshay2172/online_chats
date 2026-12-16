import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { UserStatsService } from './user-stats.service';
import { UserStats, UserStatsSchema } from '../schemas/user-stats.schema';
import { ActivityEvent, ActivityEventSchema } from '../schemas/activity-event.schema';
import { User, UserSchema } from '../schemas/user.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: UserStats.name, schema: UserStatsSchema },
      { name: ActivityEvent.name, schema: ActivityEventSchema },
      { name: User.name, schema: UserSchema },
    ]),
  ],
  providers: [UserStatsService],
  exports: [UserStatsService],
})
export class UserStatsModule {}
