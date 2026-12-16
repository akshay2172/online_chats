import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Badge, BadgeDocument } from '../schemas/badge.schema';
import { UserBadge, UserBadgeDocument } from '../schemas/user-badge.schema';
import { BadgeAudit, BadgeAuditDocument } from '../schemas/badge-audit.schema';
import { User, UserDocument } from '../schemas/user.schema';
import { Room, RoomDocument } from '../schemas/room.schema';
import { UserStats, UserStatsDocument } from '../schemas/user-stats.schema';
import { NotificationService } from '../notification/notification.service';
import { CATEGORY_ORDER, getDefaultBadgeDefinitions } from './badge-definitions';

type Lean<T> = T & { _id: any; createdAt?: Date; updatedAt?: Date };

export interface PublicBadge {
  code: string;
  name: string;
  description: string;
  icon: string;
  category: string;
  rarity: string;
  scope: 'global' | 'room';
  hint?: string;
  isSecret?: boolean;
  earnedAt?: Date;
  awardedBy?: string;
  awardedByUsername?: string;
  reason?: string;
  roomId?: string | null;
  roomName?: string | null;
  isDisplayed?: boolean;
  progress?: { current: number; target: number; percent: number };
  recipientUsername?: string;
}

@Injectable()
export class BadgesService implements OnModuleInit {
  private readonly logger = new Logger(BadgesService.name);

