import { SubscribeMessage, MessageBody, ConnectedSocket } from '@nestjs/websockets';
import { IPBanList, AuthenticatedSocket } from '../../../middleware/socket-auth.middleware';
import { InputSanitizer, ContentModerator } from '../../utils/input-sanitizer';
import { sanitizeMediaUrl } from '../../utils/media-url';
import { SecurityLogger } from '../../utils/security-logger';
import * as Dto from '../dto/chat.dto';



import { ChatGatewayRoomHandlers } from './chat.gateway-rooms';

export abstract class ChatGatewayMessageHandlers extends ChatGatewayRoomHandlers {
  @SubscribeMessage('sendMessage')
  async handleMessage(
    @MessageBody() data: Dto.SendMessageDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const username = client.data.user?.username;

      // A socket without an identity cannot send. Stay quiet so a disconnected
      // or restricted account does not get a misleading auth toast.
      if (!username) return;
      const access = await this.authorizeRoomAccess(client, data.room, { requireWritable: true });
      if (!access) {
        client.emit('error', { status: 403, message: 'You are not authorized to use this room.' });
        return;
      }

      const ip = client.handshake.address;

      // 1. SANITIZE INPUT
      let sanitizedMessage: string;
      try {
        sanitizedMessage = InputSanitizer.sanitizeMessage(data.message);
      } catch (error) {
        client.emit('error', { message: 'Invalid message format' });
        return;
      }

      // 2. DETECT INJECTION ATTEMPTS
      if (InputSanitizer.detectInjection(sanitizedMessage)) {
        client.emit('error', { message: 'Invalid message content detected' });
        SecurityLogger.logInjectionAttempt(username, ip, sanitizedMessage, 'message');
        await IPBanList.markSuspicious(ip);
        return;
      }

      // 3. CHECK ROOM BAN â€” banned users cannot message even if they slipped past joinRoom
      // 5. CHECK RATE LIMIT
      if (!(await this.checkRateLimit(username, ip, client))) {
        console.log('[DEBUG] About to emit error with message: - chat.gateway.ts:233', 'Rate limit exceeded. Please slow down.');
        client.emit('error', { message: 'Rate limit exceeded. Please slow down.' });
        console.log('[DEBUG] Error emitted - chat.gateway.ts:235');
        return;
      }

      // 4. CONTENT MODERATION
      if (ContentModerator.containsProfanity(sanitizedMessage)) {
        client.emit('error', { message: 'Message contains inappropriate content' });
        SecurityLogger.logProfanityDetected(username, 'pending');
        return;
      }

      if (ContentModerator.isSpam(sanitizedMessage)) {
        client.emit('error', { message: 'Spam detected' });
        SecurityLogger.logSpamDetected(username, 'Message flagged as spam');
        return;
      }

      if (ContentModerator.detectPhishing(sanitizedMessage)) {
        client.emit('error', { message: 'Suspicious content detected' });
        SecurityLogger.logPhishingAttempt(username, sanitizedMessage);
        await IPBanList.markSuspicious(ip);
        return;
      }

      // 5. DUPLICATE SPAM CHECK
      if (ContentModerator.isDuplicateSpam(username, sanitizedMessage)) {
        client.emit('error', { message: 'Please do not spam the same message' });
        SecurityLogger.logSpamDetected(username, 'Duplicate message spam');
        return;
      }

      // 6. FLOOD DETECTION
      if (ContentModerator.isFlooding(username)) {
        client.emit('error', { message: 'You are sending messages too quickly' });
        SecurityLogger.logSpamDetected(username, 'Message flooding');
        return;
      }

      // 7. SANITIZE MENTIONS
      const mentions = data.mentions?.map((m: string) => {
        try {
          return InputSanitizer.sanitizeUsername(m);
        } catch {
          return null;
        }
      }).filter(Boolean) || [];

      // 8. CHECK EXCESSIVE MENTIONS
      if (ContentModerator.hasExcessiveMentions(mentions)) {
        client.emit('error', { message: 'Too many mentions in one message' });
        return;
      }


      let replyToMessage = null;
      if (data.replyTo) {
        replyToMessage = await this.chatService.getMessageById(data.replyTo, username);
        if (replyToMessage && replyToMessage.room !== access.name) {
          client.emit('error', { message: 'Reply message is not in this room' });
          return;
        }
      }

      // 9. CREATE MESSAGE
      // Only known message types are stored. GIF and sticker URLs must come from
      // an allowlisted provider over HTTPS, also on the plain text path.
      const allowedMessageTypes = ['text', 'gif', 'sticker'];
      const messageType = allowedMessageTypes.includes(String(data.messageType || 'text'))
        ? String(data.messageType || 'text')
        : 'text';
      if (messageType === 'gif' || messageType === 'sticker') {
        try {
          sanitizedMessage = sanitizeMediaUrl(sanitizedMessage);
        } catch {
          client.emit('error', { message: 'Invalid media URL' });
          return;
        }
      }
      const message = await this.chatService.createMessage({
        room: access.name,
        sender: username,
        senderDisplayName: access.displayName,
        message: sanitizedMessage,
        messageType,
        replyTo: data.replyTo,
        replyToMessage: this.buildReplyPreview(replyToMessage),
        mentions,
        readBy: [username],
      });


      if ((message as any).__duplicate) {
        client.emit('messageAcknowledged', {
          messageId: message.messageId,
          duplicate: true,
          room: access.name,
          message,
        });
        return;
      }

      // 10. BROADCAST MESSAGE
      this.server.to(access.name).emit('receiveMessage', message);
      const awards = (message as any).__awards;
      if (Array.isArray(awards) && awards.length) {
        await this.notifyBadgeAwards(username, awards);
      }

      // 11. SEND MENTION NOTIFICATIONS
      // 11. SEND MENTION NOTIFICATIONS
      if (mentions.length > 0) {
        for (const mentionedUser of mentions) {
          const roomUsers = await this.chatService.getUsersInRoom(access.name);
          const mentionedUserSockets = roomUsers
            .filter(user => user.name === mentionedUser)
            .map(user => user.socketId);

          // ðŸ”” 1. Real-time socket notification (existing behavior)
          if (mentionedUserSockets.length > 0) {
            this.server.to(mentionedUserSockets).emit('mention', {
              messageId: message._id,
              mentionedBy: username,
              message: sanitizedMessage,
            });
          }

          // ðŸ’¾ 2. Persistent DB notification (NEW â€“ what you want to add)
          await this.notificationService.createMentionNotification(
            mentionedUser,
            username,
            access.name,
            message._id.toString(),
            sanitizedMessage
          );
        }
      }
    } catch (error) {
      SecurityLogger.logError(error, { event: 'sendMessage', user: client.data.user?.username });
      client.emit('error', { message: 'Failed to send message' });
    }
  }


  // In chat.gateway.ts, add this handler after handleMessage


  @SubscribeMessage('sendGif')
  async handleSendGif(
    @MessageBody() data: Dto.SendGifDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const username = client.data.user?.username;

      // A socket without an identity cannot send. Stay quiet so a disconnected
      // or restricted account does not get a misleading auth toast.
      if (!username) return;
      const access = await this.authorizeRoomAccess(client, data.room, { requireWritable: true });
      if (!access) {
        client.emit('error', { status: 403, message: 'You are not authorized to use this room.' });
        return;
      }
      const ip = client.handshake.address;

      // Check rate limit
      if (!(await this.checkRateLimit(username, ip, client))) {
        client.emit('error', { message: 'Rate limit exceeded' });
        return;
      }

      // Only known GIF providers over HTTPS are allowed.
      let gifUrl: string;
      try {
        gifUrl = sanitizeMediaUrl(InputSanitizer.sanitizeUrl(data.gifUrl));
      } catch (error) {
        client.emit('error', { message: 'Invalid GIF URL' });
        return;
      }
      if (data.replyTo) {
        const reply = await this.chatService.getMessageById(data.replyTo, username);
        if (reply && reply.room !== access.name) {
          client.emit('error', { message: 'Reply message is not in this room' });
          return;
        }
      }

      const message = await this.chatService.createMessage({
        room: access.name,
        sender: username,
        senderDisplayName: access.displayName,
        message: gifUrl,
        messageType: 'gif',
        messageId: data.messageId,
        replyTo: data.replyTo,
        fileData: {
          filename: 'animated.gif',
          originalName: 'Animated GIF',
          mimetype: 'image/gif',
          size: 0,
          url: gifUrl,
          width: data.gifData?.width,
          height: data.gifData?.height,
          preview: data.gifData?.preview,
        },
        readBy: [username],
      });

      if ((message as any).__duplicate) {
        client.emit('messageAcknowledged', { messageId: message.messageId, duplicate: true, room: access.name, message });
        return;
      }
      this.server.to(access.name).emit('receiveMessage', message);
      if (Array.isArray((message as any).__awards)) await this.notifyBadgeAwards(username, (message as any).__awards);
    } catch (error) {
      client.emit('error', { message: 'Failed to send GIF' });
    }
  }




  @SubscribeMessage('sendSticker')
  async handleSendSticker(
    @MessageBody() data: Dto.SendStickerDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const username = client.data.user?.username;
      if (!username) {
        client.emit('error', { message: 'Authentication required' });
        return;
      }
      const access = await this.authorizeRoomAccess(client, data.room, { requireWritable: true });
      if (!access) {
        client.emit('error', { status: 403, message: 'You are not authorized to use this room.' });
        return;
      }
      if (!(await this.checkRateLimit(username, client.handshake.address, client))) {
        client.emit('error', { message: 'Rate limit exceeded' });
        return;
      }
      let stickerUrl: string;
      try {
        stickerUrl = sanitizeMediaUrl(InputSanitizer.sanitizeUrl(data.stickerUrl));
      } catch {
        client.emit('error', { message: 'Invalid sticker URL' });
        return;
      }

      let replyToMessage = null;
      if (data.replyTo) {
        const reply = await this.chatService.getMessageById(data.replyTo, username);
        if (reply && reply.room !== access.name) {
          client.emit('error', { message: 'Reply message is not in this room' });
          return;
        }
        replyToMessage = this.buildReplyPreview(reply);
      }

      const message = await this.chatService.createMessage({
        room: access.name,
        sender: username,
        senderDisplayName: access.displayName,
        message: stickerUrl,
        messageType: 'sticker',
        messageId: data.messageId,
        replyTo: data.replyTo,
        replyToMessage,
        fileData: {
          filename: 'sticker',
          originalName: 'Sticker',
          mimetype: 'image/gif',
          size: 0,
          url: stickerUrl,
        },
        readBy: [username],
      });

      if ((message as any).__duplicate) {
        client.emit('messageAcknowledged', { messageId: message.messageId, duplicate: true, room: access.name, message });
        return;
      }
      this.server.to(access.name).emit('receiveMessage', message);
      if (Array.isArray((message as any).__awards)) await this.notifyBadgeAwards(username, (message as any).__awards);
    } catch (error) {
      SecurityLogger.logError(error, { event: 'sendSticker', user: client.data.user?.username });
      client.emit('error', { message: 'Failed to send sticker' });
    }
  }

  @SubscribeMessage('editMessage')
  async handleEditMessage(
    @MessageBody() data: Dto.EditMessageDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const username = client.data.user?.username;
      if (!username) {
        client.emit('error', { message: 'Authentication required to edit messages.' });
        return;
      }
      const access = await this.authorizeMessageRoom(client, data.room, data.messageId, { requireWritable: true });
      if (!access || access.message.sender !== username) {
        client.emit('error', { message: 'Message is not in an authorized room or is not yours.' });
        return;
      }
      // Fetch the original message and verify ownership
      const original = access.message;
      if (!original || original.sender !== username) {
        client.emit('error', { message: 'You can only edit your own messages.' });
        return;
      }

      if (!(await this.checkRateLimit(username, client.handshake.address, client))) {
        client.emit('error', { message: 'Rate limit exceeded. Please slow down.' });
        return;
      }

      // Sanitize edited message
      const sanitizedMessage = InputSanitizer.sanitizeMessage(data.newMessage);

      if (InputSanitizer.detectInjection(sanitizedMessage)) {
        client.emit('error', { message: 'Invalid message content detected' });
        return;
      }

      const updatedMessage = await this.chatService.editMessage(
        data.messageId,
        sanitizedMessage,
      );

      if (updatedMessage) {
        const sockets = await this.chatService.roomUpdateRecipients(access.name, updatedMessage.createdAt);
        if (sockets.length) this.server.to(sockets).emit('messageEdited', updatedMessage);
      }
    } catch (error) {
      SecurityLogger.logError(error, { event: 'editMessage', user: client.data.user?.username });
      client.emit('error', { message: 'Failed to edit message' });
    }
  }


  @SubscribeMessage('deleteMessage')
  async handleDeleteMessage(
    @MessageBody() data: Dto.RoomMessageDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const username = client.data.user?.username;
      if (!username) {
        client.emit('error', { message: 'Authentication required to delete messages.' });
        return;
      }

      const access = await this.authorizeMessageRoom(client, data.room, data.messageId);
      if (!access) {
        client.emit('error', { message: 'Message not found.' });
        return;
      }
      const message = access.message;

      const roomDoc = access.room;

      const isSender = message.sender === username;
      const deleterWeight = await this.chatService.getUserHierarchyWeight(username, access.name);
      const targetWeight = await this.chatService.getUserHierarchyWeight(message.sender, access.name);

      if (!isSender && deleterWeight <= targetWeight) {
        client.emit('error', { message: 'You do not have permission to delete this message.' });
        return;
      }

      const deleted = await this.chatService.deleteMessageWithAudit(data.messageId, username);
      if (!deleted) {
        client.emit('error', { message: 'Message not found.' });
        return;
      }
      this.server.to(access.name).emit('messageDeleted', {
        messageId: data.messageId,
      });
    } catch (error) {
      SecurityLogger.logError(error, { event: 'deleteMessage', user: client.data.user?.username });
      client.emit('error', { message: 'Failed to delete message' });
    }
  }


  @SubscribeMessage('reactMessage')
  async handleReaction(
    @MessageBody() data: Dto.ReactMessageDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const authUsername = client.data.user?.username;
      if (!authUsername) {
        client.emit('error', { message: 'Authentication required to react to messages.' });
        return;
      }
      const access = await this.authorizeMessageRoom(client, data.room, data.messageId, { requireWritable: true });
      if (!access) {
        client.emit('error', { message: 'Message is not in an authorized room.' });
        return;
      }

      if (!(await this.checkRateLimit(authUsername, client.handshake.address, client))) {
        client.emit('error', { status: 429, message: 'Rate limit exceeded. Please slow down.' });
        return;
      }

      let updatedMessage;

      if (data.action === 'add') {
        updatedMessage = await this.chatService.addReaction(
          data.messageId,
          data.emoji,
          authUsername,
        );
      } else {
        updatedMessage = await this.chatService.removeReaction(
          data.messageId,
          data.emoji,
          authUsername,
        );
      }

      if (updatedMessage) {
        this.server.to(access.name).emit('messageReaction', {
          messageId: data.messageId,
          reactions: updatedMessage.reactions,
        });
        if (Array.isArray((updatedMessage as any).__awards) && (updatedMessage as any).__awards.length) {
          await this.notifyBadgeAwards(updatedMessage.sender, (updatedMessage as any).__awards);
        }
      }
    } catch (error) {
      SecurityLogger.logError(error, { event: 'reactMessage', user: client.data.user?.username });
      console.error('Reaction error: - chat.gateway.ts:491', error);
    }
  }


  @SubscribeMessage('markAsRead')
  async handleMarkAsRead(
    @MessageBody() data: Dto.MarkAsReadDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const authUsername = client.data.user?.username;
      if (!authUsername) return; // Silent fail if not authenticated
      const access = await this.authorizeMessageRoom(client, data.room, data.messageId);
      if (!access) return;

      const updatedMessage = await this.chatService.markAsRead(
        data.messageId,
        authUsername,
      );

      if (updatedMessage) {
        this.server.to(access.name).emit('messageRead', {
          messageId: data.messageId,
          readBy: updatedMessage.readBy,
        });
      }
    } catch (error) {
      SecurityLogger.logError(error, { event: 'markAsRead', user: client.data.user?.username });
      console.error('Mark as read error: - chat.gateway.ts:518', error);
    }
  }


  @SubscribeMessage('markRoomAsRead')
  async handleMarkRoomAsRead(
    @MessageBody() data: Dto.MarkRoomAsReadDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const authUsername = client.data.user?.username;
      if (!authUsername) return; // Silent fail if not authenticated
      const access = await this.authorizeRoomAccess(client, data.room);
      if (!access) return;

      await this.chatService.markRoomAsRead(access.name, authUsername);

      this.server.to(access.name).emit('roomMarkedAsRead', {
        username: authUsername,
        room: access.name,
      });
    } catch (error) {
      SecurityLogger.logError(error, { event: 'markRoomAsRead', user: client.data.user?.username });
      console.error('Mark room as read error: - chat.gateway.ts:538', error);
    }
  }


  @SubscribeMessage('searchMessages')
  async handleSearchMessages(
    @MessageBody() data: Dto.SearchMessagesDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const username = client.data.user?.username;
      if (!username) {
        client.emit('error', { message: 'Authentication required' });
        return;
      }
      const access = await this.authorizeRoomAccess(client, data.room);
      if (!access) {
        client.emit('error', { message: 'You are not authorized to search this room.' });
        return;
      }

      // Sanitize search query
      const rawQuery = data.query?.trim() || '';
      const query = rawQuery ? InputSanitizer.sanitizeSearchQuery(rawQuery) : '';
      const hasFilters = Object.values(data.filters || {}).some(
        value => typeof value === 'string' && value.trim().length > 0,
      );
      if (!query && !hasFilters) {
        client.emit('error', { message: 'Enter a search term or select a filter.' });
        return;
      }

      // Detect injection in query
      if (query && InputSanitizer.detectInjection(query)) {
        client.emit('error', { message: 'Invalid search query' });
        SecurityLogger.logInjectionAttempt(
          username,
          client.handshake.address,
          query,
          'search'
        );
        return;
      }

      const skip = data.skip || 0;
      if (data.scope === 'all') {
        const isGuest = client.data.user?.type === 'guest' || username.startsWith('Guest_');
        if (isGuest) {
          client.emit('error', { message: 'Log in to search across your conversations.' });
          return;
        }
        const results = await this.chatService.searchAllUserMessages(username, query, 50, data.filters, skip);
        client.emit('searchResults', {
          results,
          hasMore: results.length === 50,
          append: skip > 0,
          scope: 'all',
        });
        return;
      }
      const results = await this.chatService.searchMessages(access.name, query, 50, data.filters, skip, username);
      client.emit('searchResults', {
        results,
        hasMore: results.length === 50,
        append: skip > 0,
      });
    } catch (error) {
      SecurityLogger.logError(error, { event: 'searchMessages', user: client.data.user?.username });
      client.emit('error', { message: 'Search failed' });
    }
  }


  @SubscribeMessage('pinMessage')
  async handlePinMessage(
    @MessageBody() data: Dto.RoomMessageDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const username = client.data.user?.username;
      if (!username) {
        client.emit('error', { message: 'Authentication required to pin messages.' });
        return;
      }
      const access = await this.authorizeMessageRoom(client, data.room, data.messageId);
      if (!access) {
        client.emit('error', { message: 'Message is not in an authorized room.' });
        return;
      }

      const roomDoc = access.room;

      const isGlobalMod = await this.chatService.isGlobalModOrAdmin(username);
      const isPlatformOwner = this.chatService.isOwner(username);
      const isRoomOwner = roomDoc.createdBy === username;
      const isRoomMod = roomDoc.moderators?.includes(username);

      if (!isRoomOwner && !isRoomMod && !isGlobalMod && !isPlatformOwner) {
        client.emit('error', { message: 'You do not have permission to pin messages.' });
        return;
      }

      const pinnedMessage = await this.chatService.pinMessage(access.message._id.toString());

      if (pinnedMessage) {
        const sockets = await this.chatService.roomUpdateRecipients(access.name, pinnedMessage.createdAt);
        if (sockets.length) this.server.to(sockets).emit('messagePinned', pinnedMessage);
      }
    } catch (error) {
      SecurityLogger.logError(error, { event: 'pinMessage', user: client.data.user?.username });
      console.error('Pin message error: - chat.gateway.ts:593', error);
    }
  }


  @SubscribeMessage('unpinMessage')
  async handleUnpinMessage(
    @MessageBody() data: Dto.RoomMessageDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const username = client.data.user?.username;
      if (!username) {
        client.emit('error', { message: 'Authentication required to unpin messages.' });
        return;
      }
      const access = await this.authorizeMessageRoom(client, data.room, data.messageId);
      if (!access) {
        client.emit('error', { message: 'Message is not in an authorized room.' });
        return;
      }

      const roomDoc = access.room;

      const isGlobalMod = await this.chatService.isGlobalModOrAdmin(username);
      const isPlatformOwner = this.chatService.isOwner(username);
      const isRoomOwner = roomDoc.createdBy === username;
      const isRoomMod = roomDoc.moderators?.includes(username);

      if (!isRoomOwner && !isRoomMod && !isGlobalMod && !isPlatformOwner) {
        client.emit('error', { message: 'You do not have permission to unpin messages.' });
        return;
      }

      const unpinnedMessage = await this.chatService.unpinMessage(access.message._id.toString());

      if (unpinnedMessage) {
        this.server.to(access.name).emit('messageUnpinned', {
          messageId: data.messageId,
        });
      }
    } catch (error) {
      SecurityLogger.logError(error, { event: 'unpinMessage', user: client.data.user?.username });
      console.error('Unpin message error: - chat.gateway.ts:615', error);
    }
  }


  @SubscribeMessage('uploadFile')
  async handleFileUpload(
    @MessageBody() data: Dto.UploadFileDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const username = client.data.user?.username;
      if (!username) {
        client.emit('error', { message: 'Authentication required' });
        return;
      }
      const access = await this.authorizeRoomAccess(client, data.room, { requireWritable: true });
      if (!access) {
        client.emit('error', { status: 403, message: 'You are not authorized to upload to this room.' });
        return;
      }
      const ip = client.handshake.address;

      // Check rate limit for file uploads
      if (!(await this.checkRateLimit(username, ip, client))) {
        client.emit('error', { message: 'Rate limit exceeded' });
        return;
      }

      const message = await this.chatService.saveFileMessage(
        access.name,
        username,
        this.validateRoomFileData(data.fileData),
        data.messageId,
        access.displayName,
      );
      if ((message as any).__duplicate) {
        client.emit('messageAcknowledged', { messageId: message.messageId, duplicate: true, room: access.name, message });
        return;
      }

      this.server.to(access.name).emit('receiveMessage', message);
      if (Array.isArray((message as any).__awards)) await this.notifyBadgeAwards(username, (message as any).__awards);
    } catch (error) {
      SecurityLogger.logError(error, { event: 'uploadFile', user: client.data.user?.username });
      console.error('File upload error: - chat.gateway.ts:658', error);
      client.emit('error', { message: 'Failed to send file.' });
    }
  }


  @SubscribeMessage('getMessageContext')
  async handleGetMessageContext(
    @MessageBody() data: Dto.RoomMessageDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const username = client.data.user?.username;
      if (!username) {
        client.emit('error', { message: 'Authentication required.' });
        return;
      }
      const access = await this.authorizeRoomAccess(client, data.room);
      if (!access) {
        client.emit('error', { message: 'You are not authorized to view this message.' });
        return;
      }
      const context = await this.chatService.getMessageContext(access.name, data.messageId, 25, username);
      if (context.status !== 'ok') {
        client.emit('messageUnavailable', {
          room: access.name,
          messageId: data.messageId,
          reason: context.status,
          message: context.status === 'deleted'
            ? 'This message was deleted.'
            : 'This message is not available.',
        });
        return;
      }
      client.emit('messageContext', {
        room: access.name,
        targetMessageId: context.targetMessageId,
        messages: context.messages,
      });
    } catch (error) {
      SecurityLogger.logError(error, { event: 'getMessageContext', user: client.data.user?.username });
      client.emit('error', { message: 'Could not load this message.' });
    }
  }

  @SubscribeMessage('reportMessage')
  async handleReportMessage(
    @MessageBody() data: Dto.ReportMessageDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const authUsername = client.data.user?.username;
      if (!authUsername) {
        client.emit('error', { message: 'Authentication required to report messages.' });
        return;
      }
      const access = await this.authorizeMessageRoom(client, data.room, data.messageId);
      if (!access) {
        client.emit('error', { message: 'Message is not in an authorized room.' });
        return;
      }

      await this.chatService.updateMessage(access.message._id.toString(), {
        isReported: true,
      });

      // Notify moderators
      this.server.to(access.name).emit('messageReported', {
        messageId: data.messageId,
        reportedBy: authUsername,
        reason: data.reason,
      });

      client.emit('reportSuccess', { messageId: data.messageId });
    } catch (error) {
      SecurityLogger.logError(error, { event: 'reportMessage', user: client.data.user?.username });
      client.emit('error', { message: 'Failed to report message' });
    }
  }


  @SubscribeMessage('typing')
  async handleTyping(
    @MessageBody() data: Dto.TypingDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    const username = client.data.user?.username;
    if (!username) return;

    try {
      const access = await this.authorizeRoomAccess(client, data.room, { requireWritable: true });
      if (!access) return;
      client.to(access.name).emit('userTyping', {
        username,
        isTyping: data.isTyping,
      });
    } catch (error) {
      SecurityLogger.logError(error, { event: 'typing', user: username });
      client.emit('error', { message: 'Failed to update typing status.' });
    }
  }


}
