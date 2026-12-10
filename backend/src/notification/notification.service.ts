// backend/notification/notification.service.ts
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Notification, NotificationDocument, NotificationType } from '../schemas/notification.schema';

@Injectable()
export class NotificationService {
    constructor(
        @InjectModel(Notification.name)
        private notificationModel: Model<NotificationDocument>,
    ) { }

    // Create a notification
    async createNotification(data: {
        recipientUsername: string;
        type: NotificationType;
        title: string;
        message: string;
        data?: any;
        actionUrl?: string;
        expiresAt?: Date;
        dedupeKey?: string;
    }): Promise<NotificationDocument> {
        if (data.dedupeKey) {
            const notification = await this.notificationModel.findOneAndUpdate(
                { dedupeKey: data.dedupeKey },
                { $setOnInsert: data },
                { new: true, upsert: true, setDefaultsOnInsert: true },
            ).exec();
            if (!notification) throw new Error('Failed to create notification.');
            return notification;
        }
        const notification = new this.notificationModel(data);
        return await notification.save();
    }

    // Get notifications for a user
    async getNotifications(
        username: string,
        options: {
            unreadOnly?: boolean;
            limit?: number;
            skip?: number;
        } = {}
    ): Promise<NotificationDocument[]> {
        const { unreadOnly = false, limit = 50, skip = 0 } = options;

        const query: any = {
            recipientUsername: username,
            isDeleted: false,
            type: { $ne: 'dm_received' },
        };

        if (unreadOnly) {
            query.isRead = false;
        }

        return await this.notificationModel
            .find(query)
            .sort({ createdAt: -1 })
            .limit(limit)
            .skip(skip)
            .exec();
    }

    // Get unread count
    async getUnreadCount(username: string): Promise<number> {
        return await this.notificationModel.countDocuments({
            recipientUsername: username,
            isRead: false,
            isDeleted: false,
            type: { $ne: 'dm_received' },
        });
    }

    // Mark notification as read
    async markAsRead(notificationId: string, username: string): Promise<NotificationDocument | null> {
        return await this.notificationModel
            .findOneAndUpdate(
                { _id: notificationId, recipientUsername: username },
                { isRead: true, readAt: new Date() },
                { new: true }
            )
            .exec();
    }

    // Mark all notifications as read
    async markAllAsRead(username: string): Promise<void> {
        await this.notificationModel.updateMany(
            { recipientUsername: username, isRead: false },
            { isRead: true, readAt: new Date() }
        );
    }

    // Delete notification
    async deleteNotification(notificationId: string, username: string): Promise<void> {
        await this.notificationModel
            .findOneAndUpdate(
                { _id: notificationId, recipientUsername: username },
                { isDeleted: true }
            )
            .exec();
    }

    // Delete all notifications for a user
    async deleteAllNotifications(username: string): Promise<void> {
        await this.notificationModel.updateMany(
            { recipientUsername: username },
            { isDeleted: true }
        );
    }

    // Helper: Create mention notification
    async createMentionNotification(
        recipientUsername: string,
        mentionedBy: string,
        room: string,
        messageId: string,
        messagePreview: string
    ): Promise<NotificationDocument> {
        return this.createNotification({
            recipientUsername,
            type: 'mention',
            title: 'You were mentioned',
            message: `@${mentionedBy} mentioned you in ${room}: "${messagePreview.substring(0, 50)}..."`,
            data: { messageId, room, mentionedBy },
            actionUrl: `/room/${room}?message=${messageId}`,
            expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        });
    }

    // Helper: Create room invite notification
    async createRoomInviteNotification(
        recipientUsername: string,
        invitedBy: string,
        roomName: string,
        inviteCode: string | null,
        roomId: string,
    ): Promise<NotificationDocument> {
        return this.createNotification({
            recipientUsername,
            type: 'room_invite',
            title: 'Room invitation',
            message: `${invitedBy} invited you to join ${roomName}`,
            data: { inviteCode, roomId, roomName, invitedBy },
            actionUrl: inviteCode
                ? `/invite/${encodeURIComponent(inviteCode)}`
                : `/room/${encodeURIComponent(roomName)}`,
            expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        });
    }

