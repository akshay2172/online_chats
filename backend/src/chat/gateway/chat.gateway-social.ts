import { SubscribeMessage, MessageBody, ConnectedSocket } from '@nestjs/websockets';
import { AuthenticatedSocket } from '../../../middleware/socket-auth.middleware';
import { SecurityLogger } from '../../utils/security-logger';
import * as Dto from '../dto/chat.dto';







import { ChatGatewayProfileHandlers } from './chat.gateway-profiles';

export abstract class ChatGatewaySocialHandlers extends ChatGatewayProfileHandlers {
  @SubscribeMessage('blockUser')
  async handleBlockUser(
    @MessageBody() data: Dto.TargetUserDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const blockerUsername = client.data.user?.username;
      if (!blockerUsername) {
        client.emit('error', { message: 'Must be logged in to block users.' });
        return;
      }
      await this.chatService.blockUser(blockerUsername, data.usernameToBlock);
      client.emit('userBlocked', { username: data.usernameToBlock });
      client.emit('blockedUsersList', { blockedUsers: await this.chatService.getBlockedUsers(blockerUsername) });
    } catch (error) {
      SecurityLogger.logError(error, { event: 'blockUser', user: client.data.user?.username });
      client.emit('error', { message: 'Failed to block user' });
    }
  }


  @SubscribeMessage('unblockUser')
  async handleUnblockUser(
    @MessageBody() data: Dto.TargetUnblockUserDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const blockerUsername = client.data.user?.username;
      if (!blockerUsername) {
        client.emit('error', { message: 'Must be logged in to unblock users.' });
        return;
      }
      await this.chatService.unblockUser(blockerUsername, data.usernameToUnblock);
      client.emit('userUnblocked', { username: data.usernameToUnblock });
      client.emit('blockedUsersList', { blockedUsers: await this.chatService.getBlockedUsers(blockerUsername) });
    } catch (error) {
      SecurityLogger.logError(error, { event: 'unblockUser', user: client.data.user?.username });
      client.emit('error', { message: 'Failed to unblock user' });
    }
  }

  @SubscribeMessage('getBlockedUsers')
  async handleGetBlockedUsers(@ConnectedSocket() client: AuthenticatedSocket) {
    const username = client.data.user?.username;
    if (!username) {
      client.emit('error', { message: 'Must be logged in to view blocked users.' });
      return;
    }

    try {
      client.emit('blockedUsersList', { blockedUsers: await this.chatService.getBlockedUsers(username) });
    } catch (error) {
      SecurityLogger.logError(error, { event: 'getBlockedUsers', user: username });
      client.emit('error', { message: 'Failed to load blocked users.' });
    }
  }


  @SubscribeMessage('reportUser')
  async handleReportUser(
    @MessageBody() data: Dto.ReportUserDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const reporterUsername = client.data.user?.username;
      if (!reporterUsername) {
        client.emit('error', { message: 'Must be logged in to report users.' });
        return;
      }
      // Assuming a generic report stored somewhere or just logged for moderators
      SecurityLogger.logSpamDetected(data.usernameToReport, `Profile reported by ${reporterUsername} - Reason: ${data.reason || 'None'}`);
      client.emit('userReported', { username: data.usernameToReport });
    } catch (error) {
      SecurityLogger.logError(error, { event: 'reportUser', user: client.data.user?.username });
      client.emit('error', { message: 'Failed to report user' });
    }
  }


  @SubscribeMessage('inviteUserToRoom')
  async handleInviteUserToRoom(
    @MessageBody() data: Dto.InviteUserDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const inviterUsername = client.data.user?.username;
      if (!inviterUsername) {
        client.emit('error', { message: 'Must be logged in to invite users.' });
        return;
      }
      if (data.targetUsername === inviterUsername) {
        client.emit('error', { message: 'You cannot invite yourself.' });
        return;
      }
      const room = await this.chatService.getRoomById(data.roomId);
      if (!room) {
        client.emit('error', { message: 'Room not found.' });
        return;
      }
      const isRoomMember = room.members?.includes(inviterUsername) ||
        room.createdBy === inviterUsername ||
        !!room.moderators?.includes(inviterUsername);
      if (
        !isRoomMember ||
        await this.chatService.isPlatformBanned(inviterUsername) ||
        await this.chatService.isUserBanned(room.name, inviterUsername)
      ) {
        client.emit('error', { status: 403, message: 'You must be an active room member to invite users.' });
        return;
      }
      const hasRoomInvitePermission = room.createdBy === inviterUsername ||
        !!room.moderators?.includes(inviterUsername);
      const canInvite = hasRoomInvitePermission ||
        await this.chatService.isGlobalModOrAdmin(inviterUsername) ||
        this.chatService.isOwner(inviterUsername);
      if (!canInvite) {
        client.emit('error', { status: 403, message: 'You do not have permission to invite users.' });
        return;
      }
      const targetUser = await this.chatService.getUserByUsername(data.targetUsername);
      if (!targetUser) {
        client.emit('error', { message: 'User not found.' });
        return;
      }
      if (room.members?.includes(data.targetUsername)) {
        client.emit('error', { message: 'This user is already a member of the room.' });
        return;
      }
      if (room.bannedUsers?.includes(data.targetUsername)) {
        client.emit('error', { message: 'This user is banned from the room.' });
        return;
      }
      if (!(await this.chatService.canReceiveRoomInvite(inviterUsername, data.targetUsername))) {
        client.emit('error', { message: 'This user only accepts room invitations from friends.' });
        return;
      }

      const invite = room.type === 'private'
        ? await this.inviteService.createInvite(
          room.name,
          inviterUsername,
          '7d',
          1,
          `Invitation to ${room.name}`,
          !hasRoomInvitePermission,
          data.targetUsername,
        )
        : null;

      const notification = await this.notificationService.createRoomInviteNotification(
        data.targetUsername,
        inviterUsername,
        room.name,
        invite?.code || null,
        room._id.toString(),
      );

      try {
        const targetSockets = await this.chatService.getUserSocketIds(data.targetUsername);
        for (const socketId of targetSockets) {
          this.server.to(socketId).emit('notificationCreated', {
            notificationId: notification._id.toString(),
            type: 'room_invite',
          });
        }
      } catch (error) {
        SecurityLogger.logError(error, {
          event: 'deliverRoomInviteNotification',
          user: data.targetUsername,
          room: room.name,
        });
      }

      client.emit('userInvited', {
        username: data.targetUsername,
        room: room.name,
        inviteCode: invite?.code,
      });
    } catch (error) {
      SecurityLogger.logError(error, { event: 'inviteUserToRoom', user: client.data.user?.username });
      client.emit('error', { message: 'Failed to invite user.' });
    }
  }


  @SubscribeMessage('sendFriendRequest')
  async handleSendFriendRequest(
    @MessageBody() data: Dto.FriendRequestDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const username = client.data.user?.username;
      if (!username) {
        client.emit('error', { message: 'You must be logged in to send friend requests.' });
        return;
      }
      if (username === data.targetUsername) {
        client.emit('error', { message: 'You cannot add yourself as a friend.' });
        return;
      }

      const targetUser = await this.chatService.getUserByUsername(data.targetUsername);
      if (!targetUser) {
        client.emit('error', { message: 'User not found.' });
        return;
      }

      const request = await this.chatService.sendFriendRequest(username, data.targetUsername);

      if (request.status === 'accepted') {
        // Auto-accepted (mutual request)
        client.emit('friendRequestResponse', { status: 'accepted', friend: data.targetUsername });
        // Notify other user
        const targetSocketIds = await this.chatService.getUserSocketIds(data.targetUsername);
        for (const sid of targetSocketIds) {
          this.server.to(sid).emit('friendRequestAccepted', { friend: username });
        }
        if (targetSocketIds.length > 0) {
          const targetFriends = await this.chatService.getFriends(data.targetUsername);
          for (const sid of targetSocketIds) {
            this.server.to(sid).emit('friendsList', targetFriends);
          }
        }
        client.emit('friendsList', await this.chatService.getFriends(username));
      } else {
        client.emit('friendRequestSent', { to: data.targetUsername });

        await this.notificationService.createFriendRequestNotification(
          data.targetUsername,
          username
        );

        // Notify target about the request
        const targetSocketIds = await this.chatService.getUserSocketIds(data.targetUsername);
        for (const sid of targetSocketIds) {
          this.server.to(sid).emit('notificationCreated', { type: 'friend_request' });
        }
        if (targetSocketIds.length > 0) {
          const requests = await this.chatService.getFriendRequests(data.targetUsername);
          for (const sid of targetSocketIds) {
            this.server.to(sid).emit('friendRequestsList', requests);
          }
        }
      }
    } catch (error) {
      client.emit('error', { message: error instanceof Error ? error.message : 'Failed to send friend request.' });
    }
  }


  @SubscribeMessage('respondFriendRequest')
  async handleRespondFriendRequest(
    @MessageBody() data: Dto.RespondFriendRequestDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const username = client.data.user?.username;
      if (!username) {
        client.emit('error', { message: 'You must be logged in.' });
        return;
      }

      const request = await this.chatService.respondToFriendRequest(data.requestId, username, data.action);
      if (!request) {
        client.emit('error', { message: 'Friend request not found.' });
        return;
      }

      // Refresh both users' data
      client.emit('friendRequestsList', await this.chatService.getFriendRequests(username));
      client.emit('friendsList', await this.chatService.getFriends(username));

      if (data.action === 'accept') {
        await this.notificationService.createFriendAcceptedNotification(
          request.from,
          username
        );

        const senderSocketIds = await this.chatService.getUserSocketIds(request.from);
        if (senderSocketIds.length > 0) {
          const senderFriends = await this.chatService.getFriends(request.from);
          for (const sid of senderSocketIds) {
            this.server.to(sid).emit('friendRequestAccepted', { friend: username });
            this.server.to(sid).emit('friendsList', senderFriends);
          }
        }
      }
    } catch (error) {
      client.emit('error', { message: error instanceof Error ? error.message : 'Failed to respond to friend request.' });
    }
  }


  @SubscribeMessage('getFriendRequests')
  async handleGetFriendRequests(
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const username = client.data.user?.username;
      if (!username) return;
      const requests = await this.chatService.getFriendRequests(username);
      client.emit('friendRequestsList', requests);
    } catch (error) {
      console.error('getFriendRequests error:', error);
    }
  }


  @SubscribeMessage('getFriends')
  async handleGetFriends(
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const username = client.data.user?.username;
      if (!username) return;
      const friends = await this.chatService.getFriends(username);
      client.emit('friendsList', friends);
    } catch (error) {
      console.error('getFriends error:', error);
    }
  }


  @SubscribeMessage('removeFriend')
  async handleRemoveFriend(
    @MessageBody() data: Dto.RemoveFriendDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const username = client.data.user?.username;
      if (!username) {
        client.emit('error', { message: 'You must be logged in.' });
        return;
      }
      const removed = await this.chatService.removeFriend(username, data.friendUsername);
      if (removed) {
        client.emit('friendsList', await this.chatService.getFriends(username));
        client.emit('friendRemoved', { friendUsername: data.friendUsername });
        // Notify the other user
        const otherSocketIds = await this.chatService.getUserSocketIds(data.friendUsername);
        if (otherSocketIds.length > 0) {
          const otherFriends = await this.chatService.getFriends(data.friendUsername);
          for (const sid of otherSocketIds) {
            this.server.to(sid).emit('friendsList', otherFriends);
          }
        }
      } else {
        client.emit('error', { message: 'Could not remove friend.' });
      }
    } catch (error) {
      client.emit('error', { message: error instanceof Error ? error.message : 'Failed to remove friend.' });
    }
  }


}
