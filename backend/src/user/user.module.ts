import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { User, UserSchema } from '../schemas/user.schema';
import { FollowController } from './follow.controller';
import { FollowService } from './follow.service';
import { UserService } from './user.service';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: User.name, schema: UserSchema }]),
  ],
  controllers: [FollowController],
  providers: [UserService, FollowService],
  exports: [UserService],
})
export class UserModule {}
