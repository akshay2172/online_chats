import { SubscribeMessage, MessageBody, ConnectedSocket, Ack } from '@nestjs/websockets';
import { AuthenticatedSocket } from '../../../middleware/socket-auth.middleware';
import { InputSanitizer } from '../../utils/input-sanitizer';
import { SecurityLogger } from '../../utils/security-logger';
import * as Dto from '../dto/chat.dto';




import { ChatGatewayMessageHandlers } from './chat.gateway-messages';

export abstract class ChatGatewayModerationHandlers extends ChatGatewayMessageHandlers {
  private async disconnectPlatformTarget(target: { username?: string; guestId?: string }): Promise<void> {
    const matches = (socket: { data: AuthenticatedSocket['data'] }) => {
      const identity = socket.data.user;
      return target.guestId
        ? identity?.type === 'guest' && identity.guestId === target.guestId
        : identity?.type === 'access' && identity.username === target.username;
    };
    // Remove local sockets immediately and use the Redis adapter for peers.
    for (const [, socket] of this.server.sockets.sockets) {
      if (matches(socket as AuthenticatedSocket)) socket.disconnect(true);
    }
    try {
      if (typeof this.server.fetchSockets === 'function') {
        const sockets = await this.server.fetchSockets();
        for (const socket of sockets) {
          if (matches(socket)) socket.disconnect(true);
        }
      }
    } catch (error) {
      // The persisted ban and packet policy remain enforced if a peer is unavailable.
      SecurityLogger.logError(error, { event: 'disconnectPlatformTarget' });
    }
  }

  private rejectGuestActor(client: AuthenticatedSocket): boolean {
    if (client.data.user?.type === 'guest') {
      client.emit('error', { status: 403, message: 'Guests cannot perform moderation actions.' });
      return true;
    }
    return false;
  }

  private async resolveModerationTarget(
    room: string,
    data: { username?: string; guestId?: string },
  ): Promise<{ username: string; isGuest: boolean; guestId?: string } | null> {
    const rawUsername = typeof data.username === 'string' ? data.username.trim() : '';
    const rawGuestId = typeof data.guestId === 'string' ? data.guestId.trim() : '';
    const looksGuest = !!rawGuestId || /^Guest_/i.test(rawUsername);
    if (!looksGuest) {
      return { username: InputSanitizer.sanitizeUsername(rawUsername), isGuest: false };
    }
    let guest: { guestId: string; username: string; displayName?: string; ipHash?: string; fingerprint?: string } | null = null;
    if (typeof this.chatService.resolveGuestTarget === 'function') {
      guest = await this.chatService.resolveGuestTarget({
        guestId: rawGuestId || undefined,
        username: rawUsername || undefined,
        roomName: room,
      });
    }
    if (guest) {
      if (rawGuestId && guest.guestId !== rawGuestId) {
        return null;
      }
      return { username: guest.username, isGuest: true, guestId: guest.guestId };
    }
    // Allow unmute/unban of a stored guest ban record by its snapshot username.
    if (!/^[A-Za-z0-9_-]{1,50}$/.test(rawUsername)) return null;
    if (rawGuestId && !/^[A-Za-z0-9_-]{1,128}$/.test(rawGuestId)) return null;
    return { username: rawUsername, isGuest: true, guestId: rawGuestId || undefined };
  }

  private moderationLogDetails(
    target: { username: string; isGuest: boolean; guestId?: string },
    roomDoc?: any,
    expiresAt?: Date,
  ) {
    return {
      targetType: target.isGuest ? 'guest' as const : 'user' as const,
      ...(target.guestId ? { targetId: target.guestId } : {}),
      targetUsername: target.username,
      ...(roomDoc?._id ? { roomId: roomDoc._id.toString() } : {}),
      ...(expiresAt ? { expiresAt } : {}),
    };
  }

