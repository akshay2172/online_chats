import { SubscribeMessage, MessageBody, ConnectedSocket } from '@nestjs/websockets';
import { AuthenticatedSocket } from '../../../middleware/socket-auth.middleware';
import { InputSanitizer, ContentModerator } from '../../utils/input-sanitizer';
import { sanitizeMediaUrl } from '../../utils/media-url';
import { SecurityLogger } from '../../utils/security-logger';
import * as Dto from '../dto/chat.dto';





import { ChatGatewayModerationHandlers } from './chat.gateway-moderation';

export abstract class ChatGatewayDirectMessageHandlers extends ChatGatewayModerationHandlers {
  /** Every DM action must prove the caller belongs to the conversation. */
  private async canAccessDM(
    username: string | null | undefined,
    conversationId: string,
  ): Promise<boolean> {
    if (!username || typeof conversationId !== 'string') return false;
    const conversation = await this.chatService.getDMConversationById(conversationId);
    return !!conversation &&
      Array.isArray(conversation.participants) &&
      conversation.participants.includes(username);
  }

  // Use the stored participants and current blocking/privacy policy for all
  // outbound DM actions, including media and updates to existing messages.
  private async authorizeDMContact(
    client: AuthenticatedSocket,
    conversationId: string,
    requestedReceiver?: string,
    notifyBlocked = true,
  ): Promise<boolean> {
    const identity = client.data.user;
    const username = identity?.username;
    if (!username || identity?.type === 'guest') {
      this.denyDMAccess(client);
      return false;
    }
    const conversation = await this.chatService.getDMConversationById(conversationId);
    const participants = conversation?.participants;
    const receiver = participants?.find((name: string) => name !== username);
    if (!Array.isArray(participants) || participants.length !== 2 ||
        !participants.includes(username) || !receiver ||
        (requestedReceiver !== undefined && requestedReceiver !== receiver)) {
      this.denyDMAccess(client);
      return false;
    }
    if (!await this.chatService.canReceiveDirectMessage(username, receiver)) {
      if (notifyBlocked) client.emit('dmBlocked', {
        targetUsername: receiver,
        direction: 'privacy',
        message: "You can't contact this user because of their privacy settings.",
      });
      return false;
    }
    return true;
  }

  private denyDMAccess(client: AuthenticatedSocket): void {
    client.emit('error', {
      status: 403,
      message: 'You are not a participant in this conversation.',
    });
  }

  @SubscribeMessage('dmTyping')
  async handleDMTyping(
    @MessageBody() data: Dto.DmTypingDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    const username = client.data.user?.username;
    if (!username) return;
    if (!(await this.authorizeDMContact(client, data.conversationId, data.receiverUsername, false))) return;

    const receiverSockets = await this.chatService.getUserSocketIds(data.receiverUsername);
    for (const socketId of receiverSockets) {
      this.server.to(socketId).emit('dmUserTyping', {
        conversationId: data.conversationId,
        username,
        isTyping: data.isTyping,
      });
    }
  }


