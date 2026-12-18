import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { DeletedMessageLogsService } from './deleted-message-logs.service';

@Controller('api/deleted-message-logs')
@UseGuards(JwtAuthGuard)
export class DeletedMessageLogsController {
  constructor(private readonly deletedMessageLogsService: DeletedMessageLogsService) {}

  @Get()
  listLogs(@Req() req: any, @Query() query: Record<string, unknown>) {
    return this.deletedMessageLogsService.listLogs(req.user?.username, query || {});
  }
}