  @SubscribeMessage('setGlobalRole')
  async handleSetGlobalRole(
    @MessageBody() data: Dto.SetGlobalRoleDto,
    @ConnectedSocket() client: AuthenticatedSocket,
    @Ack() ack?: (response: { success: boolean; message?: string }) => void,
  ) {
    const fail = (message: string, status = 403) => {
      if (ack) ack({ success: false, message });
      else client.emit('error', { status, message });
    };

    try {
      const identity = client.data.user;
      if (identity?.type !== 'access' || !identity.userId || !identity.username) {
        return fail('Authentication required.', 401);
      }
      const actor = await this.chatService.getUserById(identity.userId);
      if (!actor || actor.username !== identity.username) return fail('Authentication required.', 401);
      if (!this.chatService.isOwner(actor.username)) return fail('Only the platform owner can change global roles.');

      const target = await this.chatService.getUserByUsername(data.username);
      if (!target) return fail('Target user not found.', 404);
      if (this.chatService.isOwner(target.username)) return fail('The platform owner role cannot be changed.');
      if (data.globalRole !== 'user' && !target.isVerified) {
        return fail('Only users with verified emails can receive global roles.');
      }

      const previousRole = target.globalRole || 'user';
      if (previousRole === data.globalRole) {
        ack?.({ success: true });
        return;
      }

      await this.chatService.updateUserProfile(target.username, { globalRole: data.globalRole });
      const action = data.globalRole === 'user'
        ? `demote_${previousRole === 'admin' ? 'global_admin' : 'global_mod'}`
        : `promote_${data.globalRole === 'admin' ? 'global_admin' : 'global_mod'}`;
      await this.chatService.logModerationAction(action, actor.username, target.username, 'PLATFORM', undefined, undefined, 'platform');
      const notificationRole = data.globalRole === 'user'
        ? previousRole === 'admin' ? 'admin_removed' : 'global_mod_removed'
        : data.globalRole;
      await this.notificationService.createPromotedNotification(target.username, actor.username, 'PLATFORM', notificationRole);

      for (const room of await this.chatService.getRoomsByUser(target.username)) {
        this.server.to(room.name).emit('updateUsers', await this.chatService.getUsersInRoomWithRoles(room.name));
      }
      this.server.emit('userPromoted', {
        username: target.username,
        role: data.globalRole,
        globalRole: data.globalRole,
        by: actor.username,
      });
      ack?.({ success: true });
    } catch (error) {
      SecurityLogger.logError(error, { event: 'setGlobalRole', user: client.data.user?.username });
      fail(error instanceof Error ? error.message : 'Failed to change global role.', 500);
    }
  }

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
      if (this.rejectGuestActor(client)) return;
      const ip = client.handshake.address;

      const room = InputSanitizer.sanitizeRoomName(data.room);
      const target = await this.resolveModerationTarget(room, data);
      if (!target) {
        client.emit('error', { message: 'Invalid moderation target.' });
        return;
      }
      const targetUsername = target.username;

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
        .filter(user => target.isGuest
          ? (target.guestId ? user.guestId === target.guestId : user.name === targetUsername)
          : user.name === targetUsername)
        .map(user => user.socketId);
      if (targetSocketIds.length > 0) {
        // Tell the kicked user before they leave the room, otherwise they never
        // receive the event and the UI keeps showing the room.
        this.server.to(targetSocketIds).emit('userKicked', { username: targetUsername, guestId: target.guestId, by: moderator });
        await this.server.in(targetSocketIds).socketsLeave(room);
      }

      if (target.isGuest) {
        for (const socketId of targetSocketIds) {
          await this.chatService.removeUserFromRoom(room, socketId);
        }
        if (targetSocketIds.length === 0) {
          await this.chatService.removeUserFromRoom(room, targetUsername);
        }
        if (target.guestId && typeof this.chatService.updateGuestProfile === 'function') {
          await this.chatService.updateGuestProfile(target.guestId, { currentRoom: undefined });
        }
      } else {
        await this.chatService.removeUserFromRoom(room, targetUsername);
      }
      this.server.to(room).emit('userKicked', { username: targetUsername, guestId: target.guestId, by: moderator });
      this.server.to(room).emit('updateUsers', await this.chatService.getUsersInRoomWithRoles(room));

      if (!target.isGuest) {
        await this.notificationService.createKickedNotification(targetUsername, moderator, room);
      }
      await this.chatService.logModerationAction(
        'kick',
        moderator,
        targetUsername,
        room,
        data.reason,
        undefined,
        'room',
        this.moderationLogDetails(target, roomDoc),
      );
      client.emit('moderationSuccess', {
        action: 'kick',
        username: targetUsername,
        guestId: target.guestId,
        message: `${targetUsername} was kicked from the room.`,
      });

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
      if (this.rejectGuestActor(client)) return;
      const ip = client.handshake.address;

      const room = InputSanitizer.sanitizeRoomName(data.room);
      const target = await this.resolveModerationTarget(room, data);
      if (!target) {
        client.emit('error', { message: 'Invalid moderation target.' });
        return;
      }
      const username = target.username;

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
      const ban = await this.chatService.banUserFromRoom(
        room,
        username,
        moderator,
        data.reason,
        data.duration,
        target.isGuest
          ? { targetType: 'guest', targetId: target.guestId, targetUsername: username }
          : { targetType: 'user', targetUsername: username },
      );

