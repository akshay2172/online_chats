import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { BadgesService } from './badges.service';
import { AwardBadgeDto, CompleteChallengeDto, FeaturedBadgesDto } from './dto/badge.dto';
import { ChatGateway } from '../chat/chat.gateway';

@Controller('api')
export class BadgesController {
  constructor(
    private readonly badgesService: BadgesService,
    private readonly chatGateway: ChatGateway,
  ) {}

  @Get('badges/profiles')
  async profiles(@Query('usernames') usernames = '', @Query('roomId') roomId?: string) {
    const names = String(usernames || '').split(',').map(name => name.trim()).filter(Boolean);
    return this.badgesService.getBadgeProfiles(names, roomId || undefined);
  }

  @Get('badges')
  @UseGuards(JwtAuthGuard)
  async definitions() {
    return this.badgesService.getDefinitions();
  }

  @Get('badges/challenges/:code')
  @UseGuards(JwtAuthGuard)
  async challenge(@Param('code') code: string) {
    return this.badgesService.getChallenge(code);
  }

  @Post('badges/challenges/:code/complete')
  @UseGuards(JwtAuthGuard)
  async completeChallenge(
    @Req() req: any,
    @Param('code') code: string,
    @Body() body: CompleteChallengeDto,
  ) {
    const result = await this.badgesService.completeChallenge(req.user.username, code, body.answers);
    if (result.awarded && result.badge) {
      await this.chatGateway.notifyBadgeAwards(req.user.username, [result.badge]);
      await this.chatGateway.broadcastProfileUpdate(req.user.username, { badgesChanged: true });
    }
    return result;
  }

  @Get('users/me/featured-badges')
  @UseGuards(JwtAuthGuard)
  async getOwnFeatured(@Req() req: any) {
    return this.badgesService.getUserBadges(req.user.username);
  }

  @Put('users/me/featured-badges')
  @UseGuards(JwtAuthGuard)
  async updateFeatured(@Req() req: any, @Body() body: FeaturedBadgesDto) {
    const result = await this.badgesService.updateFeaturedBadges(req.user.username, body.badgeCodes);
    await this.chatGateway.broadcastProfileUpdate(req.user.username, {
      featuredBadges: result.featuredBadgeCodes,
      badgesChanged: true,
    });
    return result;
  }

  @Get('users/:userId/badges')
  async userBadges(@Param('userId') userId: string) {
    return this.badgesService.getUserBadges(userId);
  }

  @Get('users/:userId/achievements')
  async userAchievements(@Param('userId') userId: string) {
    return this.badgesService.getAchievements(userId);
  }

  @Get('users/:userId/stats')
  async userStats(@Param('userId') userId: string) {
    return this.badgesService.getPublicStats(userId);
  }

  @Get('rooms/:roomId/badges')
  @UseGuards(JwtAuthGuard)
  async roomBadges(@Req() req: any, @Param('roomId') roomId: string) {
    return this.badgesService.getRoomBadges(roomId, req.user.username);
  }

  @Post('admin/users/:userId/badges')
  @UseGuards(JwtAuthGuard)
  async awardGlobal(
    @Req() req: any,
    @Param('userId') userId: string,
    @Body() body: AwardBadgeDto,
  ) {
    const badge = await this.badgesService.awardManual({
      actorUsername: req.user.username,
      targetIdOrUsername: userId,
      badgeCode: body.badgeCode,
      scope: 'global',
      reason: body.reason,
    });
    await this.chatGateway.notifyBadgeAwards(badge.recipientUsername!, [badge]);
    await this.chatGateway.broadcastProfileUpdate(badge.recipientUsername!, { badgesChanged: true });
    return { success: true, badge };
  }

  @Post('rooms/:roomId/users/:userId/badges')
  @UseGuards(JwtAuthGuard)
  async awardRoom(
    @Req() req: any,
    @Param('roomId') roomId: string,
    @Param('userId') userId: string,
    @Body() body: AwardBadgeDto,
  ) {
    const badge = await this.badgesService.awardManual({
      actorUsername: req.user.username,
      targetIdOrUsername: userId,
      badgeCode: body.badgeCode,
      scope: 'room',
      roomIdOrName: roomId,
      reason: body.reason,
    });
    await this.chatGateway.notifyBadgeAwards(badge.recipientUsername!, [badge]);
    await this.chatGateway.broadcastProfileUpdate(badge.recipientUsername!, { badgesChanged: true });
    return { success: true, badge };
  }

  @Delete('admin/users/:userId/badges/:badgeId')
  @UseGuards(JwtAuthGuard)
  async revokeBadge(
    @Req() req: any,
    @Param('userId') userId: string,
    @Param('badgeId') badgeId: string,
    @Query('reason') reason?: string,
  ) {
    const badge = await this.badgesService.revokeManual({
      actorUsername: req.user.username,
      targetIdOrUsername: userId,
      userBadgeId: badgeId,
      reason: reason || undefined,
    });
    await this.chatGateway.emitBadgeRevoked(badge.recipientUsername!, badge);
    await this.chatGateway.broadcastProfileUpdate(badge.recipientUsername!, { badgesChanged: true });
    return { success: true, badge };
  }
}
