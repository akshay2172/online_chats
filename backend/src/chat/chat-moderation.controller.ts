import { Controller, Get, NotFoundException, Param, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ChatService } from './chat.service';

@Controller('api/chat/moderation')
@UseGuards(JwtAuthGuard)
export class ChatModerationController {
  constructor(private readonly chatService: ChatService) {}

  @Get('targets/:username/rooms')
  async getTargetRooms(@Req() req: any, @Param('username') username: string) {
    if (typeof username !== 'string' || !/^[a-zA-Z0-9_-]{1,50}$/.test(username)) {
      throw new NotFoundException('User not found.');
    }
    const actor = await this.chatService.getUserByUsername(req.user.username);
    if (!actor) throw new NotFoundException('User not found.');
    const target = await this.chatService.getUserByUsername(username);

    if (!target) {
      // Guest targets have no user record. Resolve them from the trusted active
      // guest session/presence registry and list rooms where they are present.
      const guest = typeof this.chatService.resolveGuestTarget === 'function'
        ? await this.chatService.resolveGuestTarget({ username })
        : null;
      if (!guest) throw new NotFoundException('User not found.');
      const guestRooms = typeof this.chatService.getRoomsByGuest === 'function'
        ? await this.chatService.getRoomsByGuest(guest.guestId, guest.username)
        : [];
      const availableRooms = [];
      for (const roomName of new Set(guestRooms)) {
        const room = await this.chatService.getRoomByName(roomName);
        if (!room) continue;
        const actorWeight = await this.chatService.getUserHierarchyWeight(req.user.username, room.name);
        if (actorWeight <= 0) continue;
        availableRooms.push({
          name: room.name,
          targetRole: 'member',
          canPromote: false,
        });
      }
      return {
        username: guest.username,
        guestId: guest.guestId,
        identityType: 'guest',
        globalRole: 'user',
        isPlatformOwner: false,
        verified: false,
        canManageGlobalRoles: false,
        rooms: availableRooms.sort((a, b) => a.name.localeCompare(b.name)),
      };
    }

    const rooms = await this.chatService.getRoomsByUser(username);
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
      identityType: 'registered',
      globalRole: this.chatService.getEffectiveGlobalRole(target.username, target.globalRole),
      isPlatformOwner: this.chatService.isOwner(target.username),
      verified: !!target.isVerified,
      canManageGlobalRoles: this.chatService.isOwner(req.user.username),
      rooms: availableRooms.sort((a, b) => a.name.localeCompare(b.name)),
    };
  }
}