      // The denial dialog immediately requests the matching moderation record.
      await this.chatService.logModerationAction(
        'ban',
        moderator,
        username,
        room,
        data.reason,
        ban._id.toString(),
        'room',
        this.moderationLogDetails(target, roomDoc, ban.expiresAt),
      );

      const targetSocketIds = (await this.chatService.getUsersInRoom(room))
        .filter(user => target.isGuest
          ? (target.guestId ? user.guestId === target.guestId : user.name === username)
          : user.name === username)
        .map(user => user.socketId);
      const banPayload = {
        room,
        username,
        guestId: target.guestId,
        targetType: target.isGuest ? 'guest' : 'user',
        by: moderator,
        reason: data.reason,
        duration: data.duration,
        expiresAt: ban.expiresAt,
      };
      if (targetSocketIds.length > 0) {
        // The target leaves the Socket.IO room below, so send the event first.
        this.server.to(targetSocketIds).emit('userBanned', banPayload);
        await this.server.in(targetSocketIds).socketsLeave(room);
      }

      if (target.isGuest) {
        for (const socketId of targetSocketIds) {
          await this.chatService.removeUserFromRoom(room, socketId);
        }
        if (targetSocketIds.length === 0) {
          await this.chatService.removeUserFromRoom(room, username);
        }
        if (target.guestId && typeof this.chatService.updateGuestProfile === 'function') {
          await this.chatService.updateGuestProfile(target.guestId, { currentRoom: undefined });
        }
      } else {
        await this.chatService.removeUserFromRoom(room, username);
      }
      this.server.to(room).emit('userBanned', banPayload);
      this.server.to(room).emit('updateUsers', await this.chatService.getUsersInRoomWithRoles(room));

      if (!target.isGuest) {
        await this.notificationService.createBannedNotification(
          username,
          moderator,
          room,
          data.reason,
          data.duration,
        );
      }
      client.emit('moderationSuccess', {
        action: 'ban',
        username,
        guestId: target.guestId,
        message: `${username} was banned from the room.`,
      });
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
      if (this.rejectGuestActor(client)) return;
      const ip = client.handshake.address;

