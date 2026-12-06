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
    } catch (error) {
      SecurityLogger.logError(error, { event: 'unblockUser', user: client.data.user?.username });
      client.emit('error', { message: 'Failed to unblock user' });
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
      const room = await this.chatService.getRoomById(data.roomId);
      if (!room) {
        client.emit('error', { message: 'Room not found.' });
        return;
      }
      const access = await this.authorizeRoomAccess(client, room.name);
      if (!access) {
        client.emit('error', { status: 403, message: 'You must be an active room member to invite users.' });
        return;
      }
      const canInvite = room.createdBy === inviterUsername ||
        room.moderators?.includes(inviterUsername) ||
        await this.chatService.isGlobalModOrAdmin(inviterUsername) ||
        this.chatService.isOwner(inviterUsername);
      if (!canInvite) {
        client.emit('error', { status: 403, message: 'You do not have permission to invite users.' });
        return;
      }

      // We need to create an actual invite link
      // For now, let's just trigger a notification if we have the service
      // But we need the inviteService to generate a code, which isn't injected directly in gateway yet
      // As a fallback, emit an event that directly alerts the user or creates a simple notification

      const targetSockets = await this.chatService.getUserSocketIds(data.targetUsername);
      for (const socketId of targetSockets) {
        this.server.to(socketId).emit('roomInviteReceived', {
          targetUsername: data.targetUsername,
          inviterUsername,
          roomName: room.name,
          roomId: room._id.toString()
        });
      }

      await this.notificationService.createRoomInviteNotification(
        data.targetUsername,
        inviterUsername,
        room.name,
        room._id.toString()
      );

      client.emit('userInvited', { username: data.targetUsername, room: room.name });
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
