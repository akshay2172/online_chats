import { SubscribeMessage, MessageBody, ConnectedSocket, Ack } from '@nestjs/websockets';
import { AuthenticatedSocket } from '../../../middleware/socket-auth.middleware';
import { InputSanitizer } from '../../utils/input-sanitizer';
import { SecurityLogger } from '../../utils/security-logger';
import { ChatService, RoomCreationError } from '../chat.service';
import * as Dto from '../dto/chat.dto';


import { ChatGatewayBase } from './chat.gateway-base';

export abstract class ChatGatewayRoomHandlers extends ChatGatewayBase {
  @SubscribeMessage('loadOlderRoomMessages')
  async handleLoadOlderRoomMessages(
    @MessageBody() data: Dto.LoadRoomMessagesDto,
    @ConnectedSocket() client: AuthenticatedSocket,
    @Ack() ack?: (response: { success: boolean; messages?: any[]; hasMore?: boolean; message?: string }) => void,
  ) {
    const fail = (message: string, status?: number) => {
      if (ack) ack({ success: false, message });
      else client.emit('error', { status, message });
    };

    try {
      const access = await this.authorizeRoomAccess(client, data.room);
      if (!access) return fail('You cannot load messages from this room.', 403);

      const pageSize = 100;
      const skip = Math.max(0, Math.floor(data.skip || 0));
      const page = await this.chatService.getMessages(access.name, pageSize + 1, skip, access.username);
      ack?.({
        success: true,
        messages: page.slice(0, pageSize).reverse(),
        hasMore: page.length > pageSize,
      });
    } catch {
      fail('Failed to load older messages.');
    }
  }

