import { Injectable } from '@nestjs/common';
import { UserDocument } from '../schemas/user.schema';
import { ChatService } from './chat.service';

export interface ModerationRoom {
  name: string;
  members?: string[];
  moderators?: string[];
  createdBy?: string;
}

export interface ModerationPermission {
  allowed: boolean;
  reason?: string;
  targetUser?: UserDocument;
  recordReason?: string;
  relatedRecordId?: string;
  code?: 'insufficient_rank' | 'hierarchy_violation' | 'invalid_target' | 'target_not_eligible';
}

@Injectable()
export class ModerationPermissionService {
  constructor(private readonly chatService: ChatService) {}

  async canKick(actor: string, target: string, room: ModerationRoom): Promise<ModerationPermission> {
    if (actor === target) return this.deny('You cannot kick yourself.', 'invalid_target');
    if (this.chatService.isOwner(target)) {
      return this.deny('You cannot kick the platform owner.', 'target_not_eligible');
    }

    const eligibility = await this.getTargetEligibility(target, room);
    if (!eligibility.exists) return this.deny('Target user not found.', 'invalid_target');
    if (!eligibility.isActive) {
      return this.deny('Target user must be active in the room to be kicked.', 'target_not_eligible');
    }

    return this.checkHierarchy(actor, target, room.name, 'kick');
  }

  async canBan(actor: string, target: string, room: ModerationRoom): Promise<ModerationPermission> {
    if (actor === target) return this.deny('You cannot ban yourself.', 'invalid_target');
    if (this.chatService.isOwner(target)) {
      return this.deny('You cannot ban the platform owner.', 'target_not_eligible');
    }

    const eligibility = await this.getTargetEligibility(target, room);
    if (!eligibility.exists) return this.deny('Target user not found.', 'invalid_target');
    if (!eligibility.isRoomMember) {
      return this.deny('Target user must be a room member before being banned.', 'target_not_eligible');
    }

    return this.checkHierarchy(actor, target, room.name, 'ban');
  }

  async canMute(actor: string, target: string, room: ModerationRoom): Promise<ModerationPermission> {
    if (actor === target) return this.deny('You cannot mute yourself.', 'invalid_target');
    if (this.chatService.isOwner(target)) {
      return this.deny('You cannot mute the platform owner.', 'target_not_eligible');
    }

    const eligibility = await this.getTargetEligibility(target, room);
    if (!eligibility.exists) return this.deny('Target user not found.', 'invalid_target');
    if (!eligibility.isRoomMember) {
      return this.deny('Target user must be a room member before being muted.', 'target_not_eligible');
    }

    return this.checkHierarchy(actor, target, room.name, 'mute');
  }

  async canUnmute(actor: string, target: string, room: ModerationRoom): Promise<ModerationPermission> {
    const hierarchy = await this.checkHierarchy(actor, target, room.name, 'unmute');
    if (!hierarchy.allowed) return hierarchy;
    const mute = (await this.chatService.getRoomMutes(room.name))
      .find(record => record.username === target);
    if (!mute) return this.deny('This user is not currently muted in the room.', 'invalid_target');
    return this.allow({
      recordReason: mute.reason,
      relatedRecordId: mute.id || mute.mutedAt?.toISOString(),
    });
  }

  async canUnban(actor: string, target: string, room: ModerationRoom): Promise<ModerationPermission> {
    if (actor === target) return this.deny('You cannot unban yourself.', 'invalid_target');

    const actorWeight = await this.chatService.getUserHierarchyWeight(actor, room.name);
    const targetWeight = await this.chatService.getUserHierarchyWeight(target, room.name);
    if (actorWeight === 0) {
      return this.deny('You do not have permission to unban users.', 'insufficient_rank');
    }
    if (actorWeight <= targetWeight) {
      return this.deny(
        'Hierarchy violation: You cannot unban someone at or above your level.',
        'hierarchy_violation',
      );
    }

    const userBan = (await this.chatService.getRoomBans(room.name))
      .find(ban => ban.username === target);
    if (!userBan && !await this.chatService.isUserBanned(room.name, target)) {
      return this.deny('This user is not currently banned from the room.', 'invalid_target');
    }

    if (userBan && userBan.bannedBy !== actor) {
      const issuerWeight = userBan.bannedByWeight ??
        await this.chatService.getUserHierarchyWeight(userBan.bannedBy, room.name);
      if (actorWeight <= issuerWeight) {
        return this.deny(
          'You cannot reverse a ban placed by someone at or above your level.',
          'hierarchy_violation',
        );
      }
    }

    return this.allow({ relatedRecordId: userBan?._id.toString() });
  }

