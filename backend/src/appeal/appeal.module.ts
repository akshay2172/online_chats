// backend/src/appeal/appeal.module.ts
import { ChatModule } from '../chat/chat.module';
import { RoomBan, RoomBanSchema } from '../schemas/room-ban.schema';
import { Room, RoomSchema } from '../schemas/room.schema';
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Appeal, AppealSchema } from '../schemas/appeal.schema';
import { User, UserSchema } from '../schemas/user.schema';
import { ModerationLog, ModerationLogSchema } from '../schemas/moderation-log.schema';
import { AppealService } from './appeal.service';
import { AppealController } from './appeal.controller';

@Module({
    imports: [
        ChatModule,
        MongooseModule.forFeature([
            { name: RoomBan.name, schema: RoomBanSchema },
            { name: Room.name, schema: RoomSchema },
            { name: Appeal.name, schema: AppealSchema },
            { name: User.name, schema: UserSchema },
            { name: ModerationLog.name, schema: ModerationLogSchema },
        ]),
    ],
    providers: [AppealService],
    controllers: [AppealController],
    exports: [AppealService],
})
export class AppealModule { }