  @SubscribeMessage('startDM')
  async handleStartDM(
    @MessageBody() data: Dto.StartDmDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      // Only authenticated users can start DMs (no guest fallback)
      const username = client.data.user?.username;
      if (!username) {
        client.emit('error', { message: 'You must be logged in to send direct messages.' });
        return;
      }

      if (username === data.targetUsername) {
        client.emit('error', { message: 'You cannot DM yourself.' });
        return;
      }

      // Check if target user exists
      const targetUser = await this.chatService.getUserByUsername(data.targetUsername);
      if (!targetUser) {
        client.emit('error', { message: 'User not found.' });
        return;
      }

      // Check blocks (both directions)
      const isBlockedByTarget = await this.chatService.isUserBlocked(data.targetUsername, username);
      if (isBlockedByTarget) {
        client.emit('dmBlocked', {
          targetUsername: data.targetUsername,
          direction: 'blockedByTarget',
          message: 'This user has blocked you.',
          targetUser: {
            username: targetUser.username,
            avatar: targetUser.avatar,
            displayName: targetUser.displayName,
            status: await this.chatService.getVisibleStatus(targetUser),
          }
        });
        return;
      }

      const hasBlockedTarget = await this.chatService.isUserBlocked(username, data.targetUsername);
      if (hasBlockedTarget) {
        client.emit('dmBlocked', {
          targetUsername: data.targetUsername,
          direction: 'blockedByYou',
          message: 'You have blocked this user. Unblock them to send messages.',
          targetUser: {
            username: targetUser.username,
            avatar: targetUser.avatar,
            displayName: targetUser.displayName,
            status: await this.chatService.getVisibleStatus(targetUser),
          }
        });
        return;
      }

      if (!(await this.chatService.canReceiveDirectMessage(username, data.targetUsername))) {
        client.emit('dmBlocked', {
          targetUsername: data.targetUsername,
          direction: 'privacy',
          message: "You can't message this user because of their privacy settings.",
          targetUser: {
            username: targetUser.username,
            avatar: targetUser.avatar,
            displayName: targetUser.displayName,
            status: await this.chatService.getVisibleStatus(targetUser),
          },
        });
        return;
      }

      const conversation = await this.chatService.getOrCreateDMConversation(username, data.targetUsername);

      // Load recent messages
      const messages = await this.chatService.getDMMessages(conversation._id.toString(), 50, 0, username);

      // ✅ FIX: Enrich conversation with otherUser data (matches getDMConversations format)
      const enrichedConversation = {
        ...conversation.toObject(),
        deletedBy: undefined,
        lastMessage: messages[0]?.message?.slice(0, 100) || '',
        lastMessageSender: messages[0]?.sender || '',
        lastMessageAt: messages[0]?.createdAt || null,
        otherUser: {
          username: targetUser.username,
          avatar: targetUser.avatar,
          status: await this.chatService.getVisibleStatus(targetUser),
          displayName: targetUser.displayName,
          bio: targetUser.bio,
        },
        unreadCount: 0, // Starting a DM, unread is 0 for the initiator
      };

      client.emit('dmConversationStarted', {
        conversation: enrichedConversation,
        messages: messages.reverse(),
      });
    } catch (error) {
      console.error('âŒ startDM error:', error);
      SecurityLogger.logError(error, { event: 'startDM', user: client.data.user?.username });
      client.emit('error', { message: 'Failed to start DM.' });
    }
  }


  @SubscribeMessage('sendDMMessage')
  async handleSendDMMessage(
    @MessageBody() data: Dto.SendDmMessageDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const username = client.data.user?.username;
      if (!username) {
        client.emit('error', { message: 'You must be logged in to send direct messages.' });
        return;
      }

      const ip = client.handshake.address;

      if (!(await this.canAccessDM(username, data.conversationId))) {
        this.denyDMAccess(client);
        return;
      }
      const conversation = await this.chatService.getDMConversationById(data.conversationId);
      const otherParticipant = conversation?.participants?.find(
        (participant: string) => participant !== username,
      );
      if (!otherParticipant || data.receiver !== otherParticipant) {
        this.denyDMAccess(client);
        return;
      }

      // Rate limit check
      if (!(await this.checkRateLimit(username, ip, client))) {
        client.emit('error', { message: 'Rate limit exceeded. Please slow down.' });
        return;
      }

      // Check blocks
      const isBlockedByReceiver = await this.chatService.isUserBlocked(data.receiver, username);
      if (isBlockedByReceiver) {
        client.emit('dmBlocked', {
          targetUsername: data.receiver,
          direction: 'blockedByTarget',
          message: 'This user has blocked you.',
        });
        client.emit('error', { message: 'You cannot message this user.' });
        return;
      }
      if (!(await this.chatService.canReceiveDirectMessage(username, data.receiver))) {
        client.emit('dmBlocked', {
          targetUsername: data.receiver,
          direction: 'privacy',
          message: "You can't message this user because of their privacy settings.",
        });
        return;
      }

      // Sanitize message
      let sanitizedMessage: string;
      try {
        sanitizedMessage = InputSanitizer.sanitizeMessage(data.message);
      } catch {
        client.emit('error', { message: 'Invalid message format.' });
        return;
      }

      // Content moderation
      if (ContentModerator.containsProfanity(sanitizedMessage)) {
        client.emit('error', { message: 'Message contains inappropriate content.' });
        return;
      }

      // Build reply context
      let replyToMessage = null;
      if (data.replyTo) {
        const replyMsg = await this.chatService.getDMMessageById(data.replyTo, username);
        // A reply may only quote a message from this same conversation.
        if (replyMsg && String(replyMsg.conversationId) !== data.conversationId) {
          this.denyDMAccess(client);
          return;
        }
        replyToMessage = this.buildReplyPreview(replyMsg);
      }

      // Only known message types are stored. GIF and sticker URLs must come from
      // an allowlisted provider over HTTPS, also on the plain text path.
      const allowedDmMessageTypes = ['text', 'gif', 'sticker'];
      const dmMessageType = allowedDmMessageTypes.includes(String(data.messageType || 'text'))
        ? String(data.messageType || 'text')
        : 'text';
      if (dmMessageType === 'gif' || dmMessageType === 'sticker') {
        try {
          sanitizedMessage = sanitizeMediaUrl(sanitizedMessage);
        } catch {
          client.emit('error', { message: 'Invalid media URL.' });
          return;
        }
      }

      const dmMessage = await this.chatService.sendDMMessage(
        data.conversationId,
        username,
        data.receiver,
        sanitizedMessage,
        dmMessageType,
        data.fileData,
        data.replyTo,
        replyToMessage,
        { messageId: data.messageId },
      );

      if ((dmMessage as any).__duplicate) {
        client.emit('messageAcknowledged', {
          messageId: dmMessage.messageId,
          duplicate: true,
          conversationId: data.conversationId,
          message: dmMessage,
        });
        return;
      }

      // Emit to sender
      client.emit('receiveDMMessage', dmMessage);

      if (Array.isArray((dmMessage as any).__awards) && (dmMessage as any).__awards.length) {
        await this.notifyBadgeAwards(username, (dmMessage as any).__awards);
      }

      // Emit to receiver's active sockets
      const receiverSockets = await this.chatService.getUserSocketIds(data.receiver);
      for (const socketId of receiverSockets) {
        this.server.to(socketId).emit('receiveDMMessage', dmMessage);
        // Also notify receiver of conversation update
        this.server.to(socketId).emit('dmConversationUpdated', {
          conversationId: data.conversationId,
          lastMessage: sanitizedMessage.substring(0, 100),
          lastMessageSender: username,
          lastMessageAt: new Date(),
        });
      }

      // Delivery confirmation - if receiver is online, mark as delivered
      if (receiverSockets.length > 0) {
        await this.chatService.markDMMessageDelivered(dmMessage._id.toString());
        client.emit('dmMessageDelivered', {
          conversationId: data.conversationId,
          messageId: dmMessage._id.toString(),
          deliveredAt: new Date().toISOString(),
        });
      }

    } catch (error) {
      SecurityLogger.logError(error, { event: 'sendDMMessage', user: client.data.user?.username });
      client.emit('error', { message: 'Failed to send DM.' });
    }
  }


  @SubscribeMessage('getDMConversations')
  async handleGetDMConversations(
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const username = client.data.user?.username;
      if (!username) {
        client.emit('error', { message: 'Authentication required.' });
        return;
      }

      const conversations = await this.chatService.getDMConversations(username);
      client.emit('dmConversationsList', conversations);
    } catch (error) {
      SecurityLogger.logError(error, { event: 'getDMConversations', user: client.data.user?.username });
      client.emit('error', { message: 'Failed to load DM conversations.' });
    }
  }


  @SubscribeMessage('loadDMMessages')
  async handleLoadDMMessages(
    @MessageBody() data: Dto.LoadDmMessagesDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const username = client.data.user?.username;
      if (!username) {
        client.emit('error', { message: 'Authentication required.' });
        return;
      }

      if (!(await this.canAccessDM(username, data.conversationId))) {
        this.denyDMAccess(client);
        return;
      }

      const messages = await this.chatService.getDMMessages(
        data.conversationId,
        50,
        data.skip || 0, username,
      );

      client.emit('dmMessagesLoaded', {
        conversationId: data.conversationId,
        messages: messages.reverse(),
      });
    } catch (error) {
      SecurityLogger.logError(error, { event: 'loadDMMessages', user: client.data.user?.username });
      client.emit('error', { message: 'Failed to load DM messages.' });
    }
  }


  @SubscribeMessage('markDMAsRead')
  async handleMarkDMAsRead(
    @MessageBody() data: Dto.ConversationDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const username = client.data.user?.username;
      if (!username) return;
      if (!(await this.canAccessDM(username, data.conversationId))) {
        this.denyDMAccess(client);
        return;
      }

      await this.chatService.markDMAsRead(data.conversationId, username);
      client.emit('dmRead', { conversationId: data.conversationId });

      // Notify the other participant (the sender) that messages were read
      const conversation = await this.chatService.getDMConversationById(data.conversationId);
      if (conversation) {
        const otherUser = conversation.participants.find((p: string) => p !== username);
        if (otherUser) {
          const senderSockets = await this.chatService.getUserSocketIds(otherUser);
          for (const socketId of senderSockets) {
            this.server.to(socketId).emit('dmMessagesRead', {
              conversationId: data.conversationId,
              readBy: username,
              readAt: new Date().toISOString(),
            });
          }
        }
      }
    } catch (error) {
      SecurityLogger.logError(error, { event: 'markDMAsRead', user: client.data.user?.username });
    }
  }


  @SubscribeMessage('deleteDMConversation')
  handleDeleteDMConversation(@MessageBody() data: Dto.ConversationDto, @ConnectedSocket() client: AuthenticatedSocket) {
    return this.changeDMHistory(client, data.conversationId, true);
  }

  @SubscribeMessage('clearDMConversation')
  handleClearDMConversation(@MessageBody() data: Dto.ConversationDto, @ConnectedSocket() client: AuthenticatedSocket) {
    return this.changeDMHistory(client, data.conversationId, false);
  }

  private async changeDMHistory(client: AuthenticatedSocket, conversationId: string, remove: boolean) {
    try {
      const identity = client.data.user;
      if (identity?.type !== 'access' || !identity.userId || typeof conversationId !== 'string') return this.denyDMAccess(client);
      const actor = await this.chatService.getUserById(identity.userId);
      if (!actor || actor.username !== identity.username) return this.denyDMAccess(client);
      const through = await this.chatService.clearDMHistory(conversationId, actor.username, remove);
      const sockets = await this.chatService.getUserSocketIds(actor.username);
      this.server.to([client.id, ...sockets]).emit(remove ? 'dmConversationDeleted' : 'dmConversationCleared',
        { conversationId, through });
    } catch (error) {
      SecurityLogger.logError(error, { event: 'changeDMHistory', user: client.data.user?.username });
      client.emit('error', { message: 'Unable to change conversation history.' });
    }
  }

  @SubscribeMessage('pinDMMessage')
  async handlePinDMMessage(
    @MessageBody() data: Dto.DmMessageRefDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const username = client.data.user?.username;
      if (!username) return;
      if (!(await this.canAccessDM(username, data.conversationId))) {
        this.denyDMAccess(client);
        return;
      }
      const targetMessage = await this.chatService.getDMMessageById(data.messageId, username);
      if (!targetMessage || String(targetMessage.conversationId) !== data.conversationId) {
        this.denyDMAccess(client);
        return;
      }
      const pinned = await this.chatService.pinDMMessage(data.messageId);
      if (pinned) {
        client.emit('dmMessagePinned', { conversationId: data.conversationId, messageId: data.messageId });
        const conversation = await this.chatService.getDMConversationById(data.conversationId);
        if (conversation) {
          const otherUser = conversation.participants.find((p: string) => p !== username);
          if (otherUser) {
            const otherSockets = await this.chatService.getUserSocketIds(otherUser);
            for (const s of otherSockets) {
              this.server.to(s).emit('dmMessagePinned', { conversationId: data.conversationId, messageId: data.messageId });
            }
          }
        }
      }
    } catch (error) {
      SecurityLogger.logError(error, { event: 'pinDMMessage', user: client.data.user?.username });
    }
  }


  @SubscribeMessage('unpinDMMessage')
  async handleUnpinDMMessage(
    @MessageBody() data: Dto.DmMessageRefDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const username = client.data.user?.username;
      if (!username) return;
      if (!(await this.canAccessDM(username, data.conversationId))) {
        this.denyDMAccess(client);
        return;
      }
      const targetMessage = await this.chatService.getDMMessageById(data.messageId, username);
      if (!targetMessage || String(targetMessage.conversationId) !== data.conversationId) {
        this.denyDMAccess(client);
        return;
      }
      const unpinned = await this.chatService.unpinDMMessage(data.messageId);
      if (unpinned) {
        client.emit('dmMessageUnpinned', { conversationId: data.conversationId, messageId: data.messageId });
        const conversation = await this.chatService.getDMConversationById(data.conversationId);
        if (conversation) {
          const otherUser = conversation.participants.find((p: string) => p !== username);
          if (otherUser) {
            const otherSockets = await this.chatService.getUserSocketIds(otherUser);
            for (const s of otherSockets) {
              this.server.to(s).emit('dmMessageUnpinned', { conversationId: data.conversationId, messageId: data.messageId });
            }
          }
        }
      }
    } catch (error) {
      SecurityLogger.logError(error, { event: 'unpinDMMessage', user: client.data.user?.username });
    }
  }


  @SubscribeMessage('searchDMMessages')
  async handleSearchDMMessages(
    @MessageBody() data: Dto.SearchDMMessagesDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const username = client.data.user?.username;
      if (!username) {
        client.emit('error', { message: 'Authentication required.' });
        return;
      }
      if (!(await this.canAccessDM(username, data.conversationId))) {
        this.denyDMAccess(client);
        return;
      }
      const rawQuery = data.query?.trim() || '';
      const query = rawQuery ? InputSanitizer.sanitizeSearchQuery(rawQuery) : '';
      const hasFilters = Object.values(data.filters || {}).some(
        value => typeof value === 'string' && value.trim().length > 0,
      );
      if (!query && !hasFilters) {
        client.emit('error', { message: 'Enter a search term or select a filter.' });
        return;
      }
      if (query && InputSanitizer.detectInjection(query)) {
        client.emit('error', { message: 'Invalid search query' });
        return;
      }
      const skip = data.skip || 0;
      const results = await this.chatService.searchDMMessages(data.conversationId, query, 50, data.filters, skip, username);
      client.emit('searchResults', {
        results: results.map((msg: any) => ({
          ...(msg.toObject ? msg.toObject() : msg),
          conversationType: 'dm',
          conversationId: data.conversationId,
          contextLabel: 'Direct message',
        })),
        hasMore: results.length === 50,
        append: skip > 0,
      });
    } catch (error) {
      SecurityLogger.logError(error, { event: 'searchDMMessages', user: client.data.user?.username });
      client.emit('error', { message: 'Search failed' });
    }
  }

  @SubscribeMessage('getDMMessageContext')
  async handleGetDMMessageContext(
    @MessageBody() data: Dto.DmMessageRefDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const username = client.data.user?.username;
      if (!username) {
        client.emit('error', { message: 'Authentication required.' });
        return;
      }
      if (!(await this.canAccessDM(username, data.conversationId))) {
        this.denyDMAccess(client);
        return;
      }
      const context = await this.chatService.getDMMessageContext(data.conversationId, data.messageId, 25, username);
      if (context.status !== 'ok') {
        client.emit('dmMessageUnavailable', {
          conversationId: data.conversationId,
          messageId: data.messageId,
          reason: context.status,
          message: context.status === 'deleted'
            ? 'This message was deleted.'
            : 'This message is not available.',
        });
        return;
      }
      client.emit('dmMessageContext', {
        conversationId: data.conversationId,
        targetMessageId: context.targetMessageId,
        messages: context.messages,
      });
    } catch (error) {
      SecurityLogger.logError(error, { event: 'getDMMessageContext', user: client.data.user?.username });
      client.emit('error', { message: 'Could not load this message.' });
    }
  }

  @SubscribeMessage('reportDMMessage')
  async handleReportDMMessage(
    @MessageBody() data: Dto.DmMessageRefDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const username = client.data.user?.username;
      if (!username) return;
      if (!(await this.canAccessDM(username, data.conversationId))) {
        this.denyDMAccess(client);
        return;
      }
      const targetMessage = await this.chatService.getDMMessageById(data.messageId, username);
      if (!targetMessage || String(targetMessage.conversationId) !== data.conversationId) {
        this.denyDMAccess(client);
        return;
      }
      const reported = await this.chatService.reportDMMessage(data.messageId);
      if (reported) {
        client.emit('dmMessageReported', { conversationId: data.conversationId, messageId: data.messageId });
      }
    } catch (error) {
      SecurityLogger.logError(error, { event: 'reportDMMessage', user: client.data.user?.username });
    }
  }

  @SubscribeMessage('reactDMMessage')
  async handleReactDM(
    @MessageBody() data: Dto.ReactDmDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const username = client.data.user?.username;
      if (!username) return;
      if (!(await this.authorizeDMContact(client, data.conversationId))) return;
      const targetMessage = await this.chatService.getDMMessageById(data.messageId, username);
      if (!targetMessage || String(targetMessage.conversationId) !== data.conversationId) {
        this.denyDMAccess(client);
        return;
      }

      if (!(await this.checkRateLimit(username, client.handshake.address, client))) {
        client.emit('error', { status: 429, message: 'Rate limit exceeded. Please slow down.' });
        return;
      }

      let msg;
      if (data.action === 'add') {
        msg = await this.chatService.addDMReaction(data.messageId, data.emoji, username);
      } else {
        msg = await this.chatService.removeDMReaction(data.messageId, data.emoji, username);
      }

      if (msg) {
        const conversation = await this.chatService.getDMConversationById(data.conversationId);
        if (conversation) {
          const participants = conversation.participants;
          for (const p of participants) {
            const sockets = await this.chatService.getUserSocketIds(p);
            sockets.forEach(s => this.server.to(s).emit('dmMessageReaction', { messageId: data.messageId, reactions: msg.reactions }));
          }
        }
        if (Array.isArray((msg as any).__awards) && (msg as any).__awards.length) {
          await this.notifyBadgeAwards(msg.sender, (msg as any).__awards);
        }
      }
    } catch (e) {
      SecurityLogger.logError(e, { event: 'reactDMMessage', user: client.data.user?.username });
    }
  }


  @SubscribeMessage('deleteDMMessage')
  async handleDeleteDMMessage(
    @MessageBody() data: Dto.DmMessageRefDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const username = client.data.user?.username;
      if (!username) return;

      if (!(await this.canAccessDM(username, data.conversationId))) {
        this.denyDMAccess(client);
        return;
      }
      const targetMessage = await this.chatService.getDMMessageById(data.messageId, username);
      if (!targetMessage || String(targetMessage.conversationId) !== data.conversationId) {
        this.denyDMAccess(client);
        return;
      }
      if (targetMessage.sender !== username) {
        this.denyDMAccess(client);
        return;
      }

      const success = await this.chatService.softDeleteDMMessage(data.messageId, username);
      if (success) {
        const conversation = await this.chatService.getDMConversationById(String(targetMessage.conversationId));
        if (conversation) {
          for (const p of conversation.participants) {
            const sockets = await this.chatService.getUserSocketIds(p);
            sockets.forEach(s => this.server.to(s).emit('dmMessageDeleted', { messageId: data.messageId }));
          }
        }
      }
    } catch (e) {
      SecurityLogger.logError(e, { event: 'deleteDMMessage', user: client.data.user?.username });
    }
  }


  @SubscribeMessage('editDMMessage')
  async handleEditDMMessage(
    @MessageBody() data: Dto.EditDmDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const username = client.data.user?.username;
      if (!username) return;

      if (!(await this.authorizeDMContact(client, data.conversationId))) return;
      if (!(await this.checkRateLimit(username, client.handshake.address, client))) {
        client.emit('error', { status: 429, message: 'Rate limit exceeded. Please slow down.' });
        return;
      }
      const targetMessage = await this.chatService.getDMMessageById(data.messageId, username);
      if (!targetMessage || String(targetMessage.conversationId) !== data.conversationId) {
        this.denyDMAccess(client);
        return;
      }
      if (targetMessage.sender !== username) {
        this.denyDMAccess(client);
        return;
      }

      const sanitized = InputSanitizer.sanitizeMessage(data.newMessage);
      const msg = await this.chatService.editDMMessage(data.messageId, sanitized, username);
      if (msg) {
        const conversation = await this.chatService.getDMConversationById(String(targetMessage.conversationId));
        if (conversation) {
          for (const p of conversation.participants) {
            if (!await this.chatService.getDMMessageById(data.messageId, p)) continue;
            const sockets = await this.chatService.getUserSocketIds(p);
            sockets.forEach(s => this.server.to(s).emit('dmMessageEdited', { message: msg }));
          }
        }
      }
    } catch (e) {
      SecurityLogger.logError(e, { event: 'editDMMessage', user: client.data.user?.username });
    }
  }


  @SubscribeMessage('sendDMGif')
  async handleSendDMGif(
    @MessageBody() data: Dto.SendDmGifDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const username = client.data.user?.username;
      if (!username) {
        client.emit('error', { message: 'Authentication required.' });
        return;
      }
      if (!(await this.authorizeDMContact(client, data.conversationId, data.receiver))) return;
      if (!(await this.checkRateLimit(username, client.handshake.address, client))) {
        client.emit('error', { status: 429, message: 'Rate limit exceeded. Please slow down.' });
        return;
      }


      let dmGifUrl: string;
      try {
        dmGifUrl = sanitizeMediaUrl(InputSanitizer.sanitizeUrl(data.gifUrl));
      } catch {
        client.emit('error', { message: 'Invalid GIF URL' });
        return;
      }

      let replyToMessage = null;
      if (data.replyTo) {
        const reply = await this.chatService.getDMMessageById(data.replyTo, username);
        if (!reply || String(reply.conversationId) !== data.conversationId) {
          this.denyDMAccess(client);
          return;
        }
        replyToMessage = this.buildReplyPreview(reply);
      }

      const dmMessage = await this.chatService.sendDMMessage(
        data.conversationId, username, data.receiver, dmGifUrl, 'gif', data.gifData,
        data.replyTo, replyToMessage, { messageId: data.messageId },
      );
      if ((dmMessage as any).__duplicate) {
        client.emit('messageAcknowledged', {
          messageId: dmMessage.messageId,
          duplicate: true,
          conversationId: data.conversationId,
          message: dmMessage,
        });
        return;
      }

      client.emit('receiveDMMessage', dmMessage);
      const receiverSockets = await this.chatService.getUserSocketIds(data.receiver);
      for (const s of receiverSockets) {
        this.server.to(s).emit('receiveDMMessage', dmMessage);
      }

      // Notify receiver of conversation update
      for (const s of receiverSockets) {
        this.server.to(s).emit('dmConversationUpdated', {
          conversationId: data.conversationId,
          lastMessage: 'Sent a GIF',
          lastMessageSender: username,
          lastMessageAt: new Date(),
        });
      }

      // Delivery confirmation
      if (receiverSockets.length > 0) {
        await this.chatService.markDMMessageDelivered(dmMessage._id.toString());
        client.emit('dmMessageDelivered', {
          conversationId: data.conversationId,
          messageId: dmMessage._id.toString(),
          deliveredAt: new Date().toISOString(),
        });
      }
    } catch (e) {
      SecurityLogger.logError(e, { event: 'sendDMGif', user: client.data.user?.username });
      client.emit('error', { message: 'Failed to send GIF.' });
    }
  }


  @SubscribeMessage('sendDMSticker')
  async handleSendDMSticker(
    @MessageBody() data: Dto.SendDmStickerDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const username = client.data.user?.username;
      if (!username) {
        client.emit('error', { message: 'Authentication required.' });
        return;
      }
      if (!(await this.authorizeDMContact(client, data.conversationId, data.receiver))) return;
      if (!(await this.checkRateLimit(username, client.handshake.address, client))) {
        client.emit('error', { status: 429, message: 'Rate limit exceeded. Please slow down.' });
        return;
      }
      let dmStickerUrl: string;
      try {
        dmStickerUrl = sanitizeMediaUrl(InputSanitizer.sanitizeUrl(data.stickerUrl));
      } catch {
        client.emit('error', { message: 'Invalid sticker URL' });
        return;
      }

      let replyToMessage = null;
      if (data.replyTo) {
        const reply = await this.chatService.getDMMessageById(data.replyTo, username);
        if (reply && String(reply.conversationId) !== data.conversationId) {
          this.denyDMAccess(client);
          return;
        }
        replyToMessage = this.buildReplyPreview(reply);
      }

      const dmMessage = await this.chatService.sendDMMessage(
        data.conversationId,
        username,
        data.receiver,
        dmStickerUrl,
        'sticker',
        {
          filename: 'sticker',
          originalName: 'Sticker',
          mimetype: 'image/gif',
          size: 0,
          url: dmStickerUrl,
        },
        data.replyTo,
        replyToMessage,
      );

      client.emit('receiveDMMessage', dmMessage);
      const receiverSockets = await this.chatService.getUserSocketIds(data.receiver);
      for (const s of receiverSockets) {
        this.server.to(s).emit('receiveDMMessage', dmMessage);
        this.server.to(s).emit('dmConversationUpdated', {
          conversationId: data.conversationId,
          lastMessage: 'Sent a sticker',
          lastMessageSender: username,
          lastMessageAt: new Date(),
        });
      }
      if (receiverSockets.length > 0) {
        await this.chatService.markDMMessageDelivered(dmMessage._id.toString());
      }
    } catch (e) {
      SecurityLogger.logError(e, { event: 'sendDMSticker', user: client.data.user?.username });
      client.emit('error', { message: 'Failed to send sticker.' });
    }
  }

  @SubscribeMessage('forwardMessage')
  async handleForwardMessage(
    @MessageBody() data: Dto.ForwardMessageDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const username = client.data.user?.username;
      if (!username) {
        client.emit('error', { message: 'Authentication required.' });
        return;
      }
      if (!Array.isArray(data.destinations) || data.destinations.length === 0) {
        client.emit('error', { message: 'Select at least one destination.' });
        return;
      }
      if (data.destinations.length > 10) {
        client.emit('error', { message: 'Select no more than 10 destinations.' });
        return;
      }

      let caption = '';
      if (data.caption) {
        try {
          caption = InputSanitizer.sanitizeMessage(data.caption);
        } catch {
          client.emit('error', { message: 'Invalid caption.' });
          return;
        }
      }

      // Load and authorize the source message. The client cannot forward a
      // message by supplying only an id.
      let source: any = null;
      if (data.sourceType === 'dm') {
        if (!data.sourceConversationId || !(await this.canAccessDM(username, data.sourceConversationId))) {
          this.denyDMAccess(client);
          return;
        }
        source = await this.chatService.getDMMessageById(data.messageId, username);
        if (!source || String(source.conversationId) !== data.sourceConversationId) {
          this.denyDMAccess(client);
          return;
        }
      } else {
        if (!data.sourceRoom) {
          client.emit('error', { status: 403, message: 'Source room is required.' });
          return;
        }
        const sourceAccess = await this.authorizeRoomAccess(client, data.sourceRoom);
        if (!sourceAccess) {
          client.emit('error', { status: 403, message: 'You cannot access the source room.' });
          return;
        }
        source = await this.chatService.getMessageById(data.messageId, username);
        if (!source || source.room !== sourceAccess.name) {
          client.emit('error', { status: 403, message: 'Message is not in the source room.' });
          return;
        }
      }

      if (source.isDeleted) {
        client.emit('error', { message: 'You cannot forward a deleted message.' });
        return;
      }

      let forwarded = 0;
      const failures: string[] = [];

      for (const destination of data.destinations) {
        if (!(await this.checkRateLimit(username, client.handshake.address, client))) {
          failures.push('Rate limit exceeded. Please slow down.');
          break;
        }
        if (destination.type === 'room') {
          if (!destination.room) {
            failures.push('Invalid room destination');
            continue;
          }
          // Validates membership, ban and mute state for the destination room.
          let destAccess = await this.authorizeRoomAccess(client, destination.room, { requireWritable: true });
          // Public rooms are listed as forward destinations even when the
          // sender has not joined them on this socket. Allow a forward to act
          // like a public-room post, while still enforcing room moderation.
          if (!destAccess) {
            let destinationName: string | null = null;
            try {
              destinationName = InputSanitizer.sanitizeRoomName(destination.room);
            } catch {
              destinationName = null;
            }
            if (destinationName) {
              const room = await this.chatService.getRoomByName(destinationName);
              const isGuest = client.data.user?.type === 'guest' || username.startsWith('Guest_');
              const platformBanned = !isGuest && await this.chatService.isPlatformBanned(username);
              const guestId = isGuest ? client.data.user?.guestId : undefined;
              const guestBanned = !!guestId && await this.chatService.isGuestPlatformBanned(guestId);
              const roomBanned = await this.chatService.isUserBanned(destinationName, username, guestId);
              const roomMuted = await this.chatService.isUserMuted(destinationName, username, guestId);
              if (room?.isActive && room.type === 'public' && !platformBanned && !guestBanned && !roomBanned && !roomMuted) {
                destAccess = { room, name: room.name, username };
              }
            }
          }
          if (!destAccess) {
            failures.push(destination.room);
            continue;
          }
          const message = await this.chatService.createMessage({
            room: destAccess.name,
            sender: username,
            senderDisplayName: destAccess.displayName,
            message: source.message,
            messageType: source.messageType || 'text',
            fileData: source.fileData,
            caption: caption || undefined,
            isForwarded: true,
            forwardedFrom: source.sender,
            readBy: [username],
          });
          this.server.to(destAccess.name).emit('receiveMessage', message);
          forwarded += 1;
        } else {
          if (!destination.conversationId) {
            failures.push('Invalid conversation destination');
            continue;
          }
          const conversation = await this.chatService.getDMConversationById(destination.conversationId);
          if (!conversation || !conversation.participants.includes(username)) {
            failures.push(destination.conversationId);
            continue;
          }
          const receiver = conversation.participants.find((p: string) => p !== username);
          if (!receiver) {
            failures.push(destination.conversationId);
            continue;
          }
          if (await this.chatService.isUserBlocked(receiver, username) ||
              !(await this.chatService.canReceiveDirectMessage(username, receiver))) {
            failures.push(receiver);
            continue;
          }
          const dmMessage = await this.chatService.sendDMMessage(
            destination.conversationId,
            username,
            receiver,
            source.message,
            source.messageType || 'text',
            source.fileData,
            undefined,
            undefined,
            { isForwarded: true, forwardedFrom: source.sender, caption: caption || undefined },
          );
          client.emit('receiveDMMessage', dmMessage);
          const receiverSockets = await this.chatService.getUserSocketIds(receiver);
          for (const s of receiverSockets) {
            this.server.to(s).emit('receiveDMMessage', dmMessage);
            this.server.to(s).emit('dmConversationUpdated', {
              conversationId: destination.conversationId,
              lastMessage: 'Forwarded a message',
              lastMessageSender: username,
              lastMessageAt: new Date(),
            });
          }
          forwarded += 1;
        }
      }

      client.emit('messageForwarded', { forwarded, failures });
      if (failures.length > 0 && forwarded === 0) {
        client.emit('error', { message: 'You cannot forward to the selected destinations.' });
      }
    } catch (e) {
      SecurityLogger.logError(e, { event: 'forwardMessage', user: client.data.user?.username });
      client.emit('error', { message: 'Failed to forward message.' });
    }
  }

  @SubscribeMessage('uploadDMFile')
  async handleUploadDMFile(
    @MessageBody() data: Dto.UploadDmFileDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const username = client.data.user?.username;
      if (!username) {
        client.emit('error', { message: 'Authentication required.' });
        return;
      }
      if (!(await this.authorizeDMContact(client, data.conversationId, data.receiver))) return;
      if (!(await this.checkRateLimit(username, client.handshake.address, client))) {
        client.emit('error', { status: 429, message: 'Rate limit exceeded. Please slow down.' });
        return;
      }


      let msgType = 'file';
      if (data.fileData.mimetype?.startsWith('image/')) msgType = 'image';
      if (data.fileData.mimetype?.startsWith('audio/')) msgType = 'voice';

      const dmMessage = await this.chatService.sendDMMessage(
        data.conversationId, username, data.receiver, 'Sent a file', msgType, data.fileData
      );

      client.emit('receiveDMMessage', dmMessage);
      const receiverSockets = await this.chatService.getUserSocketIds(data.receiver);
      for (const s of receiverSockets) {
        this.server.to(s).emit('receiveDMMessage', dmMessage);
      }

      // Notify receiver of conversation update
      for (const s of receiverSockets) {
        this.server.to(s).emit('dmConversationUpdated', {
          conversationId: data.conversationId,
          lastMessage: msgType === 'image' ? 'Sent an image' : 'Sent a file',
          lastMessageSender: username,
          lastMessageAt: new Date(),
        });
      }

      // Delivery confirmation
      if (receiverSockets.length > 0) {
        await this.chatService.markDMMessageDelivered(dmMessage._id.toString());
        client.emit('dmMessageDelivered', {
          conversationId: data.conversationId,
          messageId: dmMessage._id.toString(),
          deliveredAt: new Date().toISOString(),
        });
      }
    } catch (e) {
      SecurityLogger.logError(e, { event: 'uploadDMFile', user: client.data.user?.username });
      client.emit('error', { message: 'Failed to send file.' });
    }
  }


}