      const room = InputSanitizer.sanitizeRoomName(data.room);
      const reason = InputSanitizer.sanitizeText(data.reason, 1000).trim();
      if (!reason) {
        client.emit('error', { message: 'A reason is required to mute a user.' });
        return;
      }
      const target = await this.resolveModerationTarget(room, data);
      if (!target) {
        client.emit('error', { message: 'Invalid moderation target.' });
        return;
      }
      const targetUsername = target.username;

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
        target.isGuest ? target.guestId : undefined,
      );

      this.server.to(room).emit('userMuted', {
        username: targetUsername,
        guestId: target.guestId,
        targetType: target.isGuest ? 'guest' : 'user',
        by: moderator,
        reason,
        duration: data.duration,
        expiresAt: mute.expiresAt,
      });
      this.server.to(room).emit('updateUsers', await this.chatService.getUsersInRoomWithRoles(room));
      if (!target.isGuest) {
        await this.notificationService.createMutedNotification(
          targetUsername,
          moderator,
          room,
          reason,
          data.duration,
        );
      }
      await this.chatService.logModerationAction(
        'mute',
        moderator,
        targetUsername,
        room,
        reason,
        mute.id,
        'room',
        this.moderationLogDetails(target, roomDoc, mute.expiresAt),
      );
      client.emit('moderationSuccess', {
        action: 'mute',
        username: targetUsername,
        guestId: target.guestId,
        message: `${targetUsername} was muted in the room.`,
      });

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
      if (this.rejectGuestActor(client)) return;
      const ip = client.handshake.address;

      const room = InputSanitizer.sanitizeRoomName(data.room);
      const target = await this.resolveModerationTarget(room, data);
      if (!target) {
        client.emit('error', { message: 'Invalid moderation target.' });
        return;
      }
      const targetUsername = target.username;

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

      await this.chatService.unmuteUser(room, targetUsername, target.isGuest ? target.guestId : undefined);
      await this.chatService.logModerationAction(
        'unmute',
        moderator,
        targetUsername,
        room,
        permission.recordReason,
        permission.relatedRecordId,
        'room',
        this.moderationLogDetails(target, roomDoc),
      );
      if (!target.isGuest) {
        await this.notificationService.createUnmutedNotification(targetUsername, room, moderator);
      }

      this.server.to(room).emit('userUnmuted', { username: targetUsername, guestId: target.guestId, by: moderator });
      this.server.to(room).emit('updateUsers', await this.chatService.getUsersInRoomWithRoles(room));
      client.emit('moderationSuccess', {
        action: 'unmute',
        username: targetUsername,
        guestId: target.guestId,
        message: `${targetUsername} was unmuted in the room.`,
      });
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
      if (this.rejectGuestActor(client)) return;

      const room = InputSanitizer.sanitizeRoomName(data.room);
      const target = await this.resolveModerationTarget(room, data);
      if (!target) {
        client.emit('error', { message: 'Invalid moderation target.' });
        return;
      }
      const username = target.username;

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

      await this.chatService.unbanUserFromRoom(room, username, target.isGuest ? target.guestId : undefined);
      await this.chatService.logModerationAction(
        'unban',
        moderator,
        username,
        room,
        data.reason,
        permission.relatedRecordId,
        'room',
        this.moderationLogDetails(target, roomDoc),
      );

      this.server.to(room).emit('userUnbanned', { username, guestId: target.guestId, by: moderator });

      if (!target.isGuest) {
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
      }

      client.emit('unbanSuccess', { username, guestId: target.guestId, room });
      client.emit('moderationSuccess', {
        action: 'unban',
        username,
        guestId: target.guestId,
        message: `${username} was unbanned from the room.`,
      });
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
      if (this.rejectGuestActor(client)) return;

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
      if (this.rejectGuestActor(client)) return;

      const rawTarget = typeof data.username === 'string' ? data.username.trim() : '';
      const rawGuestId = typeof data.guestId === 'string' ? data.guestId.trim() : '';
      const looksGuest = !!rawGuestId || /^Guest_/i.test(rawTarget);
      if (looksGuest) {
        const isActorOwner = this.chatService.isOwner(moderator);
        const isGlobalMod = await this.chatService.isGlobalModOrAdmin(moderator);
        if (!isActorOwner && !isGlobalMod) {
          client.emit('error', { message: 'Only global moderators and admins can platform-ban users.' });
          SecurityLogger.logSuspiciousActivity(
            moderator, client.handshake.address,
            'Unauthorized platform ban attempt', { targetUser: rawTarget }
          );
          return;
        }
        const guest = typeof this.chatService.resolveGuestTarget === 'function'
          ? await this.chatService.resolveGuestTarget({
              guestId: rawGuestId || undefined,
              username: rawTarget || undefined,
            })
          : null;
        if (!guest || (rawGuestId && guest.guestId !== rawGuestId)) {
          client.emit('error', { message: 'Guest user not found.' });
          return;
        }
        const ban = await this.chatService.banGuestPlatform(guest, moderator, data.reason, data.duration);

        await this.disconnectPlatformTarget({ guestId: guest.guestId });

        await this.chatService.logModerationAction(
          'platform_ban',
          moderator,
          guest.username,
          'PLATFORM',
          data.reason,
          ban?._id?.toString(),
          'platform',
          {
            targetType: 'guest',
            targetId: guest.guestId,
            targetUsername: guest.username,
            ...(ban?.expiresAt ? { expiresAt: ban.expiresAt } : {}),
          },
        );
        client.emit('platformBanSuccess', {
          username: guest.username,
          guestId: guest.guestId,
          targetType: 'guest',
        });
        client.emit('moderationSuccess', {
          action: 'platform_ban',
          username: guest.username,
          guestId: guest.guestId,
          message: `${guest.username} was banned from the platform.`,
        });
        SecurityLogger.logUserBanned(moderator, guest.username, 'PLATFORM', data.reason);
        return;
      }

      const targetUsername = InputSanitizer.sanitizeUsername(rawTarget);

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

      await this.disconnectPlatformTarget({ username: targetUsername });

      await this.chatService.logModerationAction(
        'platform_ban',
        moderator,
        targetUsername,
        'PLATFORM',
        data.reason,
        bannedUser.platformBanRef,
        'platform',
        { targetType: 'user', targetUsername },
      );
      await this.notificationService.createPlatformBannedNotification(
        targetUsername,
        moderator,
        data.reason
      );
      client.emit('platformBanSuccess', { username: targetUsername, targetType: 'user' });
      client.emit('moderationSuccess', {
        action: 'platform_ban',
        username: targetUsername,
        message: `${targetUsername} was banned from the platform.`,
      });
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
      if (this.rejectGuestActor(client)) return;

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
      } else {
        const permission = await this.moderationPermissionService.canDemote(moderator, data.username, room);
        if (!permission.allowed) {
          client.emit('error', { message: permission.reason });
          if (permission.code === 'insufficient_rank' || permission.code === 'hierarchy_violation') {
            SecurityLogger.logSuspiciousActivity(
              moderator,
              client.handshake.address,
              'Unauthorized role demotion attempt',
              { room: data.room, targetUser: data.username, targetRole: data.role },
            );
          }
          return;
        }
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
