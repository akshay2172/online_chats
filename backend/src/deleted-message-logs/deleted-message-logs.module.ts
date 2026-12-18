import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  DeletedMessageLog,
  DeletedMessageLogSchema,
} from '../schemas/deleted-message-log.schema';
import { User, UserSchema } from '../schemas/user.schema';
import { Room, RoomSchema } from '../schemas/room.schema';
import { DeletedMessageLogsController } from './deleted-message-logs.controller';
import { DeletedMessageLogsService } from './deleted-message-logs.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: DeletedMessageLog.name, schema: DeletedMessageLogSchema },
      { name: User.name, schema: UserSchema },
      { name: Room.name, schema: RoomSchema },
    ]),
  ],
  controllers: [DeletedMessageLogsController],
  providers: [DeletedMessageLogsService],
  exports: [DeletedMessageLogsService],
})
export class DeletedMessageLogsModule {}