  constructor(
    @InjectModel(Badge.name) private readonly badgeModel: Model<BadgeDocument>,
    @InjectModel(UserBadge.name) private readonly userBadgeModel: Model<UserBadgeDocument>,
    @InjectModel(BadgeAudit.name) private readonly auditModel: Model<BadgeAuditDocument>,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(Room.name) private readonly roomModel: Model<RoomDocument>,
    @InjectModel(UserStats.name) private readonly statsModel: Model<UserStatsDocument>,
    private readonly notificationService: NotificationService,
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      for (const def of getDefaultBadgeDefinitions()) {
        await this.badgeModel.updateOne(
          { code: def.code },
          {
            $setOnInsert: {
              ...def,
              isSecret: def.isSecret || false,
              isActive: true,
            },
          },
          { upsert: true },
        ).exec();
      }
    } catch (error) {
      this.logger.error(`Badge definition seed failed: ${(error as Error).message}`);
    }
  }

  private stripDefinition(def: any): PublicBadge {
    return {
      code: def.code,
      name: def.name,
      description: def.description,
      icon: def.icon,
      category: def.category,
      rarity: def.rarity,
      scope: def.scope,
      ...(def.hint ? { hint: def.hint } : {}),
      ...(def.isSecret ? { isSecret: true } : {}),
    };
  }

  async getDefinitions(scope?: 'global' | 'room'): Promise<PublicBadge[]> {
    const query: any = { isActive: true };
    if (scope) query.scope = scope;
    const defs = await this.badgeModel.find(query).sort({ sortOrder: 1, code: 1 }).lean();
    return defs.map(def => this.stripDefinition(def));
  }

  async resolveUser(userIdOrUsername: string): Promise<Lean<UserDocument> | null> {
    if (!userIdOrUsername) return null;
    if (/^[a-fA-F0-9]{24}$/.test(userIdOrUsername)) {
      const byId = await this.userModel.findById(userIdOrUsername).lean();
      if (byId) return byId as Lean<UserDocument>;
    }
    const byUsername = await this.userModel.findOne({ username: userIdOrUsername }).lean();
    return (byUsername as Lean<UserDocument>) || null;
  }

  private async definitionMap(): Promise<Map<string, Lean<BadgeDocument>>> {
    const defs = await this.badgeModel.find({}).lean();
    return new Map(defs.map(def => [def.code, def as Lean<BadgeDocument>]));
  }

  private publicEarned(record: Lean<UserBadgeDocument>, def: Lean<BadgeDocument> | undefined): PublicBadge | null {
    if (!def || def.isActive === false) return null;
    return {
      ...this.stripDefinition(def),
      earnedAt: record.earnedAt,
      awardedBy: record.awardedBy,
      ...(record.awardedByUsername ? { awardedByUsername: record.awardedByUsername } : {}),
      ...(record.reason ? { reason: record.reason } : {}),
      roomId: record.roomId ? String(record.roomId) : null,
      roomName: record.roomName || null,
      isDisplayed: !!record.isDisplayed,
    };
  }

  private async getStatsObject(userId: Types.ObjectId): Promise<any> {
    const stats = await this.statsModel.findOne({ userId }).lean();
    return stats || {
      userId,
      totalMessagesSent: 0,
      roomMessagesSent: 0,
      directMessagesSent: 0,
      totalReactionsReceived: 0,
      funnyReactionsReceived: 0,
      totalRoomsCreated: 0,
      activeDates: [],
      lateNightDates: [],
      interactedUsers: [],
      roomMessageCounts: {},
      maxDailyMessages: 0,
      dailyMessageCount: 0,
    };
  }

  private longestStreak(dates: string[]): number {
    const sorted = Array.from(new Set(dates || []))
      .map(d => Date.parse(`${d}T00:00:00.000Z`))
      .filter(n => Number.isFinite(n))
      .sort((a, b) => a - b);
    let best = 0;
    let current = 0;
    let previous = 0;
    for (const day of sorted) {
      current = previous && day - previous === 86400000 ? current + 1 : 1;
      previous = day;
      if (current > best) best = current;
    }
    return best;
  }

  private async countEarnedGlobal(userId: Types.ObjectId, excludeCode?: string): Promise<number> {
    const defs = await this.badgeModel.find({ scope: 'global', isActive: true }).select('code').lean();
    const valid = new Set(defs.map(d => d.code).filter(code => code !== excludeCode));
    const earned = await this.userBadgeModel.find({ userId, scope: 'global' }).select('badgeCode').lean();
    return earned.filter(e => valid.has(e.badgeCode)).length;
  }

  private progressFor(
    def: Lean<BadgeDocument>,
    stats: any,
    user: Lean<UserDocument>,
    earnedGlobalCount: number,
  ): { current: number; target: number; percent: number } | null {
    const c = def.criteria || ({} as any);
    const threshold = Number(c.threshold || 1);
    let current: number | null = null;
    switch (c.type) {
      case 'message_count': current = Number(stats[c.statKey || 'totalMessagesSent'] || 0); break;
      case 'reaction_count': current = Number(stats[c.statKey || 'funnyReactionsReceived'] || 0); break;
      case 'daily_message_count': current = Number(stats.maxDailyMessages || stats.dailyMessageCount || 0); break;
      case 'streak_days': current = this.longestStreak(stats.activeDates); break;
      case 'late_night_activity': current = (stats.lateNightDates || []).length; break;
      case 'unique_interactions': current = (stats.interactedUsers || []).length; break;
      case 'rooms_created': current = Number(stats.totalRoomsCreated || 0); break;
      case 'room_message_count': {
        const counts = Object.values(stats.roomMessageCounts || {}).map(Number);
        current = counts.length ? Math.max(...counts) : 0;
        break;
      }
      case 'membership_days': {
        const created = user.createdAt ? new Date(user.createdAt).getTime() : Date.now();
        current = Math.max(0, Math.floor((Date.now() - created) / 86400000));
        break;
      }
      case 'joined_before':
        current = user.createdAt && new Date(user.createdAt).getTime() <= Date.parse(c.cutoff) ? 1 : 0;
        return { current, target: 1, percent: current >= 1 ? 100 : 0 };
      case 'badge_collection':
        current = earnedGlobalCount;
        break;
      default:
        return null;
    }
    const target = Math.max(1, threshold);
    const safeCurrent = Math.max(0, Math.min(Number(current || 0), target));
    return {
      current: Number(current || 0),
      target,
      percent: Math.min(100, Math.round((safeCurrent / target) * 100)),
    };
  }

  private compactBadge(def: Lean<BadgeDocument>): PublicBadge {
    return this.stripDefinition(def);
  }

  async getUserBadges(userIdOrUsername: string): Promise<any> {
    const user = await this.resolveUser(userIdOrUsername);
    if (!user) throw new NotFoundException('User not found.');
    const [records, defs] = await Promise.all([
      this.userBadgeModel.find({ userId: user._id }).sort({ earnedAt: -1 }).lean(),
      this.definitionMap(),
    ]);
    const badges = records
      .map(record => this.publicEarned(record as Lean<UserBadgeDocument>, defs.get(record.badgeCode)))
      .filter(Boolean) as PublicBadge[];
    const featured = (user.featuredBadges || [])
      .map(code => defs.get(code))
      .filter((def): def is Lean<BadgeDocument> => !!def && def.scope === 'global' && def.isActive !== false)
      .map(def => this.compactBadge(def));
    return { userId: String(user._id), username: user.username, featuredBadges: featured, badges };
  }

  async getBadgeProfiles(usernames: string[], roomIdOrName?: string): Promise<Record<string, any>> {
    const unique = Array.from(new Set((usernames || []).filter(n => typeof n === 'string' && n && !n.startsWith('Guest_')))).slice(0, 100);
    if (!unique.length) return {};
    const [users, defs] = await Promise.all([
      this.userModel.find({ username: { $in: unique } }).select('username featuredBadges').lean(),
      this.definitionMap(),
    ]);
    let room: any = null;
    if (roomIdOrName) room = await this.findRoom(roomIdOrName);
    const userIds = users.map(u => u._id);
    const records = userIds.length
      ? await this.userBadgeModel
        .find({
          userId: { $in: userIds },
          ...(room ? { scope: 'room', roomId: room._id } : { scope: 'global' }),
        })
        .lean()
      : [];

    const byUser = new Map<string, Lean<UserBadgeDocument>[]>();
    for (const record of records) {
      const key = String(record.userId);
      if (!byUser.has(key)) byUser.set(key, []);
      byUser.get(key)!.push(record as Lean<UserBadgeDocument>);
    }

    const result: Record<string, any> = {};
    for (const user of users) {
      const featuredCodes = user.featuredBadges || [];
      const featuredDefs = featuredCodes
        .map(code => defs.get(code))
        .filter((def): def is Lean<BadgeDocument> => !!def && def.scope === 'global' && def.isActive !== false);
      const roomRecords = room
        ? (byUser.get(String(user._id)) || [])
          .filter(r => r.scope === 'room' && String(r.roomId) === String(room._id))
          .map(r => this.publicEarned(r, defs.get(r.badgeCode)))
          .filter(Boolean)
        : [];
      result[user.username] = {
        username: user.username,
        featuredBadges: featuredDefs.map(def => this.compactBadge(def)),
        totalFeatured: featuredDefs.length,
        roomBadges: roomRecords,
      };
    }
    return result;
  }

  private async findRoom(roomIdOrName: string): Promise<Lean<RoomDocument> | null> {
    if (!roomIdOrName) return null;
    if (/^[a-fA-F0-9]{24}$/.test(roomIdOrName)) {
      const byId = await this.roomModel.findById(roomIdOrName).lean();
      if (byId) return byId as Lean<RoomDocument>;
    }
    const byName = await this.roomModel.findOne({ name: roomIdOrName }).lean();
    return (byName as Lean<RoomDocument>) || null;
  }

  private async awardInternal(
    user: Lean<UserDocument>,
    def: Lean<BadgeDocument>,
    room: Lean<RoomDocument> | null,
    awardedBy: string,
    awardedByUsername?: string,
    reason?: string,
  ): Promise<PublicBadge | null> {
    const now = new Date();
    try {
      const record = await this.userBadgeModel.create({
        userId: user._id,
        badgeCode: def.code,
        scope: def.scope,
        roomId: room ? room._id : null,
        roomName: room ? room.name : undefined,
        earnedAt: now,
        awardedBy,
        awardedByUsername,
        reason,
        isDisplayed: false,
      });
      const badge: PublicBadge = {
        ...this.stripDefinition(def),
        earnedAt: now,
        awardedBy,
        awardedByUsername,
        reason,
        roomId: room ? String(room._id) : null,
        roomName: room ? room.name : null,
        isDisplayed: false,
        recipientUsername: user.username,
      };
      try {
        const scopeKey = def.scope === 'room' && room ? `room:${room._id}` : 'global';
        await this.notificationService.createNotification({
          recipientUsername: user.username,
          type: 'achievement_unlocked',
          title: 'Achievement Unlocked!',
          message: `${def.icon} ${def.name}\n${def.description}`,
          data: {
            badgeCode: def.code,
            icon: def.icon,
            name: def.name,
            description: def.description,
            rarity: def.rarity,
            scope: def.scope,
            roomId: room ? String(room._id) : null,
            roomName: room ? room.name : null,
          },
          actionUrl: `/profile/${encodeURIComponent(user.username)}`,
          expiresAt: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000),
          dedupeKey: `badge-award:${String(user._id)}:${def.code}:${scopeKey}`,
        });
      } catch (notificationError) {
        this.logger.warn(`Could not create badge notification: ${(notificationError as Error).message}`);
      }
      return badge;
    } catch (error: any) {
      if (error?.code === 11000) return null;
      throw error;
    }
  }

  /** Evaluate every automatic criterion for a user. Manual/challenge badges are untouched. */
  async evaluateBadges(username: string): Promise<PublicBadge[]> {
    if (!username || username.startsWith('Guest_')) return [];
    const user = await this.resolveUser(username);
    if (!user) return [];
    const [stats, defs] = await Promise.all([
      this.getStatsObject(user._id),
      this.badgeModel.find({ isActive: true }).sort({ sortOrder: 1 }).lean(),
    ]);
    const earnedGlobal = new Set(
      (await this.userBadgeModel.find({ userId: user._id, scope: 'global' }).select('badgeCode').lean()).map(r => r.badgeCode),
    );
    const rewarded: PublicBadge[] = [];

    for (const rawDef of defs) {
      const def = rawDef as Lean<BadgeDocument>;
      if (def.scope === 'room' && def.criteria?.type === 'room_message_count') {
        const counts = Object.entries(stats.roomMessageCounts || {});
        for (const [roomKey, count] of counts) {
          if (Number(count) < Number(def.criteria.threshold || 100)) continue;
          let room: Lean<RoomDocument> | null = null;
          if (/^[a-fA-F0-9]{24}$/.test(roomKey)) {
            const roomDoc = await this.roomModel.findById(roomKey).lean();
            if (roomDoc && (roomDoc as any).isActive !== false) room = roomDoc as Lean<RoomDocument>;
          }
          if (!room) continue;
          const badge = await this.awardInternal(user, def, room, 'system');
          if (badge) rewarded.push(badge);
        }
        continue;
      }
      if (def.scope !== 'global') continue;
      const criterion = def.criteria || ({} as any);
      if (!criterion.type || ['manual', 'challenge'].includes(criterion.type)) continue;

      let eligible = false;
      if (criterion.type === 'badge_collection') {
        const count = Array.from(earnedGlobal).filter(code => code !== def.code).length;
        eligible = count >= Number(criterion.threshold || 8);
      } else {
        const progress = this.progressFor(def, stats, user, 0);
        eligible = !!progress && progress.current >= progress.target;
      }
      if (!eligible) continue;
      const badge = await this.awardInternal(user, def, null, 'system');
      if (badge) {
        earnedGlobal.add(def.code);
        rewarded.push(badge);
      }
    }
    return rewarded;
  }

  async getAchievements(userIdOrUsername: string): Promise<any> {
    const resolved = await this.resolveUser(userIdOrUsername);
    if (!resolved) throw new NotFoundException('User not found.');
    await this.evaluateBadges(resolved.username);
    const user = (await this.resolveUser(userIdOrUsername))!;
    const [stats, defs, records] = await Promise.all([
      this.getStatsObject(user._id),
      this.badgeModel.find({ isActive: true }).sort({ sortOrder: 1, code: 1 }).lean(),
      this.userBadgeModel.find({ userId: user._id }).sort({ earnedAt: -1 }).lean(),
    ]);
    const defMap = new Map(defs.map(d => [d.code, d as Lean<BadgeDocument>]));
    const earned: PublicBadge[] = [];
    const earnedGlobalCodes = new Set<string>();
    for (const record of records) {
      const badge = this.publicEarned(record as Lean<UserBadgeDocument>, defMap.get(record.badgeCode));
      if (!badge) continue;
      earned.push(badge);
      if (badge.scope === 'global') earnedGlobalCodes.add(badge.code);
    }
    const earnedGlobalCount = earned.filter(b => b.scope === 'global').length;

    const inProgress: PublicBadge[] = [];
    const locked: PublicBadge[] = [];

    for (const rawDef of defs) {
      const def = rawDef as Lean<BadgeDocument>;
      if (def.scope === 'global' && earnedGlobalCodes.has(def.code)) continue;
      if (def.scope === 'room' && def.criteria?.type === 'room_message_count' &&
        earned.some(b => b.scope === 'room' && b.code === def.code && b.roomName)) {
        // Still show room-chatterbox progress for other rooms if this is a
        // partial run; for the simple card, one earned entry is enough.
        continue;
      }
      const progress = this.progressFor(def, stats, user, earnedGlobalCount);
      const isAutomatic = progress !== null;
      if (isAutomatic && progress && progress.current > 0 && progress.current < progress.target) {
        inProgress.push({ ...this.stripDefinition(def), progress });
      } else {
        const lockedBadge: PublicBadge = { ...this.stripDefinition(def) };
        if (def.isSecret) {
          lockedBadge.description = 'Secret achievement. Unlock it to reveal the details.';
          delete lockedBadge.hint;
        } else if (!lockedBadge.hint && progress) {
          lockedBadge.hint = `Progress: ${progress.current} / ${progress.target}`;
        }
        locked.push(lockedBadge);
      }
    }

    const categories = CATEGORY_ORDER.map(category => ({
      category,
      earned: earned.filter(b => b.category === category),
      inProgress: inProgress.filter(b => b.category === category),
      locked: locked.filter(b => b.category === category),
    })).filter(group => group.earned.length || group.inProgress.length || group.locked.length);

    const featured = (user.featuredBadges || [])
      .map(code => defMap.get(code))
      .filter((def): def is Lean<BadgeDocument> => !!def && def.scope === 'global' && def.isActive !== false)
      .map(def => this.compactBadge(def));

    return {
      userId: String(user._id),
      username: user.username,
      featuredBadges: featured,
      featuredBadgeCodes: user.featuredBadges || [],
      earned,
      inProgress,
      locked,
      categories,
      stats: await this.getPublicStats(user.username),
    };
  }

  async getPublicStats(userIdOrUsername: string): Promise<any> {
    const user = await this.resolveUser(userIdOrUsername);
    if (!user) throw new NotFoundException('User not found.');
    const stats = await this.getStatsObject(user._id);
    return {
      username: user.username,
      totalMessagesSent: stats.totalMessagesSent || 0,
      roomMessagesSent: stats.roomMessagesSent || 0,
      directMessagesSent: stats.directMessagesSent || 0,
      totalReactionsReceived: stats.totalReactionsReceived || 0,
      totalRoomsCreated: stats.totalRoomsCreated || 0,
      currentStreak: this.longestStreak(stats.activeDates),
      longNightDays: (stats.lateNightDates || []).length,
    };
  }

  async updateFeaturedBadges(username: string, badgeCodes: string[]): Promise<any> {
    const user = await this.resolveUser(username);
    if (!user) throw new NotFoundException('User not found.');
    const requested = Array.from(new Set(badgeCodes || []));
    if (requested.length > 4) throw new BadRequestException('You can feature at most four badges.');
    const defs = await this.badgeModel.find({ code: { $in: requested }, scope: 'global', isActive: true }).lean();
    const validCodes = new Set(defs.map(d => d.code));
    const owned = await this.userBadgeModel
      .find({ userId: user._id, scope: 'global', badgeCode: { $in: requested } })
      .select('badgeCode')
      .lean();
    const ownedCodes = new Set(owned.map(r => r.badgeCode));
    if (requested.some(code => !validCodes.has(code) || !ownedCodes.has(code))) {
      throw new BadRequestException('You can only feature global badges that you have earned.');
    }
    await this.userModel.updateOne({ _id: user._id }, { $set: { featuredBadges: requested } }).exec();
    await this.userBadgeModel.updateMany({ userId: user._id, scope: 'global' }, { $set: { isDisplayed: false } }).exec();
    if (requested.length) {
      await this.userBadgeModel.updateMany(
        { userId: user._id, scope: 'global', badgeCode: { $in: requested } },
        { $set: { isDisplayed: true } },
      ).exec();
    }
    const defMap = new Map(defs.map(d => [d.code, d as Lean<BadgeDocument>]));
    return {
      success: true,
      featuredBadgeCodes: requested,
      featuredBadges: requested.map(code => this.compactBadge(defMap.get(code)!)),
    };
  }

  private requirePlatformAdmin(actor: Lean<UserDocument>, action: string): void {
    const isOwner = !!process.env.OWNER_ID && actor.username === process.env.OWNER_ID;
    if (!isOwner && actor.globalRole !== 'admin') {
      throw new ForbiddenException(`Only the platform owner or a global admin can ${action}.`);
    }
  }

  private async roomAuthority(actor: Lean<UserDocument>, room: Lean<RoomDocument>): Promise<void> {
    const isOwner = !!process.env.OWNER_ID && actor.username === process.env.OWNER_ID;
    if (isOwner || actor.globalRole === 'admin' || actor.globalRole === 'global_mod') return;
    if (room.createdBy === actor.username || (room.moderators || []).includes(actor.username)) return;
    throw new ForbiddenException('You do not have permission to award badges in this room.');
  }

  async awardManual(input: {
    actorUsername: string;
    targetIdOrUsername: string;
    badgeCode: string;
    scope: 'global' | 'room';
    roomIdOrName?: string;
    reason?: string;
  }): Promise<PublicBadge> {
    const actor = await this.resolveUser(input.actorUsername);
    if (!actor) throw new ForbiddenException('Actor account not found.');
    const target = await this.resolveUser(input.targetIdOrUsername);
    if (!target) throw new NotFoundException('Target user not found.');
    if (actor._id.toString() === target._id.toString() || actor.username === target.username) {
      throw new ForbiddenException('You cannot award a badge to yourself.');
    }
    const def = await this.badgeModel.findOne({ code: input.badgeCode, scope: input.scope, isActive: true }).lean();
    if (!def) throw new NotFoundException('Badge not found.');

    let room: Lean<RoomDocument> | null = null;
    if (input.scope === 'global') {
      this.requirePlatformAdmin(actor, 'award global badges');
    } else {
      if (!input.roomIdOrName) throw new BadRequestException('A room is required for a room badge.');
      room = await this.findRoom(input.roomIdOrName);
      if (!room || (room as any).isActive === false) throw new NotFoundException('Room not found.');
      await this.roomAuthority(actor, room);
      if (!(room.members || []).includes(target.username)) {
        throw new BadRequestException('The target user must be a member of the room.');
      }
    }

    const badge = await this.awardInternal(
      target,
      def as Lean<BadgeDocument>,
      room,
      String(actor._id),
      actor.username,
      input.reason?.trim() || undefined,
    );
    if (!badge) throw new BadRequestException('This badge has already been awarded.');
    await this.auditModel.create({
      action: 'award',
      userId: target._id,
      username: target.username,
      badgeCode: def.code,
      scope: input.scope,
      roomId: room ? room._id : null,
      roomName: room ? room.name : undefined,
      awardedBy: String(actor._id),
      actorUsername: actor.username,
      reason: input.reason?.trim() || undefined,
    });
    return badge;
  }

  async revokeManual(input: {
    actorUsername: string;
    targetIdOrUsername: string;
    userBadgeId: string;
    reason?: string;
  }): Promise<PublicBadge> {
    const actor = await this.resolveUser(input.actorUsername);
    if (!actor) throw new ForbiddenException('Actor account not found.');
    const target = await this.resolveUser(input.targetIdOrUsername);
    if (!target) throw new NotFoundException('Target user not found.');
    if (actor._id.toString() === target._id.toString() || actor.username === target.username) {
      throw new ForbiddenException('You cannot revoke your own badge through the admin route.');
    }
    if (!Types.ObjectId.isValid(input.userBadgeId)) throw new NotFoundException('Badge award not found.');
    const record = await this.userBadgeModel.findOne({ _id: input.userBadgeId, userId: target._id }).exec();
    if (!record) throw new NotFoundException('Badge award not found.');
    if (record.scope === 'global') {
      this.requirePlatformAdmin(actor, 'revoke global badges');
    } else {
      const room = record.roomId ? await this.roomModel.findById(record.roomId).lean() : null;
      if (!room) throw new NotFoundException('Room not found.');
      await this.roomAuthority(actor, room as Lean<RoomDocument>);
    }
    const def = await this.badgeModel.findOne({ code: record.badgeCode }).lean();
    const publicBadge = this.publicEarned(record as Lean<UserBadgeDocument>, def as Lean<BadgeDocument>);
    await record.deleteOne();
    if (record.scope === 'global') {
      await this.userModel.updateOne({ _id: target._id }, { $pull: { featuredBadges: record.badgeCode } }).exec();
    }
    await this.auditModel.create({
      action: 'revoke',
      userId: target._id,
      username: target.username,
      badgeCode: record.badgeCode,
      scope: record.scope,
      roomId: record.roomId || null,
      roomName: record.roomName,
      awardedBy: String(actor._id),
      actorUsername: actor.username,
      reason: input.reason?.trim() || undefined,
    });
    await this.notificationService.createNotification({
      recipientUsername: target.username,
      type: 'achievement_revoked',
      title: 'Badge revoked',
      message: `${def?.icon || '🏅'} ${def?.name || record.badgeCode} was removed from your profile.`,
      data: { badgeCode: record.badgeCode, scope: record.scope },
      actionUrl: `/profile/${encodeURIComponent(target.username)}`,
      expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    }).catch(() => undefined);
    return { ...(publicBadge || { code: record.badgeCode, name: record.badgeCode, description: '', icon: '🏅', category: 'special', rarity: 'common', scope: record.scope }), recipientUsername: target.username };
  }

  async completeChallenge(username: string, code: string, answers: number[]): Promise<any> {
    const user = await this.resolveUser(username);
    if (!user) throw new NotFoundException('User not found.');
    const def = await this.badgeModel.findOne({ code, scope: 'global', isActive: true, 'criteria.type': 'challenge' }).lean();
    if (!def) throw new NotFoundException('Challenge not found.');
    const expected: number[] = def.criteria?.correctAnswers || [];
    if (!expected.length || answers.length !== expected.length || answers.some((value, index) => value !== expected[index])) {
      throw new BadRequestException('Challenge answers are not correct. Try again.');
    }
    const existing = await this.userBadgeModel.findOne({ userId: user._id, badgeCode: code, scope: 'global' }).lean();
    if (existing) return { success: true, awarded: false, badge: this.publicEarned(existing as Lean<UserBadgeDocument>, def as Lean<BadgeDocument>) };
    const badge = await this.awardInternal(user, def as Lean<BadgeDocument>, null, 'system');
    return { success: true, awarded: !!badge, badge };
  }

  async getChallenge(code: string): Promise<any> {
    const def = await this.badgeModel.findOne({ code, scope: 'global', isActive: true, 'criteria.type': 'challenge' }).lean();
    if (!def) throw new NotFoundException('Challenge not found.');
    return {
      code: def.code,
      name: def.name,
      icon: def.icon,
      description: def.description,
      questions: (def.criteria?.questions || []).map(q => ({ id: q.id, prompt: q.prompt, options: q.options })),
    };
  }

  async getRoomBadges(roomIdOrName: string, viewerUsername?: string): Promise<any> {
    const room = await this.findRoom(roomIdOrName);
    if (!room || (room as any).isActive === false) throw new NotFoundException('Room not found.');
    if (room.type === 'private' && viewerUsername) {
      const viewer = await this.resolveUser(viewerUsername);
      const privileged = !!viewer && (
        (!!process.env.OWNER_ID && viewer.username === process.env.OWNER_ID) ||
        viewer.globalRole === 'admin' || viewer.globalRole === 'global_mod'
      );
      if (!privileged && !(room.members || []).includes(viewerUsername)) {
        throw new ForbiddenException('You are not a member of this private room.');
      }
    }
    const [defs, records] = await Promise.all([
      this.badgeModel.find({ scope: 'room', isActive: true }).sort({ sortOrder: 1 }).lean(),
      this.userBadgeModel.find({ scope: 'room', roomId: room._id }).lean(),
    ]);
    const userIds = records.map(r => r.userId);
    const users = userIds.length
      ? await this.userModel.find({ _id: { $in: userIds } }).select('username displayName avatar').lean()
      : [];
    const userMap = new Map(users.map(u => [String(u._id), u]));
    const defMap = new Map(defs.map(d => [d.code, d as Lean<BadgeDocument>]));
    const awards = records.map(record => {
      const badge = this.publicEarned(record as Lean<UserBadgeDocument>, defMap.get(record.badgeCode));
      const target = userMap.get(String(record.userId));
      if (!badge || !target) return null;
      return { ...badge, userId: String(record.userId), username: target.username, displayName: target.displayName || target.username, avatar: target.avatar };
    }).filter(Boolean);
    return {
      room: { id: String(room._id), name: room.name, displayName: room.displayName || room.name },
      definitions: defs.map(def => this.stripDefinition(def)),
      awards,
    };
  }
}
