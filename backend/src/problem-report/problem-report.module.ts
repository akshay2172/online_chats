import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ProblemReport, ProblemReportSchema } from '../schemas/problem-report.schema';
import { User, UserSchema } from '../schemas/user.schema';
import { NotificationModule } from '../notification/notification.module';
import { ProblemReportController } from './problem-report.controller';
import { ProblemReportService } from './problem-report.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: ProblemReport.name, schema: ProblemReportSchema },
      { name: User.name, schema: UserSchema },
    ]),
    NotificationModule,
  ],
  controllers: [ProblemReportController],
  providers: [ProblemReportService],
})
export class ProblemReportModule {}
