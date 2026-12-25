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
import {
  LiftPlatformBlockDto,
  ResolveReportDto,
  SubmitMessageReportDto,
  SubmitProfileReportDto,
} from './dto/report.dto';

@Controller('api/reports')
@UseGuards(JwtAuthGuard)
export class ReportController {
  constructor(private readonly reportService: ReportService) {}

  @Post()
  submitReport(
    @Req() req: any,
    @Body() body: SubmitProfileReportDto,
  ) {
    return this.reportService.submitReport(
      req.user.username,
      body.username,
      body.reason,
      body.details,
    );
  }

  @Post('message')
  submitMessageReport(
    @Req() req: any,
    @Body() body: SubmitMessageReportDto,
  ) {
    return this.reportService.submitMessageReport(
      req.user.username,
      body?.messageId,
      body?.reason,
      body?.details,
    );
  }

  @Get()
  listReports(
    @Req() req: any,
    @Query('status') status?: string,
    @Query('room') roomName?: string,
  ) {
    return this.reportService.listReports(req.user.username, status, roomName);
  }

  @Get('mine')
  getMyReports(
    @Req() req: any,
    @Query('status') status?: string,
    @Query('page') page?: string,
  ) {
    return this.reportService.listMyReports(
      req.user.userId,
      status,
      page === undefined ? 0 : Number(page),
    );
  }

  @Get('mine/:id')
  getMyReportDetail(@Req() req: any, @Param('id') id: string) {
    return this.reportService.getMyReportDetail(req.user.userId, id);
  }

  @Patch('mine/:id/withdraw')
  withdrawMyReport(@Req() req: any, @Param('id') id: string) {
    return this.reportService.withdrawMyReport(req.user.userId, id);
  }

  @Patch('mine/:id/hide')
  hideMyReport(@Req() req: any, @Param('id') id: string) {
    return this.reportService.hideMyReport(req.user.userId, id);
  }

  @Get('banned-users')
  listBannedUsers(
    @Req() req: any,
    @Query('page') page?: string,
    @Query('search') search?: string,
    @Query('room') roomName?: string,
  ) {
    return this.reportService.listBannedUsers(
      req.user.username,
      page === undefined ? 0 : Number(page),
      search,
      roomName,
    );
  }

  @Get('suspended-users')
  listSuspendedUsers(
    @Req() req: any,
    @Query('page') page?: string,
    @Query('search') search?: string,
    @Query('room') roomName?: string,
  ) {
    return this.reportService.listSuspendedUsers(
      req.user.username,
      page === undefined ? 0 : Number(page),
      search,
      roomName,
    );
  }

  @Patch('banned-users/:username/unban')
  unbanUser(
    @Req() req: any,
    @Param('username') username: string,
    @Body() body: LiftPlatformBlockDto,
    @Query('room') roomName?: string,
  ) {
    return this.reportService.liftBan(req.user.username, username, body?.note, roomName);
  }

  @Patch('banned-users/guests/:guestId/unban')
  unbanGuestUser(
    @Req() req: any,
    @Param('guestId') guestId: string,
    @Body() body: LiftPlatformBlockDto,
  ) {
    return this.reportService.liftGuestPlatformBan(req.user.username, guestId, body?.note);
  }

  @Patch('suspended-users/:username/unsuspend')
  unsuspendUser(
    @Req() req: any,
    @Param('username') username: string,
    @Body() body: LiftPlatformBlockDto,
    @Query('room') roomName?: string,
  ) {
    return this.reportService.liftSuspension(req.user.username, username, body?.note, roomName);
  }

  @Get('moderation-logs')
  listModerationLogs(
    @Req() req: any,
    @Query('page') page?: string,
    @Query('search') search?: string,
    @Query('room') roomName?: string,
  ) {
    return this.reportService.listModerationLogs(
      req.user.username,
      page === undefined ? 0 : Number(page),
      search,
      roomName,
    );
  }

  @Patch('moderation-logs/:id/hide')
  hideModerationLog(@Req() req: any, @Param('id') id: string, @Query('room') roomName?: string) {
    return this.reportService.hideModerationLog(req.user.username, id, roomName);
  }

  @Patch('room-bans/:roomName/:username/unban')
  unbanRoomUser(@Req() req: any, @Param('roomName') roomName: string, @Param('username') username: string) {
    return this.reportService.unbanRoomUser(req.user.username, roomName, username);
  }

  @Patch(':id/previous-reports/:previousId/hide')
  hidePreviousReport(
    @Req() req: any,
    @Param('id') id: string,
    @Param('previousId') previousId: string,
    @Query('room') roomName?: string,
  ) {
    return this.reportService.hidePreviousReport(req.user.username, id, previousId, roomName);
  }

  @Get(':id')
  getReport(@Req() req: any, @Param('id') id: string, @Query('room') roomName?: string) {
    return this.reportService.getReportDetail(req.user.username, id, roomName);
  }

  @Patch(':id/review')
  markUnderReview(@Req() req: any, @Param('id') id: string, @Query('room') roomName?: string) {
    return this.reportService.markUnderReview(req.user.username, id, roomName);
  }

  @Patch(':id/resolve')
  resolveReport(
    @Req() req: any,
    @Param('id') id: string,
    @Body() body: ResolveReportDto,
    @Query('room') roomName?: string,
  ) {
    return this.reportService.resolveReport(
      req.user.username,
      id,
      body.action,
      body,
      roomName,
    );
  }
}
