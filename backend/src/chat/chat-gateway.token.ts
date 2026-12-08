import { NotificationDocument } from '../schemas/notification.schema';

export const CHAT_GATEWAY = Symbol('CHAT_GATEWAY');

export interface ChatNotificationGateway {
  emitNotificationToUser(username: string, notification: NotificationDocument): Promise<void>;
  disconnectUserSockets(username: string): Promise<void>;
}