    // Helper: Create kicked notification
    async createKickedNotification(
        recipientUsername: string,
        kickedBy: string,
        room: string,
        reason?: string
    ): Promise<NotificationDocument> {
        return this.createNotification({
            recipientUsername,
            type: 'kicked',
            title: 'You were kicked',
            message: `You were kicked from ${room} by ${kickedBy}${reason ? `: ${reason}` : ''}`,
            data: { room, kickedBy, reason },
            expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        });
    }

    // Helper: Create banned notification
    async createBannedNotification(
        recipientUsername: string,
        bannedBy: string,
        room: string,
        reason?: string,
        durationMinutes?: number,
    ): Promise<NotificationDocument> {
        const durationMessage = durationMinutes
            ? ` for ${durationMinutes} minute${durationMinutes === 1 ? '' : 's'}`
            : '';
        return this.createNotification({
            recipientUsername,
            type: 'banned',
            title: 'You were banned',
            message: `You were banned from ${room}${durationMessage} by ${bannedBy}${reason ? `: ${reason}` : ''}`,
            data: { room, bannedBy, reason, durationMinutes },
            expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        });
    }

    // Helper: Create muted notification
    async createMutedNotification(
        recipientUsername: string,
        mutedBy: string,
        room: string,
        reason?: string,
        durationMinutes?: number,
    ): Promise<NotificationDocument> {
        const durationMessage = durationMinutes
            ? ` for ${durationMinutes} minute${durationMinutes === 1 ? '' : 's'}`
            : '';
        return this.createNotification({
            recipientUsername,
            type: 'muted',
            title: 'You were muted',
            message: `You were muted in ${room}${durationMessage} by ${mutedBy}${reason ? `: ${reason}` : ''}`,
            data: { room, mutedBy, reason, durationMinutes },
            expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        });
    }

    async createUnmutedNotification(
        recipientUsername: string,
        room: string,
        unmutedBy?: string,
        expired = false,
    ): Promise<NotificationDocument> {
        return this.createNotification({
            recipientUsername,
            type: 'unmuted',
            title: expired ? 'Your mute has expired' : 'You were unmuted',
            message: expired
                ? `Your mute in ${room} has expired`
                : `You were unmuted in ${room} by ${unmutedBy}`,
            data: { room, unmutedBy, expired },
            actionUrl: `/room/${room}`,
            expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        });
    }

    // Helper: Create promoted notification
    async createPromotedNotification(
        recipientUsername: string,
        promotedBy: string,
        room: string,
        newRole: 'admin' | 'global_mod' | 'moderator' | 'member' | 'admin_removed' | 'global_mod_removed'
    ): Promise<NotificationDocument> {
        let title = 'You were promoted';
        let message = `You were promoted to ${newRole} in ${room} by ${promotedBy}`;

        if (newRole === 'admin_removed') {
            title = 'Admin Status Removed';
            message = `Your global admin status was removed by ${promotedBy}`;
        } else if (newRole === 'global_mod_removed') {
            title = 'Global Moderator Status Removed';
            message = `Your global moderator status was removed by ${promotedBy}`;
        } else if (newRole === 'admin' || newRole === 'global_mod') {
            title = newRole === 'admin' ? 'Global Admin Role Granted' : 'Global Moderator Role Granted';
            message = `You were granted the ${newRole === 'admin' ? 'Global Admin' : 'Global Moderator'} role by ${promotedBy}`;
        } else if (newRole === 'member') {
            title = 'Role Changed';
            message = `Your role in ${room} was changed to member by ${promotedBy}`;
        }

        return this.createNotification({
            recipientUsername,
            type: 'promoted',
            title,
            message,
            data: { room, promotedBy, newRole },
            actionUrl: room === 'PLATFORM' ? undefined : `/room/${room}`,
            expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        });
    }

    // Helper: Create system error notification
    async createSystemErrorNotification(
        recipientUsername: string,
        errorMessage: string
    ): Promise<NotificationDocument> {
        return this.createNotification({
            recipientUsername,
            type: 'system_error',
            title: 'System Error',
            message: errorMessage,
            expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        });
    }

