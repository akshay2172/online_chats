// backend/src/appeal/appeal.controller.ts
import {
    Controller,
    Post,
    Get,
    Patch,
    Body,
    Param,
    Query,
    Req,
    UseGuards,
    HttpCode,
    HttpStatus,
} from '@nestjs/common';
import { AppealService } from './appeal.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ReviewAppealDto, SubmitAppealDto } from './dto/appeal.dto';

@Controller('appeals')
@UseGuards(JwtAuthGuard)
export class AppealController {
    constructor(private readonly appealService: AppealService) { }

    // ---------------------------------------------------------------
    // POST /appeals — Submit a new appeal (banned user only)
    // ---------------------------------------------------------------
    @Post()
    @HttpCode(HttpStatus.CREATED)
    async submitAppeal(
        @Req() req: any,
        @Body() body: SubmitAppealDto,
    ) {
        const username = await this.appealService.identity(req.user.userId, req.user.username);
        return this.appealService.submitAppeal(username, body.reason, body.banType, body.roomName);
    }

    // ---------------------------------------------------------------
    // GET /appeals/me — Check own appeal status
    // ---------------------------------------------------------------
    @Get('me/rooms')
    async myRooms(@Req() req: any) {
        return this.appealService.myRooms(await this.appealService.identity(req.user.userId, req.user.username));
    }

    @Get('me')
    async getMyAppeal(@Req() req: any, @Query('roomName') roomName?: string) {
        const username = await this.appealService.identity(req.user.userId, req.user.username);
        return this.appealService.getMyAppeal(username, roomName);
    }

    // ---------------------------------------------------------------
    // GET /appeals?status=pending — List appeals (authorized reviewers)
    // ---------------------------------------------------------------
    @Get()
    async getAppeals(
        @Req() req: any,
        @Query('status') status?: string,
    ) {
        const username = await this.appealService.identity(req.user.userId, req.user.username);
        return this.appealService.getAppeals(username, status);
    }

    // ---------------------------------------------------------------
    // GET /appeals/:id — Get single appeal detail (authorized reviewers)
    // ---------------------------------------------------------------
    @Get(':id')
    async getAppeal(@Req() req: any, @Param('id') id: string) {
        const username = await this.appealService.identity(req.user.userId, req.user.username);
        return this.appealService.getAppeal(id, username);
    }

    // ---------------------------------------------------------------
    // PATCH /appeals/:id/review — Review/decide on an appeal (authorized reviewers)
    // Body: { decision: 'approved' | 'rejected', adminNote?: string }
    // ---------------------------------------------------------------
    @Patch(':id/review')
    async reviewAppeal(
        @Req() req: any,
        @Param('id') id: string,
        @Body() body: ReviewAppealDto,
    ) {
        const username = await this.appealService.identity(req.user.userId, req.user.username);
        return this.appealService.reviewAppeal(id, username, body.decision, body.adminNote);
    }
}
