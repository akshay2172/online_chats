import {
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { FollowService } from './follow.service';

@Controller('api/follow')
@UseGuards(JwtAuthGuard)
export class FollowController {
  constructor(private readonly followService: FollowService) {}

  @Get('following')
  getFollowing(@Req() req: any) {
    return this.followService.getFollowing(req.user.username);
  }

  @Post(':username')
  follow(@Param('username') username: string, @Req() req: any) {
    return this.followService.setFollowing(req.user.username, username, true);
  }

  @Delete(':username')
  unfollow(@Param('username') username: string, @Req() req: any) {
    return this.followService.setFollowing(req.user.username, username, false);
  }
}