    // Helper: Create unbanned notification
    async createUnbannedNotification(
        recipientUsername: string,
        room: string,
        unbannedBy: string
    ): Promise<NotificationDocument> {
        return this.createNotification({
            recipientUsername,
            type: 'unbanned',
            title: 'You were unbanned',
            message: `You were unbanned from ${room} by ${unbannedBy}`,
            data: { room, unbannedBy },
            actionUrl: `/room/${room}`,
            expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        });
    }

    // Helper: Create friend request notification
    async createFriendRequestNotification(
        recipientUsername: string,
        fromUsername: string
    ): Promise<NotificationDocument> {
        return this.createNotification({
            recipientUsername,
            type: 'friend_request',
            title: 'New Friend Request',
            message: `${fromUsername} sent you a friend request`,
            data: { fromUsername },
            expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        });
    }

    // Helper: Create friend accepted notification
    async createFriendAcceptedNotification(
        recipientUsername: string,
        fromUsername: string
    ): Promise<NotificationDocument> {
        return this.createNotification({
            recipientUsername,
            type: 'friend_accepted',
            title: 'Friend Request Accepted',
            message: `${fromUsername} accepted your friend request`,
            data: { fromUsername },
            expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        });
    }

    // Helper: Create DM received notification
    async createDMReceivedNotification(
        recipientUsername: string,
        fromUsername: string,
        conversationId: string
    ): Promise<NotificationDocument> {
        return this.createNotification({
            recipientUsername,
            type: 'dm_received',
            title: 'New Direct Message',
            message: `You received a new message from ${fromUsername}`,
            data: { fromUsername, conversationId },
            expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        });
    }

    // Helper: Create platform banned notification
    async createPlatformBannedNotification(
        recipientUsername: string,
        bannedBy: string,
        reason?: string
    ): Promise<NotificationDocument> {
        return this.createNotification({
            recipientUsername,
            type: 'platform_banned',
            title: 'Account Banned',
            message: `Your account was banned by ${bannedBy}${reason ? ` for: ${reason}` : ''}`,
            data: { bannedBy, reason },
            expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        });
    }

    // Cleanup old notifications (run as cron job)
    async cleanupOldNotifications(): Promise<number> {
        const result = await this.notificationModel.deleteMany({
            expiresAt: { $lt: new Date() },
        });
        return result.deletedCount;
    }

    async createPlatformModerationNotification(
        recipientUsername: string,
        type:
            | 'platform_banned'
            | 'platform_suspended'
            | 'platform_warning'
            | 'platform_unbanned'
            | 'platform_unsuspended',
        moderator: string,
        reason: string,
        suspendedUntil?: Date,
        dedupeKey?: string,
    ): Promise<NotificationDocument> {
        const title = type === 'platform_banned'
            ? 'Platform account banned'
            : type === 'platform_suspended'
                ? 'Platform account suspended'
                : type === 'platform_unbanned'
                    ? 'Platform ban lifted'
                    : type === 'platform_unsuspended'
                        ? 'Platform suspension lifted'
                        : 'Platform warning';
        const message = type === 'platform_suspended' && suspendedUntil
            ? `Your account was suspended by ${moderator} until ${suspendedUntil.toISOString()}.${reason ? ` Reason: ${reason}` : ''}`
            : type === 'platform_banned'
                ? `Your account was permanently banned by ${moderator}.${reason ? ` Reason: ${reason}` : ''}`
                : type === 'platform_unbanned'
                    ? `Your platform ban was lifted by ${moderator}.${reason ? ` Reason: ${reason}` : ''}`
                    : type === 'platform_unsuspended'
                        ? `Your platform suspension was lifted by ${moderator}.${reason ? ` Reason: ${reason}` : ''}`
                        : `You received a warning from ${moderator}.${reason ? ` Reason: ${reason}` : ''}`;

        return this.createNotification({
            recipientUsername,
            type,
            title,
            message,
            data: { moderator, reason, suspendedUntil },
            expiresAt: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000),
            ...(dedupeKey ? { dedupeKey } : {}),
        });
    }
}
