import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import {
  ProfileReportAction,
  ProfileReportReason,
} from '../schemas/profile-report.schema';
import { ReportService } from './report.service';

@Controller('api/reports')
@UseGuards(JwtAuthGuard)
export class ReportController {
  constructor(private readonly reportService: ReportService) {}

  @Post()
  submitReport(
    @Req() req: any,
    @Body()
    body: {
      username: string;
      reason: ProfileReportReason;
      details?: string;
    },
  ) {
    return this.reportService.submitReport(
      req.user.username,
      body.username,
      body.reason,
      body.details,
    );
  }

  @Get()
  listReports(@Req() req: any, @Query('status') status?: string) {
    return this.reportService.listReports(req.user.username, status);
  }

  @Get(':id')
  getReport(@Req() req: any, @Param('id') id: string) {
    return this.reportService.getReportDetail(req.user.username, id);
  }

  @Patch(':id/review')
  markUnderReview(@Req() req: any, @Param('id') id: string) {
    return this.reportService.markUnderReview(req.user.username, id);
  }

  @Patch(':id/resolve')
  resolveReport(
    @Req() req: any,
    @Param('id') id: string,
    @Body()
    body: {
      action: ProfileReportAction;
      durationDays?: number;
      note?: string;
      notifyReporter?: boolean;
    },
  ) {
    return this.reportService.resolveReport(
      req.user.username,
      id,
      body.action,
      body,
    );
  }
}
