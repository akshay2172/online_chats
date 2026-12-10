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

      const permission = await this.moderationPermissionService.canKick(moderator, targetUsername, roomDoc);
      if (!permission.allowed) {
        client.emit('error', { message: permission.reason });
        if (permission.code === 'insufficient_rank') {
          SecurityLogger.logSuspiciousActivity(moderator, ip, 'Unauthorized kick attempt', {
            room,
            targetUser: targetUsername,
          });
        }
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
      await this.chatService.logModerationAction('kick', moderator, targetUsername, room, data.reason);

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
      if (!await this.authorizeRoomAccess(client, room)) {
        const actorWeight = await this.chatService.getUserHierarchyWeight(moderator, room);
        const targetWeight = await this.chatService.getUserHierarchyWeight(username, room);
        const actorIsBanned = await this.chatService.isUserBanned(room, moderator);
        const actorIsPlatformBanned = await this.chatService.isPlatformBanned(moderator);
        const actorIsGlobalStaff = this.chatService.isOwner(moderator) || await this.chatService.isGlobalModOrAdmin(moderator);
        const actorIsRoomMember = roomDoc.members?.includes(moderator) || roomDoc.createdBy === moderator;
        if (!roomDoc.isActive || actorWeight <= 0 || actorWeight <= targetWeight || actorIsBanned || actorIsPlatformBanned || (!actorIsGlobalStaff && !actorIsRoomMember)) {
          client.emit('error', { status: 403, message: 'You are not authorized to moderate this room.' });
          return;
        }
      }

      const permission = await this.moderationPermissionService.canBan(moderator, username, roomDoc);
      if (!permission.allowed) {
        client.emit('error', { message: permission.reason });
        if (permission.code === 'insufficient_rank') {
          SecurityLogger.logSuspiciousActivity(moderator, ip, 'Unauthorized ban attempt', {
            room,
            targetUser: username,
          });
        }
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
      await this.chatService.logModerationAction(
        'ban',
        moderator,
        username,
        room,
        data.reason,
        ban._id.toString(),
      );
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

      const permission = await this.moderationPermissionService.canMute(moderator, targetUsername, roomDoc);
      if (!permission.allowed) {
        client.emit('error', { message: permission.reason });
        if (permission.code === 'insufficient_rank') {
          SecurityLogger.logSuspiciousActivity(moderator, ip, 'Unauthorized mute attempt', {
            room,
            targetUser: targetUsername,
          });
        }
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
      await this.chatService.logModerationAction(
        'mute',
        moderator,
        targetUsername,
        room,
        reason,
        mute.id,
      );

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

      const permission = await this.moderationPermissionService.canUnmute(
        moderator,
        targetUsername,
        roomDoc,
      );
      if (!permission.allowed) {
        client.emit('error', { message: permission.reason });
        if (permission.code === 'insufficient_rank') {
          SecurityLogger.logSuspiciousActivity(moderator, ip, 'Unauthorized unmute attempt', {
            room,
            targetUser: targetUsername,
          });
        }
        return;
      }

      await this.chatService.unmuteUser(room, targetUsername);
      await this.chatService.logModerationAction(
        'unmute',
        moderator,
        targetUsername,
        room,
        permission.recordReason,
        permission.relatedRecordId,
      );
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

      const permission = await this.moderationPermissionService.canUnban(moderator, username, roomDoc);
      if (!permission.allowed) {
        client.emit('error', { message: permission.reason });
        return;
      }

      await this.chatService.unbanUserFromRoom(room, username);
      await this.chatService.logModerationAction(
        'unban',
        moderator,
        username,
        room,
        data.reason,
        permission.relatedRecordId,
      );

      this.server.to(room).emit('userUnbanned', { username, by: moderator });

      const notification = await this.notificationService.createUnbannedNotification(
        username,
        room,
        moderator
      );
      const targetSocketIds = await this.chatService.getUserSocketIds(username);
      const notificationPayload = typeof notification.toObject === 'function'
        ? notification.toObject()
        : notification;
      for (const socketId of targetSocketIds) {
        this.server.to(socketId).emit('notificationCreated', notificationPayload);
      }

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

      const bannedUser = await this.chatService.banUserPlatform(targetUsername, true);
      if (!bannedUser) {
        client.emit('error', { message: 'Target user not found.' });
        return;
      }

      // Disconnect the banned user from all rooms
      for (const [, socket] of this.server.sockets.sockets) {
        const authSocket = socket as AuthenticatedSocket;
        if (authSocket.data.user?.username === targetUsername) {
          authSocket.disconnect(true);
        }
      }

      await this.chatService.logModerationAction(
        'platform_ban',
        moderator,
        targetUsername,
        'PLATFORM',
        data.reason,
      );
      await this.notificationService.createPlatformBannedNotification(
        targetUsername,
        moderator,
        data.reason
      );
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
        const actorWeight = await this.chatService.getUserHierarchyWeight(moderator, room.name);
        const targetWeight = await this.chatService.getUserHierarchyWeight(data.username, room.name);
        const actorIsBanned = await this.chatService.isUserBanned(room.name, moderator);
        const actorIsPlatformBanned = await this.chatService.isPlatformBanned(moderator);
        const actorIsGlobalStaff = this.chatService.isOwner(moderator) || await this.chatService.isGlobalModOrAdmin(moderator);
        const actorIsRoomMember = room.members?.includes(moderator) || room.createdBy === moderator;
        if (!room.isActive || actorWeight <= 0 || actorWeight <= targetWeight || actorIsBanned || actorIsPlatformBanned || (!actorIsGlobalStaff && !actorIsRoomMember)) {
          client.emit('error', { status: 403, message: 'You are not authorized to moderate this room.' });
          return;
        }
      }

      const isPlatformOwner = this.chatService.isOwner(moderator);
      if (this.chatService.isOwner(data.username) && !isPlatformOwner) {
        client.emit('error', { message: 'You cannot change the platform owner\'s role.' });
        SecurityLogger.logSuspiciousActivity(
          moderator,
          client.handshake.address,
          'Attempted role change on Owner',
          { room: data.room, targetUser: data.username, targetRole: data.role },
        );
        return;
      }
      const isGlobalMod = await this.chatService.isGlobalModOrAdmin(moderator);
      const isRoomOwner = room.createdBy === moderator;
      let targetUserDoc;
      if (data.role === 'moderator') {
        const permission = await this.moderationPermissionService.canPromote(
          moderator,
          data.username,
          room,
        );
        if (!permission.allowed) {
          client.emit('error', { message: permission.reason });
          if (permission.code === 'insufficient_rank') {
            SecurityLogger.logSuspiciousActivity(
              moderator,
              client.handshake.address,
              'Unauthorized promote attempt',
              { room: data.room, targetUser: data.username, targetRole: data.role },
            );
          }
          return;
        }
        targetUserDoc = permission.targetUser;
      } else {
        if (!isPlatformOwner && !isRoomOwner && !isGlobalMod) {
          client.emit('error', { message: 'You do not have permission to change user roles.' });
          SecurityLogger.logSuspiciousActivity(moderator, client.handshake.address, 'Unauthorized promote attempt', {
            room: data.room,
            targetUser: data.username,
            targetRole: data.role,
          });
          return;
        }
        targetUserDoc = await this.chatService.getUserByUsername(data.username);
        if (!targetUserDoc) {
          client.emit('error', { message: 'Target user not found' });
          return;
        }
        if (!targetUserDoc.isVerified) {
          client.emit('error', { message: 'Only users with verified emails can be promoted to moderator or admin.' });
          return;
        }
        if (
          data.role !== 'member' &&
          await this.chatService.isPlatformBanned(data.username)
        ) {
          client.emit('error', { message: 'Cannot promote a banned or suspended user.' });
          return;
        }
        if (await this.chatService.isUserBanned(room.name, data.username)) {
          client.emit('error', { message: 'Target user is banned from the room.' });
          return;
        }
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
        await this.chatService.logModerationAction('promote_admin', moderator, data.username, 'PLATFORM', undefined, undefined, 'platform');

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
        await this.chatService.logModerationAction('demote_admin', moderator, data.username, 'PLATFORM', undefined, undefined, 'platform');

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
        const promotedRoom = await this.chatService.promoteUser(room.name, data.username, 'moderator');
        if (!promotedRoom) {
          client.emit('error', { message: 'User must be a room member before promotion.' });
          return;
        }
        await this.chatService.logModerationAction('promote_moderator', moderator, data.username, room.name);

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
        await this.chatService.logModerationAction('demote_moderator', moderator, data.username, room.name);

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