  @SubscribeMessage('joinRoom')
  async handleJoinRoom(
    @MessageBody() data: Dto.JoinRoomDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      // --- SECURITY FIX: Guest Identity Segregation ---
      let username = client.data.user?.username;
      const isGuest = client.data.user?.type === 'guest';
      let guestIdentity: { guestId: string; username: string; guestToken?: string } | null = null;
      const ip = client.handshake.address;

      if (!data.room || data.room === 'undefined') {
        client.emit('error', { message: 'Invalid room ID' });
        return;
      }
      const room = InputSanitizer.sanitizeRoomName(data.room);

      if (isGuest) {
        if (!data.username && !data.guestId) {
          client.emit('error', { message: 'Username required for guests' });
          return;
        }
        if (typeof this.chatService.resolveGuestSession === 'function') {
          const resolved = await this.chatService.resolveGuestSession({
            requestedUsername: data.username,
            guestId: data.guestId,
            guestToken: data.guestToken,
            ip,
            userAgent: typeof client.handshake.headers?.['user-agent'] === 'string'
              ? client.handshake.headers['user-agent']
              : undefined,
            room,
          });
          if (!resolved?.ok || !resolved.guestId || !resolved.username) {
            client.emit('error', { status: 403, message: resolved?.error || 'Guest session could not be created.' });
            return;
          }
          guestIdentity = {
            guestId: resolved.guestId,
            username: resolved.username,
            guestToken: resolved.guestToken,
          };
          username = resolved.username;
        } else {
          // Fallback used by older unit-test stubs without the guest registry.
          if (!data.username) {
            client.emit('error', { message: 'Username required for guests' });
            return;
          }
          const cleanName = data.username.replace(/^Guest_/i, '');
          username = `Guest_${InputSanitizer.sanitizeUsername(cleanName)}`;
          guestIdentity = { guestId: `legacy-${username}`, username };
        }
        client.data.user!.guestId = guestIdentity.guestId;
        client.data.user!.username = username;
        client.data.user!.type = 'guest';
      }
      // ------------------------------------------------
      let country = InputSanitizer.sanitizeText(data.country, 50);
      let gender = InputSanitizer.sanitizeGender(data.gender);

      const identity = client.data.user;
      let authenticatedUser: Awaited<ReturnType<ChatService['getUserById']>> = null;
      if (!isGuest) {
        if (!identity?.userId || !username) {
          client.emit('error', { status: 401, message: 'Authentication required' });
          return;
        }
        authenticatedUser = await this.chatService.getUserById(identity.userId);
        if (!authenticatedUser || authenticatedUser.username !== username) {
          client.emit('error', { status: 401, message: 'Authentication required' });
          return;
        }
        username = authenticatedUser.username;
        // Registered profile details come from the database, never from the payload.
        gender = InputSanitizer.sanitizeGender(authenticatedUser.gender);
        country = InputSanitizer.sanitizeText(authenticatedUser.country || '', 50);
      }
      const avatar = isGuest ? data.avatar : authenticatedUser?.avatar || undefined;

      // Resolve the room before checking membership or joining it.
      let roomDoc = await this.chatService.getRoomByName(room);
      if (roomDoc && !roomDoc.isActive) {
        client.emit('error', { message: 'Room is no longer active' });
        return;
      }

      // --- ðŸ›¡ï¸ 1. Check Platform-Level Ban (Registered Users Only) ---
      if (!isGuest) {
        const isPlatformBanned = await this.chatService.isPlatformBanned(username);
        if (isPlatformBanned) {
          client.emit('error', { message: 'Your account has been banned from the platform.' });
          return;
        }
      }

      // --- 🚫 2. Check Room-Level Ban ---
      const isBanned = await this.chatService.isUserBanned(
        room,
        username,
        isGuest ? guestIdentity?.guestId : undefined,
      );
      if (isBanned) {
        client.emit('error', { message: 'You are banned from this room', bannedRoom: isGuest ? undefined : room });
        return;
      }

      // Only the built-in public lobby may be bootstrapped on join.
      // Custom rooms must be created explicitly via `createRoom`.
      if (/^general$/i.test(room)) {
        // Also repairs older General records that were attributed to the first joiner.
        roomDoc = await this.chatService.findOrCreatePublicRoom();
      } else if (!roomDoc) {
        client.emit('error', { status: 404, message: 'Room not found' });
        return;
      }

      // Re-check after the atomic upsert: a concurrent request may have
      // created a private room while this join request was in flight.
      if (roomDoc.type === 'private') {
        if (isGuest) {
          client.emit('error', { status: 403, message: 'Forbidden: private rooms require membership' });
          return;
        }
        const isMember = authenticatedUser &&
          roomDoc.members?.includes(authenticatedUser.username);
        if (!isMember) {
          client.emit('error', { status: 403, message: 'Forbidden: you are not a member of this private room' });
          return;
        }
      }

      if (!isGuest && roomDoc.type === 'public') {
        await this.chatService.addMemberToRoom(room, username);
      }

      // Join Socket.io room
      client.join(room);
      if (isGuest && guestIdentity) {
        client.data.user!.username = username;
        client.data.user!.type = 'guest';
        client.data.user!.guestId = guestIdentity.guestId;
        if (typeof this.chatService.registerGuestSocket === 'function') {
          await this.chatService.registerGuestSocket(guestIdentity.guestId, client.id);
        }
        if (guestIdentity.guestToken) {
          client.emit('guestSession', {
            guestId: guestIdentity.guestId,
            guestToken: guestIdentity.guestToken,
            username,
            room,
          });
        }
      }

      // Fetch displayName from DB for registered users
      let displayName = data.displayName || username;
      if (!isGuest) {
        const dbUser = await this.chatService.getUserWithRole(username);
        if (dbUser?.displayName) displayName = dbUser.displayName;
      }

      // Prune stale entries across all Socket.IO nodes before adding presence.
      const existingUsers = await this.chatService.getUsersInRoom(room);
      const connectedRoomSockets = await this.server.in(room).fetchSockets();
      const connectedSocketIds = new Set(connectedRoomSockets.map(socket => socket.id));
      for (const existing of existingUsers) {
        if (!connectedSocketIds.has(existing.socketId)) {
          await this.chatService.removeStaleSocketEntry(room, existing.socketId);
        }
      }
      const alreadyPresent = (await this.chatService.getUsersInRoom(room))
        .some(existing => existing.name === username);

      // Add to active users in memory
      await this.chatService.addUserToRoom(room, {
        name: username,
        displayName,
        gender,
        country,
        socketId: client.id,
        isActive: true,
        avatar,
        status: 'online',
        identityType: isGuest ? 'guest' : 'registered',
        ...(isGuest && guestIdentity ? { guestId: guestIdentity.guestId } : {}),
      });

      if (isGuest && guestIdentity && typeof this.chatService.updateGuestProfile === 'function') {
        await this.chatService.updateGuestProfile(guestIdentity.guestId, {
          username,
          displayName,
          avatar,
          gender,
          country,
          currentRoom: room,
          online: true,
        });
      }

      // Update Database Status
      if (!isGuest) await this.chatService.updateUserStatus(username, 'online');

      // Load Messages & Data
      const messages = await this.chatService.getMessages(room, 100, 0, username);
      client.emit('loadMessages', messages.reverse());

      const pinnedMessages = await this.chatService.getPinnedMessages(room, username);
      client.emit('loadPinnedMessages', pinnedMessages);

      if (!isGuest) {
        const unreadCount = await this.chatService.getUnreadCount(room, username);
        client.emit('unreadCount', unreadCount);
      }

      // Broadcast to Room
      if (!alreadyPresent) {
        this.server.to(room).emit('userEvent', { type: 'join', username, avatar });
      }
      this.server.to(room).emit('updateUsers', await this.chatService.getUsersInRoomWithRoles(room));

      // ✅ Tell the client exactly what their username resolved to!
      client.emit('roomJoined', {
        room,
        username,
        isGuest,
        ...(isGuest && guestIdentity ? { guestId: guestIdentity.guestId } : {}),
      });

      // Emit room info for the client
      if (roomDoc) {
        client.emit('historyPermission', { room, allowed: !!authenticatedUser && this.canClearRoom(roomDoc, authenticatedUser) });
        client.emit('roomInfo', {
          name: roomDoc.name,
          displayName: roomDoc.displayName || roomDoc.name,
          description: roomDoc.description,
          type: roomDoc.type,
          avatar: roomDoc.avatar,
        });
      } else if (room === 'general') {
        client.emit('roomInfo', {
          name: 'general',
          displayName: 'General',
          description: 'General public room',
          type: 'public',
        });
      }

    } catch (error) {
      SecurityLogger.logError(error, { event: 'joinRoom', user: client.data.user?.username });
      client.emit('error', { message: error instanceof Error ? error.message : 'Unknown error' });
    }
  }



  @SubscribeMessage('getRoomInfo')
  async handleGetRoomInfo(
    @MessageBody() data: Dto.RoomInfoDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      if (!data.room || data.room === 'undefined') return;
      const roomName = InputSanitizer.sanitizeRoomName(data.room);
      const roomDoc = await this.chatService.getRoomByName(roomName);

      if (roomDoc && (await this.authorizeRoomAccess(client, roomName))) {
        client.emit('roomInfo', {
          name: roomDoc.name,
          displayName: roomDoc.displayName || roomDoc.name,
          description: roomDoc.description,
          type: roomDoc.type,
          avatar: roomDoc.avatar,
        });
      } else if (roomName === 'general') {
        client.emit('roomInfo', {
          name: 'general',
          displayName: 'General',
          description: 'General public room',
          type: 'public',
        });
      }
    } catch (error) {
      SecurityLogger.logError(error, { event: 'getRoomInfo', user: client.data.user?.username });
    }
  }


  @SubscribeMessage('getRooms')
  async handleGetRooms(@ConnectedSocket() client: AuthenticatedSocket) {
    try {
      const rooms = await this.chatService.getRoomsVisibleToUser(client.data.user?.username);
      client.emit('roomsList', rooms.map(room => this.serializeRoom(room)));

      // Also send room count info for the current user
      const username = client.data.user?.username;
      if (username) {
        const roomCount = await this.chatService.getUserRoomCount(username);
        client.emit('roomCountInfo', roomCount);
      }
    } catch (error) {
      SecurityLogger.logError(error, { event: 'getRooms', user: client.data.user?.username });
      client.emit('error', { message: 'Failed to get rooms' });
    }
  }


  @SubscribeMessage('getRoomById')
  async handleGetRoomById(@MessageBody() data: Dto.RoomIdDto, @ConnectedSocket() client: AuthenticatedSocket) {
    try {
      const room = await this.chatService.getRoomById(data.roomId);
      if (!room) {
        client.emit('error', { message: 'Room not found' });
        return;
      }
      const access = await this.authorizeRoomAccess(client, room.name);
      if (!access) {
        client.emit('error', { status: 403, message: 'Forbidden' });
        return;
      }
      client.emit('roomInfo', {
        _id: room._id.toString(),
        name: room.name,
        displayName: room.displayName || room.name,
        description: room.description,
        type: room.type,
      });
    } catch (err) {
      client.emit('error', { message: 'Failed to fetch room' });
    }
  }

  @SubscribeMessage('createRoom')
  async handleCreateRoom(
    @MessageBody() data: Dto.CreateRoomDto,
    @ConnectedSocket() client: AuthenticatedSocket,
    @Ack() ack?: (response: { success: boolean; message?: string }) => void,
  ) {
    const fail = (message: string, status?: number) => {
      if (ack) {
        ack({ success: false, message });
      } else {
        client.emit('error', { status, message });
      }
    };

    try {
      const identity = client.data.user;
      if (identity?.type !== 'access' || !identity.userId || !identity.username) {
        return fail('Guests cannot create rooms. Please register an account.');
      }

      const authenticatedUser = await this.chatService.getUserById(identity.userId);
      if (!authenticatedUser || authenticatedUser.username !== identity.username) {
        return fail('Authentication required', 401);
      }
      const username = authenticatedUser.username;

      const roomName = InputSanitizer.sanitizeRoomName(data.name);
      const description = data.description
        ? InputSanitizer.sanitizeText(data.description, 500)
        : '';
      const roomType: 'public' | 'private' =
        data.type === 'private' || data.isPrivate === true ? 'private' : 'public';

      const room = await this.chatService.createRoom({
        name: roomName,
        description,
        type: roomType,
        createdBy: username,
      });

      const serializedRoom = this.serializeRoom(room);
      ack?.({ success: true });
      client.emit('roomCreated', serializedRoom);
      if (Array.isArray((room as any).__awards) && (room as any).__awards.length) {
        await this.notifyBadgeAwards(username, (room as any).__awards);
      }

      try {
        const roomCount = await this.chatService.getUserRoomCount(username);
        client.emit('roomCountInfo', roomCount);

        if (room.type === 'public') {
          this.server.emit(
            'roomListUpdated',
            (await this.chatService.getAllPublicRooms()).map(publicRoom => this.serializeRoom(publicRoom)),
          );
        } else {
          client.emit(
            'roomsList',
            (await this.chatService.getRoomsVisibleToUser(username)).map(visibleRoom => this.serializeRoom(visibleRoom)),
          );
        }
      } catch (error) {
        SecurityLogger.logError(error, { event: 'refreshRoomListsAfterCreate', user: username });
        client.emit('error', {
          message: 'Room was created, but the room list could not be refreshed. Reopen the Rooms panel to refresh it.',
        });
      }
    } catch (error) {
      SecurityLogger.logError(error, { event: 'createRoom', user: client.data.user?.username });
      const message = error instanceof RoomCreationError
        ? error.message
        : error instanceof Error && /Invalid room|Room name/i.test(error.message)
          ? error.message
          : 'Failed to create room';
      fail(message);
    }
  }



  @SubscribeMessage('updateRoom')
  async handleUpdateRoom(
    @MessageBody() data: Dto.UpdateRoomDto,
    @ConnectedSocket() client: AuthenticatedSocket,
    @Ack() ack?: (response: { success: boolean; message?: string }) => void,
  ) {
    const fail = (message: string, status?: number) => {
      if (ack) ack({ success: false, message });
      else client.emit('error', { status, message });
    };

    try {
      const identity = client.data.user;
      if (identity?.type !== 'access' || !identity.userId || !identity.username) {
        return fail('Authentication required to edit a room.', 401);
      }
      const actor = await this.chatService.getUserById(identity.userId);
      if (!actor || actor.username !== identity.username) return fail('Authentication required.', 401);

      const room = await this.chatService.getRoomById(data.roomId);
      if (!room || !room.isActive) return fail('Room not found.', 404);

      const isSystemRoom = !!room.isSystemRoom || /^general$/i.test(room.name);
      const isPlatformOwner = this.chatService.isOwner(actor.username);
      const isPlatformAdmin = actor.globalRole === 'admin';
      const isRoomMember = room.members?.includes(actor.username) || room.createdBy === actor.username;
      const isRoomModerator = room.moderators?.includes(actor.username);
      const canEdit = isSystemRoom
        ? isPlatformOwner || isPlatformAdmin
        : isPlatformOwner || room.createdBy === actor.username
          || (isRoomMember && (isPlatformAdmin || actor.globalRole === 'global_mod' || isRoomModerator));
      if (!canEdit) return fail('You are not allowed to edit this room.', 403);

      const updates: { displayName?: string; description?: string; avatar?: string } = {};
      if (data.displayName !== undefined) updates.displayName = InputSanitizer.sanitizeRoomName(data.displayName);
      if (data.description !== undefined) updates.description = InputSanitizer.sanitizeText(data.description, 500);
      if (data.avatar !== undefined) {
        const avatar = data.avatar.trim();
        if (avatar && !avatar.startsWith('/uploads/') && !/^https:\/\//i.test(avatar)) {
          return fail('Room icon must use an HTTPS URL or an uploaded image.');
        }
        updates.avatar = avatar;
      }

      const updated = await this.chatService.updateRoom(data.roomId, updates);
      if (!updated) return fail('Room could not be updated.', 404);

      const payload = this.serializeRoom(updated);
      ack?.({ success: true });
      this.server.to(updated.name).emit('roomInfo', {
        name: updated.name,
        displayName: updated.displayName || updated.name,
        description: updated.description || '',
        type: updated.type,
        avatar: updated.avatar,
      });
      this.server.emit('roomUpdated', payload);
      if (updated.type === 'public') {
        this.server.emit('roomListUpdated', (await this.chatService.getAllPublicRooms()).map(room => this.serializeRoom(room)));
      }

      const recipients = new Set<string>([...(updated.members || []), actor.username]);
      for (const member of recipients) {
        const socketIds = await this.chatService.getUserSocketIds(member);
        if (!socketIds.length) continue;
        const rooms = (await this.chatService.getRoomsVisibleToUser(member)).map(room => this.serializeRoom(room));
        socketIds.forEach(socketId => this.server.to(socketId).emit('roomsList', rooms));
      }
    } catch (error) {
      SecurityLogger.logError(error, { event: 'updateRoom', user: client.data.user?.username });
      fail(error instanceof Error ? error.message : 'Failed to update room.');
    }
  }


  @SubscribeMessage('joinRoomById')
  async handleJoinRoomById(
    @MessageBody() data: Dto.JoinRoomByIdDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const identity = client.data.user;
      if (identity?.type !== 'access' || !identity.userId || !identity.username) {
        client.emit('error', { status: 401, message: 'Authentication required' });
        return;
      }
      const authenticatedUser = await this.chatService.getUserById(identity.userId);
      if (!authenticatedUser || authenticatedUser.username !== identity.username) {
        client.emit('error', { status: 401, message: 'Authentication required' });
        return;
      }
      const username = authenticatedUser.username;
      if (await this.chatService.isPlatformBanned(username)) {
        client.emit('error', { message: 'Your account is banned from the platform.' });
        return;
      }

      const room = await this.chatService.getRoomById(data.roomId);
      if (!room || !room.isActive) {
        client.emit('error', { status: 404, message: 'Room not found' });
        return;
      }

      // Check room-level ban
      const isBanned = await this.chatService.isUserBanned(room.name, username);
      if (isBanned) {
        client.emit('error', { message: 'You are banned from this room', bannedRoom: room.name });
        return;
      }

      // Check private room access â€” invite link only
      if (room.type === 'private') {
        const isMember = room.members?.includes(username);
        if (!isMember) {
          client.emit('error', { status: 403, message: 'Forbidden: you are not a member of this private room' });
          return;
        }
      }

      await this.chatService.addMemberToRoom(room.name, username);

      // Now join the room
      client.join(room.name);
      client.emit('historyPermission', { room: room.name, allowed: this.canClearRoom(room, authenticatedUser) });
      // Registered profile details come from the database, never from the payload.
      const displayName = authenticatedUser.displayName || authenticatedUser.username || username;

      await this.chatService.addUserToRoom(room.name, {
        name: username,
        displayName,
        gender: InputSanitizer.sanitizeGender(authenticatedUser.gender),
        country: InputSanitizer.sanitizeText(authenticatedUser.country || '', 50),
        socketId: client.id,
        isActive: true,
        avatar: authenticatedUser.avatar || undefined,
        status: 'online',
      });

      // send an acknowledgement to the joining client
      client.emit('joinedRoom', {
        roomId: room._id.toString(),
        roomName: room.name,
        type: room.type,
        members: await this.chatService.getUsersInRoomWithRoles(room.name),
      });

      // broadcast updateUsers and userJoined to other room members
      this.server.to(room.name).emit('updateUsers', await this.chatService.getUsersInRoomWithRoles(room.name));
      this.server.to(room.name).emit('userJoined', { username, room: room.name });
    } catch (error) {
      SecurityLogger.logError(error, { event: 'joinRoomById', user: client.data.user?.username });
      client.emit('error', { message: 'Failed to join room' });
    }
  }


  private canClearRoom(room: { name: string; isSystemRoom?: boolean; createdBy?: string },
    actor: { username: string; globalRole?: string }) {
    const system = room.isSystemRoom || /^general$/i.test(room.name);
    return this.chatService.isOwner?.(actor.username) || actor.globalRole === 'admin'
      || (!system && room.createdBy === actor.username);
  }

  @SubscribeMessage('clearRoomHistory')
  clearMyRoom(@MessageBody() data: Dto.RoomDto, @ConnectedSocket() client: AuthenticatedSocket) {
    return this.clearRoomFor(client, data.room, false);
  }

  @SubscribeMessage('clearRoomForEveryone')
  clearSharedRoom(@MessageBody() data: Dto.RoomDto, @ConnectedSocket() client: AuthenticatedSocket) {
    return this.clearRoomFor(client, data.room, true);
  }

  private async clearRoomFor(client: AuthenticatedSocket, name: string, everyone: boolean) {
    try {
      const identity = client.data.user;
      if (identity?.type !== 'access' || !identity.userId) throw new Error('Authentication required');
      const access = await this.authorizeRoomAccess(client, name);
      const actor = await this.chatService.getUserById(identity.userId);
      if (!access || !actor || actor.username !== access.username || await this.chatService.isPlatformBanned(actor.username) ||
          (everyone && !this.canClearRoom(access.room, actor))) throw new Error('Access denied');
      const through = await this.chatService.clearHistory('room', access.name, actor.username, everyone);
      const targets = everyone ? access.name : [client.id, ...await this.chatService.getUserSocketIds(actor.username)];
      this.server.to(targets).emit('roomHistoryCleared', { room: access.name, through });
    } catch (error) {
      SecurityLogger.logError(error, { event: 'clearRoomHistory', user: client.data.user?.username });
      client.emit('error', { message: 'Unable to clear room history.' });
    }
  }

  @SubscribeMessage('deleteRoom')
  async handleDeleteRoom(
    @MessageBody() data: Dto.DeleteRoomDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const room = await this.chatService.getRoomById(data.roomId);
      if (!room) {
        client.emit('error', { message: 'Room not found.' });
        return;
      }

      const identity = client.data.user;
      if (identity?.type !== 'access' || !identity.userId || !identity.username) {
        client.emit('error', { message: 'Authentication required to delete a room.' });
        return;
      }
      const actor = await this.chatService.getUserById(identity.userId);
      if (!actor || actor.username !== identity.username) {
        client.emit('error', { message: 'Authentication required to delete a room.' });
        return;
      }
      const requestUser = actor.username;

      if (room.isSystemRoom || /^general$/i.test(room.name)) {
        client.emit('error', { message: 'The general room cannot be deleted.' });
        return;
      }

      // ðŸ‘‘ Owner can delete ANY room regardless of ownership
      const isPlatformOwner = this.chatService.isOwner(requestUser);
      const canDelete = isPlatformOwner || room.createdBy === requestUser;
      if (!canDelete) {
        client.emit('error', { message: 'Only the room creator or platform owner can delete this room.' });
        return;
      }

      if (!await this.chatService.deleteRoom(data.roomId)) {
        client.emit('error', { message: 'Room unavailable.' });
        return;
      }

      const deletedPayload = { roomId: data.roomId, name: room.name };
      this.server.to(room.name).emit('roomDeleted', deletedPayload);
      if (!client.rooms.has(room.name)) client.emit('roomDeleted', deletedPayload);
      this.server.in(room.name).socketsLeave(room.name);
      this.server.emit('roomListUpdated', (await this.chatService.getAllPublicRooms()).map(publicRoom => this.serializeRoom(publicRoom)));

      // Refresh the room list and the created-room count for every member.
      // This also removes a deleted private room from other members' lists.
      try {
        const recipients = new Set<string>([...(room.members || []), requestUser]);
        for (const member of recipients) {
          const socketIds = await this.chatService.getUserSocketIds(member);
          if (socketIds.length === 0) continue;
          const visibleRooms = (await this.chatService.getRoomsVisibleToUser(member))
            .map(visibleRoom => this.serializeRoom(visibleRoom));
          socketIds.forEach(socketId => this.server.to(socketId).emit('roomsList', visibleRooms));
        }
        const roomCount = await this.chatService.getUserRoomCount(requestUser);
        client.emit('roomCountInfo', roomCount);
      } catch (error) {
        SecurityLogger.logError(error, { event: 'refreshRoomListsAfterDelete', user: requestUser });
      }
    } catch (error) {
      SecurityLogger.logError(error, { event: 'deleteRoom', user: client.data.user?.username });
      client.emit('error', { message: 'Failed to delete room' });
    }
  }



  // Moderation

  @SubscribeMessage('leaveRoom')
  async handleLeaveRoom(
    @MessageBody() data: Dto.RoomDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const username = client.data.user?.username;
      if (!username) {
        client.emit('error', { message: 'Authentication required' });
        return;
      }
      const room = InputSanitizer.sanitizeRoomName(data.room);
      const access = await this.authorizeRoomAccess(client, room);
      // Leaving is idempotent. A stale or repeated leave must not show an error.
      if (!access) return;

      client.leave(room);
      if (client.data.user?.type === 'guest' && client.data.user.guestId &&
        typeof this.chatService.updateGuestProfile === 'function') {
        await this.chatService.updateGuestProfile(client.data.user.guestId, { currentRoom: undefined });
      }
      const removedUsers = await this.chatService.removeUserFromRoom(room, client.id);
      if (removedUsers.length === 0) return;

      // Public membership is only a list, so drop it on leave to stop unbounded
      // growth. Private membership is access control and must stay.
      if (access.room.type === 'public' && !access.room.isSystemRoom) {
        await this.chatService.removeMemberFromRoom(room, username);
      }

      const remainingUsers = await this.chatService.getUsersInRoom(room);
      if (!remainingUsers.some(activeUser => activeUser.name === username)) {
        this.server.to(room).emit('userEvent', {
          type: 'leave',
          username: username,
        });
      }

      this.server.to(room).emit(
        'updateUsers',
        await this.chatService.getUsersInRoomWithRoles(room),
      );
    } catch (error) {
      SecurityLogger.logError(error, { event: 'leaveRoom', user: client.data.user?.username });
    }
  }

  // ==================== DM SYSTEM ====================


}
