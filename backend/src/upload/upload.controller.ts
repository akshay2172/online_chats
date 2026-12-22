import {
  BadRequestException,
  Controller,
  HttpException,
  Post,
  Req,
  UploadedFile,
  UseInterceptors,
  UseGuards,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { UploadService } from './upload.service';

// Per-user upload limit: a single account cannot flood disk space or memory.
const UPLOAD_WINDOW_MS = 10 * 60 * 1000;
const UPLOAD_MAX_PER_WINDOW = 30;
const uploadWindows = new Map<string, number[]>();

@Controller('api/upload')
@UseGuards(JwtAuthGuard)
export class UploadController {
  constructor(private readonly uploadService: UploadService) {}

  private checkUploadRate(userId: string): void {
    const now = Date.now();
    const recent = (uploadWindows.get(userId) || []).filter((time) => now - time < UPLOAD_WINDOW_MS);
    if (recent.length >= UPLOAD_MAX_PER_WINDOW) {
      throw new HttpException('Too many uploads. Please try again later.', 429);
    }
    recent.push(now);
    uploadWindows.set(userId, recent);
  }

  @Post()
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: {
        fileSize: 30 * 1024 * 1024, // 30MB
        files: 1,
      },
    }),
  )
  async uploadFile(@UploadedFile() file: Express.Multer.File, @Req() req: any) {
    const userId = req?.user?.userId || req?.user?.username || 'unknown';
    this.checkUploadRate(String(userId));
    if (!file) {
      throw new BadRequestException('No file uploaded');
    }
    try {
      return await this.uploadService.validateAndUploadFile(file);
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw new BadRequestException('Upload failed');
    }
  }
}
