import { SubscribeMessage, MessageBody, ConnectedSocket } from '@nestjs/websockets';
import { AuthenticatedSocket } from '../../../middleware/socket-auth.middleware';
import { SecurityLogger } from '../../utils/security-logger';
import * as Dto from '../dto/chat.dto';
import { wallpapers } from '../wallpapers';
import { ChatGatewaySocialHandlers } from './chat.gateway-social';

export abstract class ChatGatewayAppearanceHandlers extends ChatGatewaySocialHandlers {
  @SubscribeMessage('getChatAppearance')
  async getChatAppearance(@MessageBody() data: Dto.ChatAppearanceDto, @ConnectedSocket() client: AuthenticatedSocket) {
    return this.appearanceRequest(data, client, false);
  }

  @SubscribeMessage('updateChatAppearance')
  async updateChatAppearance(@MessageBody() data: Dto.UpdateChatAppearanceDto, @ConnectedSocket() client: AuthenticatedSocket) {
    return this.appearanceRequest(data, client, true);
  }

  private async appearanceRequest(data: Dto.ChatAppearanceDto | Dto.UpdateChatAppearanceDto,
    client: AuthenticatedSocket, write: boolean) {
    const denied = { success: false, status: 403, message: 'You cannot access this appearance setting.' };
    const identity = client.data.user;
    const { kind, id } = data;
    if (!identity?.username || (kind === 'dm' && !/^[a-f0-9]{24}$/.test(id))) return denied;
    const { username, userId } = identity;
    const registered = identity.type === 'access' && !!userId;
    if (!registered && (write || kind === 'dm')) return denied;

    try {
      if (write && !await this.checkRateLimit(username, client.handshake.address, client)) {
        return { success: false, status: 429, message: 'Please wait before changing the background again.' };
      }
      const access = kind === 'room' ? await this.authorizeRoomAccess(client, id) : null;
      if (kind === 'room' && (!access || access.name !== id)) return denied;
      const dm = kind === 'dm' ? await this.chatService.getDMConversationById(id) : null;
      if (kind === 'dm' && (dm?.participants?.length !== 2 || !dm.participants.includes(username))) return denied;

      const user = registered ? await this.chatService.getUserById(userId) : null;
      if (registered && user?.username !== username) return denied;
      const globalStaff = registered && ['owner', 'admin', 'global_mod'].includes(
        this.chatService.getEffectiveGlobalRole(username, user.globalRole),
      );
      const room = access?.room;
      const canEdit = registered && (kind === 'dm' || globalStaff ||
        room?.createdBy === username || !!room?.moderators?.includes(username));
      if (!write) {
        const appearance = (room ?? dm).appearance;
        return { success: true, kind, id, canEdit, wallpapers,
          backgroundId: appearance?.backgroundId ?? 'default', revision: appearance?.revision ?? 0 };
      }
      if (!canEdit || !('backgroundId' in data)) return denied;
      const { backgroundId } = data;
      if (backgroundId !== 'default' && !wallpapers.some(item => item.id === backgroundId)) {
        return { success: false, status: 400, message: 'Unknown wallpaper.' };
      }
      const change = await this.chatService.changeAppearance(
        kind, id, backgroundId, { username, userId }, globalStaff, room?._id,
      );
      if (!change) return denied;
      const payload = { kind, id, backgroundId, revision: change.revision };
      const channels = kind === 'room' ? [id] : (await Promise.all(
        change.participants.map(name => this.chatService.getUserSocketIds(name)),
      )).flat();
      if (channels.length) this.server.to(channels).emit('chatAppearanceUpdated', payload);
      return { success: true, ...payload };
    } catch (error) {
      SecurityLogger.logError(error, { event: 'chatAppearance', kind, id });
      return { success: false, status: 500, message: 'Could not sync the background. Please retry.' };
    }
  }
}
