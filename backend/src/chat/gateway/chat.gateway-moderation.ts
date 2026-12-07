import { SubscribeMessage, MessageBody, ConnectedSocket } from '@nestjs/websockets';
import { AuthenticatedSocket } from '../../../middleware/socket-auth.middleware';
import { InputSanitizer } from '../../utils/input-sanitizer';
import { SecurityLogger } from '../../utils/security-logger';
import * as Dto from '../dto/chat.dto';




import { ChatGatewayMessageHandlers } from './chat.gateway-messages';

export abstract class ChatGatewayModerationHandlers extends ChatGatewayMessageHandlers {
  @SubscribeMessage('kickUser')
  async handleKickUser(
    @MessageBody() data: Dto.ModerationDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const moderator = client.data.user?.username;
      if (!moderator) {
        client.emit('error', { message: 'Authentication required to perform moderation actions.' });
        return;
      }
      const ip = client.handshake.address;

      const room = InputSanitizer.sanitizeRoomName(data.room);
      const targetUsername = InputSanitizer.sanitizeUsername(data.username);

      const roomDoc = await this.chatService.getRoomByName(room);
      if (!roomDoc) return;
      if (!await this.authorizeRoomAccess(client, room)) {
        client.emit('error', { status: 403, message: 'You must be an active room member.' });
        return;
      }

      // ðŸ‘‘ OWNER PROTECTION: Nobody can kick the platform owner
      if (this.chatService.isOwner(targetUsername)) {
        client.emit('error', { message: 'You cannot kick the platform owner.' });
        return;
      }

      // âš–ï¸ HIERARCHY ENGINE: compute weights for both sides (room-aware)
      const actorWeight = await this.chatService.getUserHierarchyWeight(moderator, room);
      const targetWeight = await this.chatService.getUserHierarchyWeight(targetUsername, room);

      // No permission at all (regular user)
      if (actorWeight === 0) {
        client.emit('error', { message: 'You do not have permission to kick users.' });
        SecurityLogger.logSuspiciousActivity(moderator, ip, 'Unauthorized kick attempt', { room, targetUser: targetUsername });
        return;
      }

      // Strict hierarchy: actor must outrank the target
      if (actorWeight <= targetWeight) {
        client.emit('error', { message: 'Hierarchy violation: You cannot kick someone at or above your level.' });
        return;
      }

      // Execute Kick
      const targetSocketIds = (await this.chatService.getUsersInRoom(room))
        .filter(user => user.name === targetUsername)
        .map(user => user.socketId);
      if (targetSocketIds.length > 0) {
        await this.server.in(targetSocketIds).socketsLeave(room);
      }

      await this.chatService.removeUserFromRoom(room, targetUsername);
      this.server.to(room).emit('userKicked', { username: targetUsername, by: moderator });
      this.server.to(room).emit('updateUsers', await this.chatService.getUsersInRoomWithRoles(room));

      await this.notificationService.createKickedNotification(targetUsername, moderator, room);
      await this.chatService.logModerationAction('kick', moderator, targetUsername, room);

    } catch (error) {
      SecurityLogger.logError(error, { event: 'kickUser', user: client.data.user?.username });
      client.emit('error', { message: 'Failed to kick user' });
    }
  }





  @SubscribeMessage('banUser')
  async handleBanUser(
    @MessageBody() data: Dto.BanUserDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const moderator = client.data.user?.username;
      if (!moderator) {
        client.emit('error', { message: 'Authentication required to perform moderation actions.' });
        return;
      }
      const ip = client.handshake.address;

      const room = InputSanitizer.sanitizeRoomName(data.room);
      const username = InputSanitizer.sanitizeUsername(data.username);

      const roomDoc = await this.chatService.getRoomByName(room);
      if (!roomDoc) {
        client.emit('error', { message: 'Room not found' });
        return;
      }
      const access = await this.authorizeRoomAccess(client, roomDoc.name);
      if (!access) {
        client.emit('error', { status: 403, message: 'You must be an active room member.' });
        return;
      }
      if (!await this.authorizeRoomAccess(client, room)) {
        client.emit('error', { status: 403, message: 'You must be an active room member.' });
        return;
      }

      // ðŸ‘‘ OWNER PROTECTION: Nobody can ban the platform owner
      if (this.chatService.isOwner(username)) {
        client.emit('error', { message: 'You cannot ban the platform owner.' });
        return;
      }

      // âš–ï¸ HIERARCHY ENGINE
      const actorWeight = await this.chatService.getUserHierarchyWeight(moderator, room);
      const targetWeight = await this.chatService.getUserHierarchyWeight(username, room);

      if (actorWeight === 0) {
        client.emit('error', { message: 'You do not have permission to ban users.' });
        SecurityLogger.logSuspiciousActivity(moderator, ip, 'Unauthorized ban attempt', { room, targetUser: username });
        return;
      }
      if (actorWeight <= targetWeight) {
        client.emit('error', { message: 'Hierarchy violation: You cannot ban someone at or above your level.' });
        return;
      }

      // Execute Ban
      const ban = await this.chatService.banUserFromRoom(room, username, moderator, data.reason, data.duration);

      const targetSocketIds = (await this.chatService.getUsersInRoom(room))
        .filter(user => user.name === username)
        .map(user => user.socketId);
      if (targetSocketIds.length > 0) {
        await this.server.in(targetSocketIds).socketsLeave(room);
      }

      await this.chatService.removeUserFromRoom(room, username);
      this.server.to(room).emit('userBanned', {
        username,
        by: moderator,
        reason: data.reason,
        duration: data.duration,
        expiresAt: ban.expiresAt,
      });
      this.server.to(room).emit('updateUsers', await this.chatService.getUsersInRoomWithRoles(room));

      await this.notificationService.createBannedNotification(
        username,
        moderator,
        room,
        data.reason,
        data.duration,
      );
      await this.chatService.logModerationAction('ban', moderator, username, room, data.reason);
      SecurityLogger.logUserBanned(moderator, username, room, data.reason);

    } catch (error) {
      SecurityLogger.logError(error, { event: 'banUser', user: client.data.user?.username });
      client.emit('error', { message: 'Failed to ban user' });
    }
  }




  @SubscribeMessage('muteUser')
  async handleMuteUser(
    @MessageBody() data: Dto.MuteUserDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const moderator = client.data.user?.username;
      if (!moderator) {
        client.emit('error', { message: 'Authentication required to perform moderation actions.' });
        return;
      }
      const ip = client.handshake.address;

      const room = InputSanitizer.sanitizeRoomName(data.room);
      const targetUsername = InputSanitizer.sanitizeUsername(data.username);
      const reason = InputSanitizer.sanitizeText(data.reason, 1000).trim();
      if (!reason) {
        client.emit('error', { message: 'A reason is required to mute a user.' });
        return;
      }

      const roomDoc = await this.chatService.getRoomByName(room);
      if (!roomDoc) {
        client.emit('error', { message: 'Room not found' });
        return;
      }
      if (!await this.authorizeRoomAccess(client, room)) {
        client.emit('error', { status: 403, message: 'You must be an active room member.' });
        return;
      }

      // ðŸ‘‘ OWNER PROTECTION: Nobody can mute the platform owner
      if (this.chatService.isOwner(targetUsername)) {
        client.emit('error', { message: 'You cannot mute the platform owner.' });
        return;
      }

      // âš–ï¸ HIERARCHY ENGINE
      const actorWeight = await this.chatService.getUserHierarchyWeight(moderator, room);
      const targetWeight = await this.chatService.getUserHierarchyWeight(targetUsername, room);

      if (actorWeight === 0) {
        client.emit('error', { message: 'You do not have permission to mute users.' });
        SecurityLogger.logSuspiciousActivity(moderator, ip, 'Unauthorized mute attempt', { room, targetUser: targetUsername });
        return;
      }
      if (actorWeight <= targetWeight) {
        client.emit('error', { message: 'Hierarchy violation: You cannot mute someone at or above your level.' });
        return;
      }

      // Execute mute
      const mute = await this.chatService.muteUser(
        room,
        targetUsername,
        moderator,
        reason,
        data.duration,
      );

      const targetSocketIds = (await this.chatService.getUsersInRoom(room))
        .filter(user => user.name === targetUsername)
        .map(user => user.socketId);
      this.server.to(room).emit('userMuted', {
        username: targetUsername,
        by: moderator,
        reason,
        duration: data.duration,
        expiresAt: mute.expiresAt,
      });
      this.server.to(room).emit('updateUsers', await this.chatService.getUsersInRoomWithRoles(room));
      await this.notificationService.createMutedNotification(
        targetUsername,
        moderator,
        room,
        reason,
        data.duration,
      );
      await this.chatService.logModerationAction('mute', moderator, targetUsername, room, reason);

    } catch (error) {
      SecurityLogger.logError(error, { event: 'muteUser', user: client.data.user?.username });
      client.emit('error', { message: 'Failed to mute user' });
    }
  }


  @SubscribeMessage('unmuteUser')
  async handleUnmuteUser(
    @MessageBody() data: Dto.ModerationDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const moderator = client.data.user?.username;
      if (!moderator) {
        client.emit('error', { message: 'Authentication required to perform moderation actions.' });
        return;
      }
      const ip = client.handshake.address;

      const room = InputSanitizer.sanitizeRoomName(data.room);
      const targetUsername = InputSanitizer.sanitizeUsername(data.username);

      const roomDoc = await this.chatService.getRoomByName(room);
      if (!roomDoc) {
        client.emit('error', { message: 'Room not found' });
        return;
      }
      if (!await this.authorizeRoomAccess(client, room)) {
        client.emit('error', { status: 403, message: 'You must be an active room member.' });
        return;
      }

      // âš–ï¸ HIERARCHY ENGINE
      const actorWeight = await this.chatService.getUserHierarchyWeight(moderator, room);
      const targetWeight = await this.chatService.getUserHierarchyWeight(targetUsername, room);

      if (actorWeight === 0) {
        client.emit('error', { message: 'You do not have permission to unmute users.' });
        SecurityLogger.logSuspiciousActivity(moderator, ip, 'Unauthorized unmute attempt', { room, targetUser: targetUsername });
        return;
      }
      if (actorWeight <= targetWeight) {
        client.emit('error', { message: 'Hierarchy violation: You cannot unmute someone at or above your level.' });
        return;
      }

      const activeMute = (await this.chatService.getRoomMutes(room))
        .some(mute => mute.username === targetUsername);
      if (!activeMute) return;

      await this.chatService.unmuteUser(room, targetUsername);
      await this.notificationService.createUnmutedNotification(targetUsername, room, moderator);

      this.server.to(room).emit('userUnmuted', { username: targetUsername, by: moderator });
      this.server.to(room).emit('updateUsers', await this.chatService.getUsersInRoomWithRoles(room));
    } catch (error) {
      SecurityLogger.logError(error, { event: 'unmuteUser', user: client.data.user?.username });
      client.emit('error', { message: 'Failed to unmute user' });
    }
  }

  // --- NEW: Unban User from Room ---

  @SubscribeMessage('unbanUser')
  async handleUnbanUser(
    @MessageBody() data: Dto.ModerationDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const moderator = client.data.user?.username;
      if (!moderator) {
        client.emit('error', { message: 'Authentication required.' });
        return;
      }

      const room = InputSanitizer.sanitizeRoomName(data.room);
      const username = InputSanitizer.sanitizeUsername(data.username);

      const roomDoc = await this.chatService.getRoomByName(room);
      if (!roomDoc) {
        client.emit('error', { message: 'Room not found' });
        return;
      }
      if (!await this.authorizeRoomAccess(client, room)) {
        client.emit('error', { status: 403, message: 'You must be an active room member.' });
        return;
      }

      // ðŸ‘‘ Owner can unban anyone anywhere
      const isActorOwner = this.chatService.isOwner(moderator);
      const isActorGlobalMod = await this.chatService.isGlobalModOrAdmin(moderator);

      // Get ban metadata (who placed the ban)
      const activeBans = await this.chatService.getRoomBans(room);
      const userBan = activeBans.find(b => b.username === username);

      if (userBan) {
        const bannedBy = userBan.bannedBy;
        const bannedByIsOwner = this.chatService.isOwner(bannedBy);
        const bannedByIsGlobalMod = await this.chatService.isGlobalModOrAdmin(bannedBy);

        if ((bannedByIsOwner || bannedByIsGlobalMod) && !isActorOwner && !isActorGlobalMod) {
          client.emit('error', { message: 'You do not have permission to unban a user banned by platform staff.' });
          return;
        }
      }

      const canUnban = isActorOwner || isActorGlobalMod || roomDoc.createdBy === moderator || roomDoc.moderators?.includes(moderator);
      if (!canUnban) {
        client.emit('error', { message: 'You do not have permission to unban users' });
        return;
      }

      await this.chatService.unbanUserFromRoom(room, username);

      await this.notificationService.createUnbannedNotification(
        username,
        room,
        moderator
      );

      this.server.to(room).emit('userUnbanned', { username, by: moderator });
      client.emit('unbanSuccess', { username, room });
    } catch (error) {
      SecurityLogger.logError(error, { event: 'unbanUser', user: client.data.user?.username });
      client.emit('error', { message: 'Failed to unban user' });
    }
  }

  // --- NEW: Get Room Bans ---

  @SubscribeMessage('getRoomBans')
  async handleGetRoomBans(
    @MessageBody() data: Dto.RoomInfoDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const username = client.data.user?.username;
      if (!username) {
        client.emit('error', { message: 'Authentication required.' });
        return;
      }

      const roomDoc = await this.chatService.getRoomByName(data.room);
      if (!roomDoc) {
        client.emit('error', { message: 'Room not found' });
        return;
      }
      const access = await this.authorizeRoomAccess(client, roomDoc.name);
      if (!access) {
        client.emit('error', { status: 403, message: 'You must be an active room member.' });
        return;
      }

      const canView = roomDoc.createdBy === username ||
        roomDoc.moderators?.includes(username) ||
        await this.chatService.isGlobalModOrAdmin(username) ||
        this.chatService.isOwner(username);

      if (!canView) {
        client.emit('error', { message: 'You do not have permission to view bans' });
        return;
      }

      const bans = await this.chatService.getRoomBans(access.name);
      client.emit('roomBans', { room: access.name, bans });
    } catch (error) {
      SecurityLogger.logError(error, { event: 'getRoomBans', user: client.data.user?.username });
      client.emit('error', { message: 'Failed to get room bans' });
    }
  }

  @SubscribeMessage('getRoomModerationState')
  async handleGetRoomModerationState(
    @MessageBody() data: Dto.RoomInfoDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const username = client.data.user?.username;
      if (!username) return;

      const room = InputSanitizer.sanitizeRoomName(data.room);
      const access = await this.authorizeRoomAccess(client, room);
      if (!access) return;

      const hierarchyWeight = await this.chatService.getUserHierarchyWeight(username, access.name);
      if (hierarchyWeight <= 0) return;

      const [bans, mutes] = await Promise.all([
        this.chatService.getRoomBans(access.name),
        this.chatService.getRoomMutes(access.name),
      ]);
      client.emit('roomModerationState', { room: access.name, bans, mutes });
    } catch (error) {
      SecurityLogger.logError(error, {
        event: 'getRoomModerationState',
        user: client.data.user?.username,
      });
      client.emit('error', { message: 'Failed to load room moderation state' });
    }
  }

  // --- NEW: Platform Ban (Global Mod/Admin only) ---

  @SubscribeMessage('platformBan')
  async handlePlatformBan(
    @MessageBody() data: Dto.PlatformBanDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const moderator = client.data.user?.username;
      if (!moderator) {
        client.emit('error', { message: 'Authentication required.' });
        return;
      }

      const targetUsername = InputSanitizer.sanitizeUsername(data.username);

      // ðŸ‘‘ OWNER PROTECTION: Nobody can platform-ban the owner
      if (this.chatService.isOwner(targetUsername)) {
        client.emit('error', { message: 'You cannot platform-ban the platform owner.' });
        SecurityLogger.logSuspiciousActivity(
          moderator, client.handshake.address,
          'Attempted platform-ban of Owner', { targetUser: targetUsername }
        );
        return;
      }

      // ðŸ‘‘ Owner can platform-ban anyone without needing globalMod role
      const isActorOwner = this.chatService.isOwner(moderator);
      const isGlobalMod = await this.chatService.isGlobalModOrAdmin(moderator);
      if (!isActorOwner && !isGlobalMod) {
        client.emit('error', { message: 'Only global moderators and admins can platform-ban users.' });
        SecurityLogger.logSuspiciousActivity(
          moderator, client.handshake.address,
          'Unauthorized platform ban attempt', { targetUser: targetUsername }
        );
        return;
      }

      // Cannot platform-ban another global mod/admin (unless actor is Owner)
      const targetIsGlobalMod = await this.chatService.isGlobalModOrAdmin(targetUsername);
      if (targetIsGlobalMod && !isActorOwner) {
        client.emit('error', { message: 'You cannot platform-ban another global moderator or admin.' });
        return;
      }

      await this.chatService.banUserPlatform(targetUsername, true);
      await this.notificationService.createPlatformBannedNotification(
        targetUsername,
        moderator,
        data.reason
      );

      // Disconnect the banned user from all rooms
      for (const [, socket] of this.server.sockets.sockets) {
        const authSocket = socket as AuthenticatedSocket;
        if (authSocket.data.user?.username === targetUsername) {
          authSocket.disconnect(true);
        }
      }

      client.emit('platformBanSuccess', { username: targetUsername });
      SecurityLogger.logUserBanned(moderator, targetUsername, 'PLATFORM', data.reason);
    } catch (error) {
      SecurityLogger.logError(error, { event: 'platformBan', user: client.data.user?.username });
      client.emit('error', { message: 'Failed to platform-ban user' });
    }
  }


  @SubscribeMessage('promoteUser')
  async handlePromoteUser(
    @MessageBody() data: Dto.PromoteUserDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const moderator = client.data.user?.username;
      if (!moderator) {
        client.emit('error', { message: 'Authentication required to perform moderation actions.' });
        return;
      }

      const room = await this.chatService.getRoomByName(data.room);
      if (!room) {
        client.emit('error', { message: 'Room not found' });
        return;
      }
      if (!await this.authorizeRoomAccess(client, room.name)) {
        client.emit('error', { status: 403, message: 'You must be an active room member.' });
        return;
      }

      // Security checks: actor identity & hierarchy
      const isPlatformOwner = this.chatService.isOwner(moderator);
      const isGlobalMod = await this.chatService.isGlobalModOrAdmin(moderator);
      const isRoomOwner = room.createdBy === moderator;

      if (!isPlatformOwner && !isRoomOwner && !isGlobalMod) {
        client.emit('error', { message: 'You do not have permission to change user roles.' });
        SecurityLogger.logSuspiciousActivity(moderator, client.handshake.address, 'Unauthorized promote attempt', {
          room: data.room,
          targetUser: data.username,
          targetRole: data.role
        });
        return;
      }

      // Check target existence and ban state
      const targetUserDoc = await this.chatService.getUserByUsername(data.username);
      if (!targetUserDoc) {
        client.emit('error', { message: 'Target user not found' });
        return;
      }

      // Email verified check
      if (!targetUserDoc.isVerified) {
        client.emit('error', { message: 'Only users with verified emails can be promoted to moderator or admin.' });
        return;
      }

      // Platform-ban check (cannot promote someone globally banned)
      if (targetUserDoc.isPlatformBanned) {
        client.emit('error', { message: 'Cannot change roles for a platform-banned user.' });
        return;
      }

      // Room-ban check â€” if they're banned from the room, disallow room-level promotions
      const isRoomBanned = await this.chatService.isUserBanned(room.name, data.username);
      if (isRoomBanned) {
        client.emit('error', { message: 'Target user is banned from the room.' });
        return;
      }

      // Handle global admin promotion/demotion
      if (data.role === 'admin') {
        // Only platform owner can grant global admin
        if (!isPlatformOwner) {
          client.emit('error', { message: 'Only the platform owner can promote users to admin.' });
          return;
        }

        // Set globalRole: 'admin'
        await this.chatService.updateUserProfile(data.username, { globalRole: 'admin' });

        await this.notificationService.createPromotedNotification(
          data.username,
          moderator,
          room.name,
          'admin'
        );

        this.server.emit('userPromoted', {
          username: data.username,
          role: 'admin',
          by: moderator,
        });

        // Broadcast updated users/roles for the room so clients refresh
        this.server.to(room.name).emit('updateUsers', await this.chatService.getUsersInRoomWithRoles(room.name));
        return;
      }

      // If data.role === 'member' and target is global admin -> treat as demote from admin (only owner allowed)
      if (data.role === 'member' && targetUserDoc.globalRole === 'admin') {
        if (!isPlatformOwner) {
          client.emit('error', { message: 'Only the platform owner can remove global admin status.' });
          return;
        }

        await this.chatService.updateUserProfile(data.username, { globalRole: 'user' });

        await this.notificationService.createPromotedNotification(
          data.username,
          moderator,
          room.name,
          'admin_removed'
        );

        this.server.emit('userPromoted', {
          username: data.username,
          role: 'admin_removed',
          by: moderator,
        });

        this.server.to(room.name).emit('updateUsers', await this.chatService.getUsersInRoomWithRoles(room.name));
        return;
      }

      // Room-level promotions/demotions: moderator/member
      if (data.role === 'moderator') {
        await this.chatService.promoteUser(room.name, data.username, 'moderator');

        await this.notificationService.createPromotedNotification(
          data.username,
          moderator,
          room.name,
          'moderator'
        );

        this.server.to(room.name).emit('userPromoted', {
          username: data.username,
          role: 'moderator',
          by: moderator
        });

        this.server.to(room.name).emit('updateUsers', await this.chatService.getUsersInRoomWithRoles(room.name));
        return;
      }

      if (data.role === 'member') {
        // handle removal of moderator role in room (if exists)
        await this.chatService.promoteUser(room.name, data.username, 'member');

        await this.notificationService.createPromotedNotification(
          data.username,
          moderator,
          room.name,
          'member'
        );

        this.server.to(room.name).emit('userPromoted', {
          username: data.username,
          role: 'member',
          by: moderator
        });

        this.server.to(room.name).emit('updateUsers', await this.chatService.getUsersInRoomWithRoles(room.name));
        return;
      }

    } catch (error) {
      SecurityLogger.logError(error, { event: 'promoteUser', user: client.data.user?.username });
      client.emit('error', { message: 'Failed to change user role' });
    }
  }


}
