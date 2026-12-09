import { Global, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { User, UserSchema } from '../schemas/user.schema';
import { AccountStatusService } from './account-status.service';

/** Global so that JwtAuthGuard can use it in every module. */
@Global()
@Module({
    imports: [MongooseModule.forFeature([{ name: User.name, schema: UserSchema }])],
    providers: [AccountStatusService],
    exports: [AccountStatusService],
})
export class AccountStatusModule {}