  async canPromote(
    actor: string,
    target: string,
    room: ModerationRoom,
  ): Promise<ModerationPermission> {
    if (!this.chatService.isOwner(actor) &&
      room.createdBy !== actor &&
      !await this.chatService.isGlobalModOrAdmin(actor)) {
      return this.deny('You do not have permission to change user roles.', 'insufficient_rank');
    }

    if (this.chatService.isOwner(target)) {
      return this.deny('You cannot change the platform owner\'s role.', 'target_not_eligible');
    }

    const targetUser = await this.chatService.getUserByUsername(target);
    if (!targetUser) return this.deny('Target user not found.', 'invalid_target');
    if (!room.members?.includes(target)) {
      return this.deny('User must be a room member before promotion.', 'target_not_eligible');
    }
    const [actorWeight, targetWeight] = await Promise.all([
      this.chatService.getUserHierarchyWeight(actor, room.name),
      this.chatService.getUserHierarchyWeight(target, room.name),
    ]);
    if (actorWeight <= targetWeight) {
      return this.deny('Hierarchy violation: You cannot change the role of someone at or above your level.', 'hierarchy_violation');
    }
    if (!targetUser.isVerified) {
      return this.deny(
        'Only users with verified emails can be promoted to moderator or admin.',
        'target_not_eligible',
      );
    }
    if (await this.chatService.isPlatformBanned(target)) {
      return this.deny('Cannot promote a banned or suspended user.', 'target_not_eligible');
    }
    if (await this.chatService.isUserBanned(room.name, target)) {
      return this.deny('Target user is banned from the room.', 'target_not_eligible');
    }

    return this.allow({ targetUser });
  }

  async canDemote(actor: string, target: string, room: ModerationRoom): Promise<ModerationPermission> {
    if (!this.chatService.isOwner(actor) && room.createdBy !== actor && !await this.chatService.isGlobalModOrAdmin(actor)) {
      return this.deny('You do not have permission to change user roles.', 'insufficient_rank');
    }
    if (this.chatService.isOwner(target)) {
      return this.deny('You cannot change the platform owner\'s role.', 'target_not_eligible');
    }
    if (!room.moderators?.includes(target)) {
      return this.deny('The user is not a moderator in this room.', 'target_not_eligible');
    }

    const [actorWeight, targetWeight] = await Promise.all([
      this.chatService.getUserHierarchyWeight(actor, room.name),
      this.chatService.getUserHierarchyWeight(target, room.name),
    ]);
    if (actorWeight <= targetWeight) {
      return this.deny('Hierarchy violation: You cannot change the role of someone at or above your level.', 'hierarchy_violation');
    }
    return this.allow();
  }

  private async getTargetEligibility(target: string, room: ModerationRoom) {
    const [targetUser, roomUsers] = await Promise.all([
      this.chatService.getUserByUsername(target),
      this.chatService.getUsersInRoom(room.name),
    ]);
    const isActive = roomUsers.some(user => user.name === target);
    return {
      exists: !!targetUser || isActive,
      isActive,
      isRoomMember: isActive || !!room.members?.includes(target),
    };
  }

  private async checkHierarchy(
    actor: string,
    target: string,
    room: string,
    action: string,
  ): Promise<ModerationPermission> {
    const [actorWeight, targetWeight] = await Promise.all([
      this.chatService.getUserHierarchyWeight(actor, room),
      this.chatService.getUserHierarchyWeight(target, room),
    ]);
    if (actorWeight === 0) {
      return this.deny(`You do not have permission to ${action} users.`, 'insufficient_rank');
    }
    if (actorWeight <= targetWeight) {
      return this.deny(
        `Hierarchy violation: You cannot ${action} someone at or above your level.`,
        'hierarchy_violation',
      );
    }
    return this.allow();
  }

  private allow(
    extra: Pick<ModerationPermission, 'relatedRecordId' | 'recordReason' | 'targetUser'> = {},
  ): ModerationPermission {
    return { allowed: true, ...extra };
  }

  private deny(reason: string, code: ModerationPermission['code']): ModerationPermission {
    return { allowed: false, reason, code };
  }
}
