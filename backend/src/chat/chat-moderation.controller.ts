import { Controller, Get, NotFoundException, Param, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ChatService } from './chat.service';

@Controller('api/chat/moderation')
@UseGuards(JwtAuthGuard)
export class ChatModerationController {
  constructor(private readonly chatService: ChatService) {}

  @Get('targets/:username/rooms')
  async getTargetRooms(@Req() req: any, @Param('username') username: string) {
    if (typeof username !== 'string' || !/^[a-zA-Z0-9_-]{3,30}$/.test(username)) {
      throw new NotFoundException('User not found.');
    }
    const [actor, target, rooms] = await Promise.all([
      this.chatService.getUserByUsername(req.user.username),
      this.chatService.getUserByUsername(username),
      this.chatService.getRoomsByUser(username),
    ]);
    if (!actor || !target) throw new NotFoundException('User not found.');

    const availableRooms = [];
    for (const room of rooms) {
      const [actorWeight, targetWeight] = await Promise.all([
        this.chatService.getUserHierarchyWeight(req.user.username, room.name),
        this.chatService.getUserHierarchyWeight(username, room.name),
      ]);
      if (actorWeight <= 0 || actorWeight <= targetWeight) continue;
      const actorCanPromote = this.chatService.isOwner(req.user.username) || actor.globalRole === 'admin' ||
        actor.globalRole === 'global_mod' || room.createdBy === req.user.username;
      availableRooms.push({
        name: room.name,
        targetRole: room.createdBy === username ? 'owner' : room.moderators?.includes(username) ? 'moderator' : 'member',
        canPromote: actorCanPromote,
      });
    }

    return {
      username,
      globalRole: this.chatService.getEffectiveGlobalRole(target.username, target.globalRole),
      isPlatformOwner: this.chatService.isOwner(target.username),
      verified: !!target.isVerified,
      canManageGlobalRoles: this.chatService.isOwner(req.user.username),
      rooms: availableRooms.sort((a, b) => a.name.localeCompare(b.name)),
    };
  }
}
