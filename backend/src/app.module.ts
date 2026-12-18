
import { Module } from '@nestjs/common';
import { ChatModule } from './chat/chat.module';
import { MongooseModule } from '@nestjs/mongoose';
import { UserModule } from './user/user.module';
import { AuthModule } from './auth/auth.module';
import { UploadModule } from './upload/upload.module';
import { NotificationModule } from './notification/notification.module';
import { InviteModule } from './invite/invite.module';
import { AppealModule } from './appeal/appeal.module';
import { LinkPreviewModule } from './link-preview/link-preview.module';
import { RedisModule } from './redis/redis.module'; 
import { ReportModule } from './report/report.module';
import { ProblemReportModule } from './problem-report/problem-report.module';
import { AccountStatusModule } from './auth/account-status.module';
import { DeletedMessageLogsModule } from './deleted-message-logs/deleted-message-logs.module';

@Module({
  imports: [
    AccountStatusModule,
    ChatModule,
    InviteModule,
    AuthModule,
    RedisModule,
    UserModule,
    NotificationModule,
    UploadModule,
    AppealModule,
    ReportModule,
    ProblemReportModule,
    LinkPreviewModule,
    DeletedMessageLogsModule,
    MongooseModule.forRoot(
      process.env.MONGODB_URI || 'mongodb://localhost:27017/db_user'
    ),
  ],
})
export class AppModule { }

