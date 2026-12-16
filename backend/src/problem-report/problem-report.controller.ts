import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ProblemReportService } from './problem-report.service';
import { AdminUpdateProblemReportDto, SubmitProblemReportDto } from './dto/problem-report.dto';

const MAX_SCREENSHOT_SIZE = 5 * 1024 * 1024;

@Controller('api/problem-reports')
@UseGuards(JwtAuthGuard)
export class ProblemReportController {
  constructor(private readonly problemReportService: ProblemReportService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(
    FileFieldsInterceptor([{ name: 'attachments', maxCount: 3 }], {
      storage: memoryStorage(),
      limits: {
        fileSize: MAX_SCREENSHOT_SIZE,
        files: 3,
        fields: 20,
        fieldSize: 64 * 1024,
      },
    }),
  )
  submitReport(
    @Req() req: any,
    @Body() body: SubmitProblemReportDto,
    @UploadedFiles() files?: { attachments?: Express.Multer.File[] },
  ) {
    return this.problemReportService.submitReport(req.user, body, files?.attachments || []);
  }

  @Get('mine')
  listMyReports(
    @Req() req: any,
    @Query('page') page?: string,
    @Query('status') status?: string,
  ) {
    return this.problemReportService.listMyReports(req.user.userId, page, status);
  }

  @Get('admin')
  async adminList(@Req() req: any, @Query() query: Record<string, any>) {
    await this.problemReportService.requirePlatformAdmin(req.user);
    return this.problemReportService.adminList(query);
  }

  @Get('admin/:id')
  async adminDetail(@Req() req: any, @Param('id') id: string) {
    await this.problemReportService.requirePlatformAdmin(req.user);
    return this.problemReportService.adminDetail(id);
  }

  @Patch('admin/:id')
  async adminUpdate(@Req() req: any, @Param('id') id: string, @Body() body: AdminUpdateProblemReportDto) {
    await this.problemReportService.requirePlatformAdmin(req.user);
    return this.problemReportService.adminUpdate(req.user, id, body);
  }

  @Get('mine/:id')
  getMyReport(@Req() req: any, @Param('id') id: string) {
    return this.problemReportService.getMyReport(req.user.userId, id);
  }

  @Get(':id/attachments/:fileId')
  async getAttachment(
    @Req() req: any,
    @Param('id') id: string,
    @Param('fileId') fileId: string,
    @Res() res: any,
  ) {
    const attachment = await this.problemReportService.getAttachment(req.user, id, fileId);
    res.setHeader('Content-Type', attachment.mimetype);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Disposition', `inline; filename="${attachment.filename.replace(/["\\\r\n]/g, '_')}"`);
    res.end(attachment.buffer);
  }
}
