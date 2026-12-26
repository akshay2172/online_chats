// backend/chat/chat.service.ts - ENHANCED WITH MODERATION, ROOM BANS & DM
import { ForbiddenException, Injectable, OnModuleInit, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Message, MessageDocument } from '../schemas/message.schema';
import { User, UserDocument } from '../schemas/user.schema';
import { Room, RoomDocument, RoomMuteRecord } from '../schemas/room.schema';
import { RoomBan, RoomBanDocument } from '../schemas/room-ban.schema';
import { ModerationLog, ModerationLogDocument } from '../schemas/moderation-log.schema';
import { DMConversation, DMConversationDocument } from '../schemas/dm-conversation.schema';
import { DMMessage, DMMessageDocument } from '../schemas/dm-message.schema';
import { FriendRequest, FriendRequestDocument } from '../schemas/friend-request.schema';
import { RedisService } from '../redis/redis.service';
import { UserStatsService } from '../user-stats/user-stats.service';
import { BadgesService } from '../badges/badges.service';
import { isOwnerUsername } from '../utils/platform-owner';
import { DeletedMessageLogsService } from '../deleted-message-logs/deleted-message-logs.service';
import { SecurityLogger } from '../utils/security-logger';
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'crypto';
import { InputSanitizer } from '../utils/input-sanitizer';

export interface RoomUser {
  name: string;
  displayName?: string;
  gender: 'male' | 'female' | 'other';
  country: string;
  socketId: string;
  isActive: boolean;
  avatar?: string;
  status?: string;
  role?: 'owner' | 'moderator' | 'member';
  identityType?: 'registered' | 'guest';
  guestId?: string;
}

export interface GuestSession {
  guestId: string;
  tokenHash: string;
  username: string;
  displayName: string;
  createdAt: string;
  lastSeenAt: string;
  ipHash: string;
  fingerprint: string;
}

export interface GuestProfileRecord {
  guestId: string;
  username: string;
  displayName: string;
  avatar?: string;
  gender?: 'male' | 'female' | 'other';
  country?: string;
  currentRoom?: string;
  online: boolean;
  createdAt: string;
  lastSeenAt: string;
  ipHash: string;
  fingerprint: string;
}

export interface GuestIdentityInput {
  requestedUsername?: string;
  guestId?: string;
  guestToken?: string;
  ip?: string;
  userAgent?: string;
  room?: string;
}

export interface GuestIdentityResult {
  ok: boolean;
  error?: string;
  guestId?: string;
  username?: string;
  guestToken?: string;
  isNew?: boolean;
}

export type EffectiveGlobalRole = 'owner' | 'admin' | 'global_mod' | 'user';

export class RoomCreationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RoomCreationError';
  }
}

@Injectable()
export class ChatService implements OnModuleInit {

  async onModuleInit() {
    if (!this.redisService) return;
    try {
      const keys = await this.redis.keys('user:sockets:*');
      if (keys && keys.length > 0) {
        await this.redis.del(keys);
      }
      await this.userModel.updateMany(
        { status: { $in: ['online', 'away', 'busy', 'dnd'] } },
        { $set: { status: 'offline' } },
      );
    } catch (error) {
      console.error('Failed to reset stale presence on startup:', error);
    }
  }


  constructor(
    @InjectModel(Message.name) private messageModel: Model<MessageDocument>,
    @InjectModel(User.name) private userModel: Model<UserDocument>,
    @InjectModel(Room.name) private roomModel: Model<RoomDocument>,
    @InjectModel(RoomBan.name) private roomBanModel: Model<RoomBanDocument>,
    @InjectModel(ModerationLog.name) private moderationLogModel: Model<ModerationLogDocument>,
    @InjectModel(DMConversation.name) private dmConversationModel: Model<DMConversationDocument>,
    @InjectModel(DMMessage.name) private dmMessageModel: Model<DMMessageDocument>,
    @InjectModel(FriendRequest.name) private friendRequestModel: Model<FriendRequestDocument>,
    private redisService: RedisService,
    private readonly userStatsService: UserStatsService,
    private readonly badgesService: BadgesService,
    @Optional() private readonly deletedMessageLogsService?: DeletedMessageLogsService,
  ) {
    // Auto-delete inactive rooms every 24 hours on startup
    setInterval(() => {
      this.cleanupClearedHistory().catch(error => SecurityLogger.logError(error, { event: 'cleanupClearedHistory' }));
    }, 24 * 60 * 60 * 1000).unref();
    setInterval(() => this.autoDeleteInactiveRooms(), 24 * 60 * 60 * 1000);
  }

  private get redis() {
    return this.redisService.getClient();
  }

  // ==================== GUEST IDENTITY & SESSION REGISTRY ====================
  // The guest ID is issued by the server and bound to a secret session token.
  // Only the hash of the token is stored. Presence and profile records never
  // expose the token hash, IP hash or fingerprint to clients.

  private static readonly GUEST_SESSION_TTL_SECONDS = 24 * 60 * 60;
  private static readonly GUEST_SESSION_PREFIX = 'guest:session:';
  private static readonly GUEST_PROFILES_KEY = 'guest:profiles';
  private static readonly GUEST_NEW_SESSION_LIMIT_PER_HOUR = 30;

  private guestIdentitySecret(): string {
    return process.env.GUEST_IDENTITY_SECRET || process.env.JWT_SECRET || 'guest-dev-secret';
  }

  private guestIpHash(ip?: string): string {
    return createHmac('sha256', this.guestIdentitySecret())
      .update(`ip:${ip || 'unknown'}`)
      .digest('hex');
  }

  private guestFingerprint(ip?: string, userAgent?: string): string {
    return createHmac('sha256', this.guestIdentitySecret())
      .update(`fp:${ip || 'unknown'}|${userAgent || ''}`)
      .digest('hex');
  }

  private hashGuestToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  async getGuestSession(guestId?: string): Promise<GuestSession | null> {
    if (!guestId) return null;
    try {
      const raw = await this.redis.get(`${ChatService.GUEST_SESSION_PREFIX}${guestId}`);
      if (!raw) return null;
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      return parsed?.guestId ? parsed as GuestSession : null;
    } catch {
      return null;
    }
  }

  private async saveGuestSession(session: GuestSession): Promise<void> {
    await this.redis.set(
      `${ChatService.GUEST_SESSION_PREFIX}${session.guestId}`,
      JSON.stringify(session),
      { EX: ChatService.GUEST_SESSION_TTL_SECONDS },
    );
  }

  async getGuestProfileRecord(guestId?: string): Promise<GuestProfileRecord | null> {
    if (!guestId) return null;
    try {
      const raw = await this.redis.hGet(ChatService.GUEST_PROFILES_KEY, guestId);
      if (!raw || typeof raw !== 'string') return null;
      return JSON.parse(raw) as GuestProfileRecord;
    } catch {
      return null;
    }
  }

  private async saveGuestProfileRecord(profile: GuestProfileRecord): Promise<void> {
    await this.redis.hSet(
      ChatService.GUEST_PROFILES_KEY,
      profile.guestId,
      JSON.stringify(profile),
    );
    await this.redis.expire(ChatService.GUEST_PROFILES_KEY, ChatService.GUEST_SESSION_TTL_SECONDS);
  }

  async getGuestProfileByUsername(username?: string): Promise<GuestProfileRecord | null> {
    if (!username) return null;
    try {
      const all = await this.redis.hGetAll(ChatService.GUEST_PROFILES_KEY);
      const matches = Object.values(all || {})
        .map(value => {
          try { return JSON.parse(value as string) as GuestProfileRecord; } catch { return null; }
        })
        .filter((profile): profile is GuestProfileRecord => !!profile && profile.username === username)
        .sort((a, b) => {
          if (a.online !== b.online) return a.online ? -1 : 1;
          return new Date(b.lastSeenAt).getTime() - new Date(a.lastSeenAt).getTime();
        });
      return matches[0] || null;
    } catch {
      return null;
    }
  }

  async updateGuestProfile(guestId: string | undefined, patch: Partial<GuestProfileRecord>): Promise<void> {
    if (!guestId) return;
    const existing = await this.getGuestProfileRecord(guestId);
    if (!existing) return;
    await this.saveGuestProfileRecord({
      ...existing,
      ...patch,
      guestId,
      lastSeenAt: new Date().toISOString(),
    });
  }

  async registerGuestSocket(guestId: string | undefined, socketId: string): Promise<void> {
    if (!guestId) return;
    const key = `guest:sockets:${guestId}`;
    await this.redis.sAdd(key, socketId);
    await this.redis.expire(key, ChatService.GUEST_SESSION_TTL_SECONDS);
  }

  async unregisterGuestSocket(guestId: string | undefined, socketId: string): Promise<number> {
    if (!guestId) return 0;
    const key = `guest:sockets:${guestId}`;
    await this.redis.sRem(key, socketId);
    const remaining = await this.redis.sCard(key);
    if (remaining <= 0) {
      await this.updateGuestProfile(guestId, { online: false });
    }
    return remaining;
  }

  async markGuestOffline(guestId: string | undefined): Promise<void> {
    if (!guestId) return;
    await this.updateGuestProfile(guestId, { online: false });
  }

  /** Validate a guest session token, reuse the stable guest ID, or create a new one. */
  async resolveGuestSession(input: GuestIdentityInput): Promise<GuestIdentityResult> {
    const ipHash = this.guestIpHash(input.ip);
    const fingerprint = this.guestFingerprint(input.ip, input.userAgent);
    const now = new Date().toISOString();

    // A supplied guest ID must be proven with its secret token. A wrong token
    // is refused and never silently replaced with the victim's identity.
    if (input.guestId) {
      const existing = await this.getGuestSession(input.guestId);
      const suppliedToken = typeof input.guestToken === 'string' ? input.guestToken : '';
      if (!existing || !suppliedToken) {
        return { ok: false, error: 'Invalid guest session.' };
      }
      const expected = Buffer.from(existing.tokenHash, 'hex');
      const supplied = Buffer.from(this.hashGuestToken(suppliedToken), 'hex');
      if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) {
        return { ok: false, error: 'Invalid guest session.' };
      }
      if (await this.isGuestPlatformBanned(existing.guestId, fingerprint)) {
        return { ok: false, error: 'You are banned from the platform.' };
      }
      // The canonical guest username stays bound to this session. Changing the
      // requested username does not create a new moderation identity.
      existing.lastSeenAt = now;
      await this.saveGuestSession(existing);
      await this.updateGuestProfile(existing.guestId, {
        username: existing.username,
        displayName: existing.displayName,
        online: true,
        ...(input.room ? { currentRoom: input.room } : {}),
      });
      return {
        ok: true,
        guestId: existing.guestId,
        username: existing.username,
        isNew: false,
      };
    }

    // Abuse prevention for fresh guest sessions: a banned fingerprint and a
    // per-IP creation limit slow down recreation. The limit is not the only
    // control; guest IDs and fingerprints are also stored on bans.
    if (await this.isGuestPlatformBanned(undefined, fingerprint)) {
      return { ok: false, error: 'You are banned from the platform.' };
    }
    try {
      const hourBucket = Math.floor(Date.now() / (60 * 60 * 1000));
      const limitKey = `guest:new-sessions:${ipHash}:${hourBucket}`;
      const count = await this.redis.incr(limitKey);
      if (Number(count) === 1) await this.redis.expire(limitKey, 3700);
      if (Number(count) > ChatService.GUEST_NEW_SESSION_LIMIT_PER_HOUR) {
        return { ok: false, error: 'Too many new guest sessions. Please try again later.' };
      }
    } catch {
      // Redis unavailability must not block guest entry; other controls still apply.
    }

    const rawName = (input.requestedUsername || '').trim().replace(/^Guest_/i, '');
    let safeName: string;
    try {
      safeName = InputSanitizer.sanitizeUsername(rawName);
    } catch {
      return { ok: false, error: 'Invalid guest username.' };
    }
    const guestId = randomUUID();
    const guestToken = randomBytes(32).toString('hex');
    const username = `Guest_${safeName}`;
    const session: GuestSession = {
      guestId,
      tokenHash: this.hashGuestToken(guestToken),
      username,
      displayName: username,
      createdAt: now,
      lastSeenAt: now,
      ipHash,
      fingerprint,
    };
    await this.saveGuestSession(session);
    await this.saveGuestProfileRecord({
      guestId,
      username,
      displayName: username,
      currentRoom: input.room,
      online: true,
      createdAt: now,
      lastSeenAt: now,
      ipHash,
      fingerprint,
    });
    return { ok: true, guestId, username, guestToken, isNew: true };
  }

  /** Server-side lookup of an active guest target for moderation. */
  async resolveGuestTarget(input: { guestId?: string; username?: string; roomName?: string }): Promise<GuestProfileRecord | null> {
    if (input.guestId) {
      const profile = await this.getGuestProfileRecord(input.guestId);
      if (profile) return profile;
      const session = await this.getGuestSession(input.guestId);
      if (session) {
        return {
          guestId: session.guestId,
          username: session.username,
          displayName: session.displayName,
          online: true,
          createdAt: session.createdAt,
          lastSeenAt: session.lastSeenAt,
          ipHash: session.ipHash,
          fingerprint: session.fingerprint,
        };
      }
      return null;
    }
    if (!input.username) return null;
    if (input.roomName) {
      const presence = await this.getUsersInRoom(input.roomName);
      const active = presence.find(user => user.name === input.username &&
        (user.identityType === 'guest' || user.name.startsWith('Guest_')));
      if (active?.guestId) {
        const profile = await this.getGuestProfileRecord(active.guestId);
        if (profile) return profile;
      }
    }
    return await this.getGuestProfileByUsername(input.username);
  }

  /** Rooms where a guest identity is currently present. */
  async getRoomsByGuest(guestId: string, username?: string): Promise<string[]> {
    const keys = await this.redis.keys('room:users:*');
    const rooms: string[] = [];
    for (const key of keys) {
      const data = await this.redis.hGetAll(key);
      const found = Object.values(data || {}).some(raw => {
        try {
          const user = JSON.parse(raw as string) as RoomUser;
          return (!!guestId && user.guestId === guestId) ||
            (!guestId && !!username && user.name === username && user.name.startsWith('Guest_'));
        } catch {
          return false;
        }
      });
      if (found) {
        const roomName = key.replace('room:users:', '');
        if (!username) {
          rooms.push(roomName);
        } else {
          const dataMatch = Object.values(data || {}).some(raw => {
            try {
              const user = JSON.parse(raw as string) as RoomUser;
              return user.name === username || user.guestId === guestId;
            } catch { return false; }
          });
          if (dataMatch) rooms.push(roomName);
        }
      }
    }
    return rooms;
  }

  /** Unified guest profile used by the profile modal. Never exposes secrets. */
  async getGuestFullProfile(input: {
    guestId?: string;
    username?: string;
    viewerUsername?: string;
  }): Promise<any | null> {
    let profile = input.guestId
      ? await this.getGuestProfileRecord(input.guestId)
      : null;
    if (!profile && input.username) {
      profile = await this.getGuestProfileByUsername(input.username);
    }
    if (!profile) return null;
    if (input.username && profile.username !== input.username) return null;

    const session = await this.getGuestSession(profile.guestId);
    const presence = profile.currentRoom ? await this.getUsersInRoom(profile.currentRoom) : [];
    const inRoom = presence.find(user => user.guestId === profile!.guestId || user.name === profile!.username);
    const availableModerationActions = await this.getGuestModerationActions(
      input.viewerUsername,
      profile.currentRoom,
    );
    return {
      identityType: 'guest',
      isGuest: true,
      guestId: profile.guestId,
      username: profile.username,
      displayName: profile.displayName || profile.username,
      avatar: inRoom?.avatar || profile.avatar || null,
      coverPhoto: undefined,
      bio: '',
      age: undefined,
      country: inRoom?.country || profile.country || 'Unknown',
      gender: inRoom?.gender || profile.gender || 'other',
      status: inRoom ? 'online' : (profile.online ? 'online' : 'offline'),
      lastSeen: session?.lastSeenAt || profile.lastSeenAt,
      canViewLastSeen: false,
      globalRole: 'user',
      role: 'member',
      currentRoom: profile.currentRoom || null,
      guestLabel: 'Guest',
      createdAt: session?.createdAt || profile.createdAt,
      isFollowing: false,
      followersCount: 0,
      followingCount: 0,
      friendsCount: 0,
      availableModerationActions,
    };
  }

  async getGuestModerationActions(viewerUsername: string | undefined, roomName?: string): Promise<string[]> {
    if (!viewerUsername || viewerUsername.startsWith('Guest_')) return [];
    const actions: string[] = [];
    if (roomName) {
      const weight = await this.getUserHierarchyWeight(viewerUsername, roomName);
      if (weight > 0) actions.push('kick', 'mute', 'ban');
    }
    if (this.isOwner(viewerUsername) || await this.isGlobalModOrAdmin(viewerUsername)) {
      actions.push('platform_ban');
    }
    return actions;
  }

  async consumeProfileReportSubmission(reporterUsername: string, limit = 5): Promise<boolean> {
    return this.consumeReportSubmission('profile-report', reporterUsername, limit);
  }

  async consumeMessageReportSubmission(reporterUsername: string, limit = 10): Promise<boolean> {
    return this.consumeReportSubmission('message-report', reporterUsername, limit);
  }

  private async consumeReportSubmission(bucket: string, reporterUsername: string, limit: number): Promise<boolean> {
    const hourBucket = Math.floor(Date.now() / (60 * 60 * 1000));
    const key = `${bucket}:limit:${reporterUsername}:${hourBucket}`;
    const count = await this.redis.eval(
      'local count = redis.call("INCR", KEYS[1]); if count == 1 then redis.call("EXPIRE", KEYS[1], ARGV[1]); end; return count',
      { keys: [key], arguments: ['3601'] },
    );
    return Number(count) <= limit;
  }

  // User Management
  async addUserToRoom(room: string, user: RoomUser) {
    // Store user data as JSON in a Redis hash, keyed by socketId
    await this.redis.hSet(
      `room:users:${room}`,
      user.socketId,
      JSON.stringify(user),
    );
    console.log(`✅ User ${user.name} (${user.socketId}) added to ${room}`);
  }

  async removeStaleSocketEntry(room: string, socketId: string) {  
    await this.redis.hDel(`room:users:${room}`, socketId);  
    console.log(`Pruned stale socket entry: ${socketId} from ${room}`);  
  }

  async getUsersInRoom(room: string): Promise<RoomUser[]> {
    const data = await this.redis.hGetAll(`room:users:${room}`);
    return Object.values(data).map((json) => JSON.parse(json));
  }

  // ✅ FIX: Returns a deduplicated list of users by username
  async getUniqueUsersInRoom(room: string): Promise<RoomUser[]> {
    const allUsers = await this.getUsersInRoom(room);
    const uniqueMap = new Map<string, RoomUser>();
    for (const user of allUsers) {
      if (!uniqueMap.has(user.name)) {
        uniqueMap.set(user.name, user);
      }
    }
    return Array.from(uniqueMap.values());
  }


  // --- 🛡️ GLOBAL MODERATION & USER CHECKS ---

  /** Synchronous env-var check — no DB call. The Owner can never be impersonated
   *  because this resolves purely from the server-side environment. */
  isOwner(username: string): boolean {
    return isOwnerUsername(username);
  }

  getEffectiveGlobalRole(username: string, storedRole?: string): EffectiveGlobalRole {
    if (this.isOwner(username)) return 'owner';
    if (storedRole === 'admin' || storedRole === 'global_mod') return storedRole;
    return 'user';
  }

  async getUserWithRole(username: string): Promise<UserDocument | null> {
    return await this.userModel.findOne({ username }).exec();
  }

  async getUserById(userId: string): Promise<UserDocument | null> {
    return await this.userModel.findById(userId).exec();
  }

  async isGlobalModOrAdmin(username: string): Promise<boolean> {
    const user = await this.userModel.findOne({ username });
    return user?.globalRole === 'admin' || user?.globalRole === 'global_mod';
  }

  async isPlatformBanned(username: string): Promise<boolean> {
    // Owner is NEVER banned — env var overrides any DB flag
    if (this.isOwner(username)) return false;
    const user = await this.userModel.findOne({ username }).select('isPlatformBanned platformSuspendedUntil');
    return !!user && (
      user.isPlatformBanned ||
      (!!user.platformSuspendedUntil && user.platformSuspendedUntil.getTime() > Date.now())
    );
  }

  async banUserPlatform(username: string, isBanned: boolean): Promise<UserDocument | null> {
    return await this.userModel.findOneAndUpdate(
      { username },
      isBanned ? { $set: { isPlatformBanned: true, platformBanRef: randomUUID() } }
        : { $set: { isPlatformBanned: false }, $unset: { platformBanRef: 1 } },
      { new: true }
    );
  }

  // --- 🏠 ROOM CREATION LIMITS & ELIGIBILITY ---

  /** Returns whether the user has an active warning logged in the last 30 days. */
  async hasActiveWarnings(username: string): Promise<boolean> {
    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const count = await this.moderationLogModel.countDocuments({
      targetUser: username,
      // Include legacy logs while new report resolutions use "platform_warning".
      action: { $in: ['platform_warning', 'warn'] },
      createdAt: { $gte: since },
    });
    return count > 0;
  }

  /** Returns the room creation limit for the given user based on their current role. */
  private getRoleLimit(user: UserDocument): number {
    if (user.globalRole === 'admin') return 10;
    if (user.globalRole === 'global_mod') return 10;
    return user.roomCreationLimit ?? 3;
  }

  async canUserCreateRoomWithReason(
    username: string
  ): Promise<{ allowed: boolean; reason?: string }> {
    // Owner — no restrictions at all
    if (this.isOwner(username)) return { allowed: true };

    const user = await this.userModel.findOne({ username });
    if (!user) return { allowed: false, reason: 'User not found.' };

    const roomsCreated = await this.roomModel.countDocuments({
      createdBy: username,
      isActive: true,
      name: { $not: /^general$/i },
    });
    const roleLimit = this.getRoleLimit(user);

    // --- Quota check (applies to all non-owner roles) ---
    // If the user has MORE rooms than their current role allows (demotion scenario),
    // block creation but keep existing rooms intact.
    if (roomsCreated >= roleLimit) {
      return {
        allowed: false,
        reason: `You've exceeded your current plan limit (${roomsCreated}/${roleLimit} rooms). Existing rooms are kept, but you cannot create new ones until you're within the limit.`,
      };
    }

    // Admins & Global Mods — quota only, no eligibility checks below
    if (user.globalRole === 'admin' || user.globalRole === 'global_mod') {
      return { allowed: true };
    }

    // --- Eligibility checks for regular registered users ---

    // 1. Email must be verified
    if (!user.isVerified) {
      return { allowed: false, reason: 'Your email must be verified before you can create rooms. Please check your inbox.' };
    }

    // 2. Account must be at least 3 days old
    const createdAt = (user as any).createdAt as Date;
    const accountAgeDays = (Date.now() - new Date(createdAt).getTime()) / (1000 * 60 * 60 * 24);
    if (accountAgeDays < 3) {
      const daysLeft = Math.ceil(3 - accountAgeDays);
      return { allowed: false, reason: `Your account must be at least 3 days old to create rooms. ${daysLeft} day(s) remaining.` };
    }

    // 3. Must have sent at least 10 messages in public rooms
    const MIN_MESSAGES = 10;
    const publicRooms = await this.roomModel.find({ type: 'public', isActive: true }).select('name');
    const publicRoomNames = publicRooms.map(r => r.name);
    const publicMessageCount = await this.messageModel.countDocuments({
      sender: username,
      room: { $in: publicRoomNames },
      isDeleted: false,
    });
    if (publicMessageCount < MIN_MESSAGES) {
      return { allowed: false, reason: `You need to send at least ${MIN_MESSAGES} messages in public rooms before creating your own. (${publicMessageCount}/${MIN_MESSAGES} sent)` };
    }

    // 4. No active platform ban or recent warning
    if (user.isPlatformBanned) {
      return { allowed: false, reason: 'Your account is currently banned and cannot create rooms.' };
    }
    const hasWarning = await this.hasActiveWarnings(username);
    if (hasWarning) {
      return { allowed: false, reason: 'You have an active warning on your account. Room creation is temporarily restricted.' };
    }

    return { allowed: true };
  }

  /** Legacy boolean wrapper — kept so existing callers don't break. */
  async canUserCreateRoom(username: string): Promise<boolean> {
    const { allowed } = await this.canUserCreateRoomWithReason(username);
    return allowed;
  }

  // Only return public rooms in the main feed (private rooms are invite-link only)
  async getAllPublicRooms(): Promise<RoomDocument[]> {
    return await this.roomModel.find({ isActive: true, type: 'public' }).exec();
  }

  async getRoomsVisibleToUser(username?: string): Promise<RoomDocument[]> {
    const filter: any = { isActive: true };
    if (username && !username.startsWith('Guest_')) {
      filter.$or = [{ type: 'public' }, { members: username }];
    } else {
      filter.type = 'public';
    }
    return await this.roomModel.find(filter).sort({ createdAt: 1 }).exec();
  }


  async removeUserFromRoom(room: string, usernameOrSocketId: string): Promise<RoomUser[]> {
    const users = await this.getUsersInRoom(room);
    const removedUsers: RoomUser[] = [];
    for (const user of users) {
      if (user.socketId === usernameOrSocketId || user.name === usernameOrSocketId) {
        const removed = await this.redis.hDel(`room:users:${room}`, user.socketId);
        if (removed > 0) removedUsers.push(user);
      }
    }
    return removedUsers;
  }

  async getRoomsBySocket(socketId: string): Promise<{ room: string; user: RoomUser }[]> {
    const results: { room: string; user: RoomUser }[] = [];
    // Scan for all room:users:* keys
    const keys = await this.redis.keys('room:users:*');
    for (const key of keys) {
      const json: string | null = await this.redis.hGet(key, socketId) as string | null;
      if (json) {
        const room = key.replace('room:users:', '');
        results.push({ room, user: JSON.parse(json as string) });
      }
    }
    return results;
  }

  async getUserSocketId(room: string, username: string): Promise<string | undefined> {
    const users = await this.getUsersInRoom(room);
    return users.find((u) => u.name === username)?.socketId;
  }

  // Returns active users with roles read dynamically from the DB
  async getUsersInRoomWithRoles(roomName: string): Promise<any[]> {
    const room = await this.roomModel.findOne({ name: roomName });
    const active = await this.getUniqueUsersInRoom(roomName);

    const usersWithRoles: any[] = await Promise.all(
      active.map(async u => {
        let role = 'member';
        if (room) {
          if (room.createdBy === u.name) role = 'owner';
          else if (room.moderators?.includes(u.name)) role = 'moderator';
        }

        // Check if this user is the platform owner (OWNER_ID env var)
        const dbUser = await this.userModel.findOne({ username: u.name }).select('globalRole displayName avatar preferences').lean();
        const globalRole = this.getEffectiveGlobalRole(u.name, dbUser?.globalRole);
        const displayName = dbUser?.displayName || u.displayName || u.name;
        const avatar = dbUser?.avatar || null;
        const isGuest = (u.name || '').startsWith('Guest_') || u.identityType === 'guest';
        const socketIds = isGuest ? ['guest'] : await this.getUserSocketIds(u.name);
        const connected = isGuest || socketIds.length > 0;
        const baseStatus = connected ? (dbUser?.status || u.status || 'online') : 'offline';
        const status = dbUser?.preferences?.showOnlineStatus === false ? 'offline' : baseStatus;

        return {
          ...u,
          role,
          globalRole,
          displayName,
          avatar,
          status,
          identityType: isGuest ? 'guest' : 'registered',
          guestId: isGuest ? u.guestId : undefined,
        };
      })
    );

    const badgeProfiles = await (this.badgesService?.getBadgeProfiles(usersWithRoles.map(user => user.name), roomName) ?? Promise.resolve({} as Record<string, any>))
      .catch(() => ({} as Record<string, any>));
    for (const user of usersWithRoles) {
      user.badgeProfile = badgeProfiles[user.name] || null;
    }

    return usersWithRoles;
  }

    async getVisibleStatus(user: { username?: string; status?: string; preferences?: User['preferences'] }): Promise<string> {
    if (user?.preferences?.showOnlineStatus === false) return 'offline';
    const username = user?.username;
    if (username && !username.startsWith('Guest_')) {
      const socketIds = await this.getUserSocketIds(username);
      if (!socketIds || socketIds.length === 0) return 'offline';
    }
    return user?.status || 'offline';
  }

  // Ban Management (uses RoomBan schema for audit trail & temp bans)
  async banUserFromRoom(
    roomName: string,
    username: string,
    bannedBy: string,
    reason?: string,
    duration?: number, // minutes, 0 or undefined = permanent
    target?: {
      targetType?: 'user' | 'guest';
      targetId?: string;
      targetUsername?: string;
      ipHash?: string;
      fingerprint?: string;
    },
  ): Promise<RoomBanDocument> {
    const targetType = target?.targetType || (username.startsWith('Guest_') ? 'guest' : 'user');
    const targetId = target?.targetId;
    // Deactivate any existing bans for the same target identity first.
    const identityFilter: any[] = [{ username }];
    if (targetId) identityFilter.push({ targetId });
    await this.roomBanModel.updateMany(
      { roomName, isActive: true, $or: identityFilter },
      { isActive: false },
    );

    let ipHash = target?.ipHash;
    let fingerprint = target?.fingerprint;
    if (targetType === 'guest' && targetId && (!ipHash || !fingerprint)) {
      const profile = await this.getGuestProfileRecord(targetId);
      if (profile) {
        ipHash = ipHash || profile.ipHash;
        fingerprint = fingerprint || profile.fingerprint;
      }
    }

    const banData: any = {
      roomName,
      username,
      targetType,
      ...(targetId ? { targetId } : {}),
      targetUsername: target?.targetUsername || username,
      bannedBy,
      bannedByWeight: await this.getUserHierarchyWeight(bannedBy, roomName),
      reason,
      banType: duration && duration > 0 ? 'temporary' : 'permanent',
      isActive: true,
      ...(ipHash ? { ipHash } : {}),
      ...(fingerprint ? { fingerprint } : {}),
    };
    if (duration && duration > 0) {
      banData.expiresAt = new Date(Date.now() + duration * 60 * 1000);
    }
    return this.roomBanModel.create(banData);
  }

  async isGuestPlatformBanned(guestId?: string, fingerprint?: string): Promise<boolean> {
    const identityFilter: any[] = [];
    if (guestId) identityFilter.push({ targetId: guestId });
    if (fingerprint) identityFilter.push({ fingerprint });
    if (identityFilter.length === 0) return false;
    const activeBan = await this.roomBanModel.findOne({
      roomName: 'PLATFORM',
      targetType: 'guest',
      isActive: true,
      $and: [
        { $or: identityFilter },
        {
          $or: [
            { banType: 'permanent' },
            { banType: 'temporary', expiresAt: { $gt: new Date() } },
          ],
        },
      ],
    });
    return !!activeBan;
  }

  async banGuestPlatform(
    guest: { guestId: string; username: string; ipHash?: string; fingerprint?: string },
    bannedBy: string,
    reason?: string,
    duration?: number,
  ): Promise<RoomBanDocument> {
    await this.roomBanModel.updateMany(
      { roomName: 'PLATFORM', targetType: 'guest', targetId: guest.guestId, isActive: true },
      { isActive: false },
    );
    const profile = await this.getGuestProfileRecord(guest.guestId);
    const banData: any = {
      roomName: 'PLATFORM',
      username: guest.username,
      targetType: 'guest',
      targetId: guest.guestId,
      targetUsername: guest.username,
      bannedBy,
      bannedByWeight: await this.getUserHierarchyWeight(bannedBy),
      reason,
      banType: duration && duration > 0 ? 'temporary' : 'permanent',
      isActive: true,
      ipHash: guest.ipHash || profile?.ipHash,
      fingerprint: guest.fingerprint || profile?.fingerprint,
    };
    if (duration && duration > 0) {
      banData.expiresAt = new Date(Date.now() + duration * 60 * 1000);
    }
    return this.roomBanModel.create(banData);
  }

  async unbanGuestPlatform(guestId: string): Promise<{
    found: boolean;
    deactivated: number;
    recordId?: string;
    username?: string;
  }> {
    const identityFilter: any = {
      roomName: 'PLATFORM',
      targetType: 'guest',
      targetId: guestId,
    };
    const activeBan = await this.roomBanModel
      .findOne({ ...identityFilter, isActive: true })
      .sort({ createdAt: -1 })
      .lean();
    if (activeBan) {
      const result: any = await this.roomBanModel.updateMany(
        { ...identityFilter, isActive: true },
        { $set: { isActive: false } },
      );
      return {
        found: true,
        deactivated: result?.modifiedCount ?? result?.nModified ?? 1,
        recordId: (activeBan as any)._id?.toString?.(),
        username: (activeBan as any).targetUsername || (activeBan as any).username,
      };
    }
    const existingBan = await this.roomBanModel
      .findOne(identityFilter)
      .sort({ createdAt: -1 })
      .lean();
    return {
      found: !!existingBan,
      deactivated: 0,
      recordId: (existingBan as any)?._id?.toString?.(),
      username: (existingBan as any)?.targetUsername || (existingBan as any)?.username,
    };
  }

  async isUserBanned(roomName: string, username: string, guestId?: string): Promise<boolean> {
    const identityFilter: any[] = [{ username }];
    if (guestId) identityFilter.push({ targetId: guestId });
    // Check RoomBan collection (supports expiry)
    const activeBan = await this.roomBanModel.findOne({
      roomName,
      isActive: true,
      $and: [
        { $or: identityFilter },
        {
          $or: [
            { banType: 'permanent' },
            { banType: 'temporary', expiresAt: { $gt: new Date() } },
          ],
        },
      ],
    });

    if (activeBan) return true;

    // Auto-expire stale temp bans
    const expiredBans = await this.roomBanModel.updateMany(
      { roomName, banType: 'temporary', expiresAt: { $lte: new Date() }, isActive: true, $or: identityFilter },
      { isActive: false },
    );

    // Fallback: check legacy bannedUsers array
    const room = await this.roomModel.findOne({ name: roomName });
    if (expiredBans.modifiedCount > 0 && room?.bannedUsers?.includes(username)) {
      room.bannedUsers = room.bannedUsers.filter(user => user !== username);
      await room.save();
      return false;
    }
    return room?.bannedUsers?.includes(username) || false;
  }

  async unbanUserFromRoom(roomName: string, username: string, guestId?: string): Promise<void> {
    const identityFilter: any[] = [{ username }];
    if (guestId) identityFilter.push({ targetId: guestId });
    // Deactivate all active bans for this identity
    await this.roomBanModel.updateMany(
      { roomName, isActive: true, $or: identityFilter },
      { isActive: false },
    );

    // Remove from legacy array
    const room = await this.roomModel.findOne({ name: roomName });
    if (room && room.bannedUsers) {
      room.bannedUsers = room.bannedUsers.filter(u => u !== username);
      await room.save();
    }
  }

  async getRoomBans(roomName: string): Promise<RoomBanDocument[]> {
    return await this.roomBanModel.find({
      roomName,
      isActive: true,
      $or: [
        { banType: 'permanent' },
        { banType: 'temporary', expiresAt: { $gt: new Date() } },
      ],
    }).sort({ createdAt: -1 }).exec();
  }

  async getUserRoomCount(username: string): Promise<{ created: number; limit: number }> {
    if (this.isOwner(username)) return { created: 0, limit: 999999 };

    const user = await this.userModel.findOne({ username });
    if (!user) return { created: 0, limit: 3 };

    const created = await this.roomModel.countDocuments({
      createdBy: username,
      isActive: true,
      name: { $not: /^general$/i },
    });
    return { created, limit: this.getRoleLimit(user) };
  }

  private attachMeta(doc: any, meta: Record<string, any>): void {
    if (!doc) return;
    for (const [key, value] of Object.entries(meta)) {
      try {
        Object.defineProperty(doc, key, { value, enumerable: false, configurable: true, writable: true });
      } catch {
        // Ignore non-extensible lean objects.
      }
    }
  }

  // Message CRUD with Database
  async createMessage(messageData: any): Promise<MessageDocument> {
    const suppliedId = typeof messageData.messageId === 'string' && messageData.messageId.trim()
      ? messageData.messageId.trim()
      : null;
    const messageId = suppliedId || randomUUID();
    let message: MessageDocument;
    let duplicate = false;
    try {
      message = await new this.messageModel({ ...messageData, messageId }).save();
    } catch (error: any) {
      if (error?.code === 11000 && suppliedId) {
        const existing = await this.messageModel.findOne({ sender: messageData.sender, messageId }).exec();
        if (!existing) throw error;
        message = existing;
        duplicate = true;
      } else {
        throw error;
      }
    }

    const room = await this.roomModel.findOne({ name: message.room }).select('_id name').lean().catch(() => null);
    const otherUsers = [
      ...((messageData.mentions || []) as string[]),
      messageData.replyToMessage?.sender,
    ].filter((name): name is string => typeof name === 'string' && name.length > 0 && name !== message.sender);
    await this.userStatsService?.recordMessage({
      messageId: String(message._id),
      username: message.sender,
      scope: 'room',
      roomId: room?._id ? String(room._id) : null,
      roomName: message.room,
      occurredAt: message.createdAt || new Date(),
      otherUsers,
    });
    const awards = duplicate ? [] : (await this.badgesService?.evaluateBadges(message.sender)) || [];
    this.attachMeta(message, { __duplicate: duplicate, __awards: awards });
    return message;
  }

  // Store one high-water mark per viewer and chat. The empty viewer is
  // reserved for room-wide clears. JSON tuples avoid dynamic Mongo field names.
  private historyKey(kind: string, id: string, viewer: string) {
    return JSON.stringify([kind, id, viewer]);
  }

  private get history() {
    return this.messageModel.db.collection('chat_history_state');
  }

  private async cutoffs(kind: string, ids: string[], viewer: string) {
    const keys = ids.flatMap(id => [
      this.historyKey(kind, id, viewer),
      ...(kind === 'room' ? [this.historyKey(kind, id, '')] : []),
    ]);
    const rows = await this.history.find({ _id: { $in: keys } } as any).toArray();
    const dates = new Map<string, Date>();
    for (const row of rows) {
      if (!dates.has(row.chat) || dates.get(row.chat) < row.through) dates.set(row.chat, row.through);
    }
    return dates;
  }

  private async visible(kind: string, id: string, viewer: string) {
    const through = (await this.cutoffs(kind, [id], viewer)).get(id);
    return through ? { createdAt: { $gt: through } } : {};
  }

  private async searchScope(kind: string, ids: string[], viewer: string) {
    const dates = await this.cutoffs(kind, ids, viewer);
    const field = kind === 'room' ? 'room' : 'conversationId';
    return { $or: [
      { [field]: { $in: ids.filter(id => !dates.has(id)) } },
      ...Array.from(dates, ([id, through]) => ({ [field]: id, createdAt: { $gt: through } })),
    ] };
  }

  async roomUpdateRecipients(room: string, createdAt: Date) {
    const users = await this.getUsersInRoom(room);
    const keys = ['', ...users.map(user => user.name)].map(name => this.historyKey('room', room, name));
    const hidden = await this.history.find({ _id: { $in: keys }, through: { $gte: createdAt } } as any).toArray();
    const viewers = new Set(hidden.map(row => row.viewer));
    return users.filter(user => !viewers.has('') && !viewers.has(user.name)).map(user => user.socketId);
  }

  async clearHistory(kind: 'room' | 'dm', chat: string, actor: string, everyone = false) {
    if (!actor || (everyone && kind !== 'room')) throw new ForbiddenException();
    if (!await this.consumeReportSubmission('chat-history', actor, 60)) throw new ForbiddenException();
    const viewer = everyone ? '' : actor;
    const through = new Date();
    const _id = this.historyKey(kind, chat, viewer);
    await this.history.updateOne({ _id } as any,
      { $max: { through }, $set: { kind, chat, viewer } }, { upsert: true });
    if (everyone) {
      await this.messageModel.db.collection('room_history_audit').insertOne({ actor, chat, through });
    }
    return through;
  }

  async getMessages(room: string, limit: number = 100, skip: number = 0, viewer = ''): Promise<MessageDocument[]> {
    return await this.messageModel
      .find({ ...await this.visible('room', room, viewer), room, isDeleted: false })
      .sort({ createdAt: -1 })
      .limit(limit)
      .skip(skip)
      .exec();
  }

  async getMessageById(messageId: string, viewer?: string): Promise<MessageDocument | null> {
    const message = await this.messageModel.findById(messageId).exec();
    if (message && viewer) {
      const range = await this.visible('room', message.room, viewer);
      if (range.createdAt && message.createdAt <= range.createdAt.$gt) return null;
    }
    return message;
  }

  async updateMessage(messageId: string, updates: any): Promise<MessageDocument | null> {
    return await this.messageModel
      .findByIdAndUpdate(messageId, updates, { new: true })
      .exec();
  }

  async deleteMessage(messageId: string): Promise<MessageDocument | null> {
    return await this.messageModel
      .findByIdAndUpdate(messageId, { isDeleted: true }, { new: true })
      .exec();
  }

  /**
   * Deletes a room message only after writing its audit snapshot. If the audit
   * record cannot be written, the message is left untouched.
   */
  async deleteMessageWithAudit(messageId: string, actorUsername: string): Promise<MessageDocument | null> {
    const message = await this.getMessageById(messageId);
    if (!message) return null;
    const isSelf = message.sender === actorUsername;
    if (!isSelf) {
      const [actorWeight, targetWeight] = await Promise.all([
        this.getUserHierarchyWeight(actorUsername, message.room),
        this.getUserHierarchyWeight(message.sender, message.room),
      ]);
      if (actorWeight <= targetWeight) {
        throw new ForbiddenException('You do not have permission to delete this message.');
      }
    }
    if (!this.deletedMessageLogsService) {
      throw new Error('Deleted message logging is unavailable.');
    }
    const audit = await this.deletedMessageLogsService.recordDeletion(message, actorUsername);
    try {
      return await this.messageModel
        .findByIdAndUpdate(messageId, { isDeleted: true }, { new: true })
        .exec();
    } catch (error) {
      if (audit?.created && audit.log?._id) {
        await this.deletedMessageLogsService.removeRecord(audit.log._id).catch(() => undefined);
      }
      throw error;
    }
  }

  // Edit Message
  async editMessage(messageId: string, newMessage: string): Promise<MessageDocument | null> {
    return await this.messageModel
      .findByIdAndUpdate(
        messageId,
        {
          message: newMessage,
          isEdited: true,
          editedAt: new Date(),
        },
        { new: true }
      )
      .exec();
  }

  // Reactions
  // The update is a single atomic pipeline on one document. A read-modify-write
  // would drop a reaction when two users react at the same moment.
  async addReaction(messageId: string, emoji: string, username: string): Promise<MessageDocument | null> {
    const updated = await this.messageModel
      .findByIdAndUpdate(
        messageId,
        [
          {
            $set: {
              reactions: {
                $cond: [
                  { $in: [emoji, { $ifNull: ['$reactions.emoji', []] }] },
                  {
                    $map: {
                      input: { $ifNull: ['$reactions', []] },
                      as: 'reaction',
                      in: {
                        $cond: [
                          { $eq: ['$$reaction.emoji', emoji] },
                          {
                            emoji: '$$reaction.emoji',
                            users: {
                              $setUnion: [{ $ifNull: ['$$reaction.users', []] }, [username]],
                            },
                          },
                          '$$reaction',
                        ],
                      },
                    },
                  },
                  {
                    $concatArrays: [
                      { $ifNull: ['$reactions', []] },
                      [{ emoji, users: [username] }],
                    ],
                  },
                ],
              },
            },
          },
        ],
        { new: true, updatePipeline: true },
      )
      .exec();
    if (updated) {
      await this.userStatsService?.recordReaction({
        messageId: String(updated._id),
        scope: 'room',
        senderUsername: updated.sender,
        reactorUsername: username,
        emoji,
      });
      const awards = (await this.badgesService?.evaluateBadges(updated.sender)) || [];
      this.attachMeta(updated, { __awards: awards });
    }
    return updated;
  }

  async removeReaction(messageId: string, emoji: string, username: string): Promise<MessageDocument | null> {
    return await this.messageModel
      .findByIdAndUpdate(
        messageId,
        [
          {
            $set: {
              reactions: {
                $filter: {
                  input: {
                    $map: {
                      input: { $ifNull: ['$reactions', []] },
                      as: 'reaction',
                      in: {
                        $cond: [
                          { $eq: ['$$reaction.emoji', emoji] },
                          {
                            emoji: '$$reaction.emoji',
                            users: {
                              $filter: {
                                input: { $ifNull: ['$$reaction.users', []] },
                                as: 'user',
                                cond: { $ne: ['$$user', username] },
                              },
                            },
                          },
                          '$$reaction',
                        ],
                      },
                    },
                  },
                  as: 'reaction',
                  cond: { $gt: [{ $size: { $ifNull: ['$$reaction.users', []] } }, 0] },
                },
              },
            },
          },
        ],
        { new: true, updatePipeline: true },
      )
      .exec();
  }

  // Read Receipts
  async markAsRead(messageId: string, username: string): Promise<MessageDocument | null> {
    return await this.messageModel
      .findOneAndUpdate(
        { _id: messageId, isDeleted: false },
        { $addToSet: { readBy: username } },
        { new: true },
      )
      .exec();
  }

  async markRoomAsRead(room: string, username: string): Promise<void> {
    await this.messageModel.updateMany(
      {
        room,
        sender: { $ne: username },
        readBy: { $ne: username },
        isDeleted: false,
      },
      {
        $addToSet: { readBy: username }
      }
    );
  }

  // Search Messages
  async searchMessages(
    room: string,
    query: string,
    limit: number = 50,
    filters?: {
      from?: string;
      has?: string;
      before?: string;
      after?: string;
      mentions?: string;
    },
    skip: number = 0,
    viewer = '',
  ): Promise<MessageDocument[]> {
    const conditions: any[] = [await this.visible('room', room, viewer), { room }, { isDeleted: false }];

    // Text query (optional - can search with only filters)  
    // Text query (optional - can search with only filters)  
    let modifiedQuery = query;
    if (query.toLowerCase().includes('has:link')) {
      if (!filters) filters = {};
      filters.has = 'link';
      modifiedQuery = query.replace(/has:link/gi, '').trim();
    }

    if (modifiedQuery) {
      const escapedQuery = modifiedQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      conditions.push({
        $or: [
          { message: { $regex: escapedQuery, $options: 'i' } },
          { sender: { $regex: escapedQuery, $options: 'i' } },
        ],
      });
    }


    // Filters  
    if (filters) {
      if (filters.from) {
        const escapedFrom = filters.from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        conditions.push({ sender: { $regex: `^${escapedFrom}$`, $options: 'i' } });
      }
      if (filters.has) {
        switch (filters.has) {
          case 'image':
            conditions.push({ messageType: 'image' });
            break;
          case 'file':
            conditions.push({ messageType: 'file' });
            break;
          case 'gif':
            conditions.push({ messageType: 'gif' });
            break;
          case 'voice':
            conditions.push({ messageType: 'voice' });
            break;
          case 'link':
            conditions.push({ message: { $regex: 'https?://', $options: 'i' } });
            break;
        }
      }
      if (filters.before) {
        conditions.push({ createdAt: { $lt: new Date(filters.before) } });
      }
      if (filters.after) {
        conditions.push({ createdAt: { $gt: new Date(filters.after) } });
      }
      if (filters.mentions) {
        const escapedMention = filters.mentions.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        conditions.push({
          $or: [
            { mentions: { $regex: `^${escapedMention}$`, $options: 'i' } },
            { 'replyToMessage.sender': { $regex: `^${escapedMention}$`, $options: 'i' } },
          ],
        });
      }
    }

    return await this.messageModel
      .find({ $and: conditions })
      .sort({ createdAt: -1 })
      .limit(limit)
      .skip(skip)
      .exec();
  }

  // DM message search within one conversation (only after the caller has
  // verified DM access). Same filters as room search.
  async searchDMMessages(
    conversationId: string,
    query: string,
    limit: number = 50,
    filters?: {
      from?: string;
      has?: string;
      before?: string;
      after?: string;
      mentions?: string;
    },
    skip: number = 0,
    viewer = '',
  ): Promise<DMMessageDocument[]> {
    const effectiveFilters = { ...(filters || {}) };
    let modifiedQuery = query || '';
    if (modifiedQuery.toLowerCase().includes('has:link')) {
      effectiveFilters.has = 'link';
      modifiedQuery = modifiedQuery.replace(/has:link/gi, '').trim();
    }
    const conditions: any[] = [await this.visible('dm', conversationId, viewer), { conversationId }, { isDeleted: false }];
    if (modifiedQuery) {
      const escapedQuery = modifiedQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      conditions.push({
        $or: [
          { message: { $regex: escapedQuery, $options: 'i' } },
          { sender: { $regex: escapedQuery, $options: 'i' } },
        ],
      });
    }
    if (effectiveFilters.from) {
      const escapedFrom = effectiveFilters.from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      conditions.push({ sender: { $regex: `^${escapedFrom}$`, $options: 'i' } });
    }
    if (effectiveFilters.has) {
      switch (effectiveFilters.has) {
        case 'image': conditions.push({ messageType: 'image' }); break;
        case 'file': conditions.push({ messageType: 'file' }); break;
        case 'gif': conditions.push({ messageType: 'gif' }); break;
        case 'voice': conditions.push({ messageType: { $in: ['voice', 'audio'] } }); break;
        case 'link': conditions.push({ message: { $regex: 'https?://', $options: 'i' } }); break;
      }
    }
    if (effectiveFilters.before) conditions.push({ createdAt: { $lt: new Date(effectiveFilters.before) } });
    if (effectiveFilters.after) conditions.push({ createdAt: { $gt: new Date(effectiveFilters.after) } });
    if (effectiveFilters.mentions) {
      const escapedMention = effectiveFilters.mentions.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      conditions.push({ 'replyToMessage.sender': { $regex: `^${escapedMention}$`, $options: 'i' } });
    }
    return await this.dmMessageModel
      .find({ $and: conditions })
      .sort({ createdAt: -1 })
      .limit(limit)
      .skip(skip)
      .exec();
  }

  // Search across every room and DM conversation the authenticated user can
  // access. Results carry their conversation context so the client can switch
  // to the right conversation before jumping to the message.
  async searchAllUserMessages(
    username: string,
    query: string,
    limit: number = 50,
    filters?: {
      from?: string;
      has?: string;
      before?: string;
      after?: string;
      mentions?: string;
    },
    skip: number = 0,
  ): Promise<any[]> {
    const [rooms, conversations, activeBans] = await Promise.all([
      this.roomModel
        .find({ isActive: true, $or: [{ type: 'public' }, { type: { $exists: false } }, { members: username }] })
        .select('name displayName')
        .lean(),
      this.dmConversationModel.find({ participants: username }).select('_id participants').lean(),
      this.roomBanModel
        .find({
          username,
          isActive: true,
          $or: [{ banType: 'permanent' }, { banType: 'temporary', expiresAt: { $gt: new Date() } }],
        })
        .select('roomName')
        .lean(),
    ]);
    const bannedRoomNames = new Set(activeBans.map(ban => ban.roomName));
    const allowedRooms = rooms.filter(room => !bannedRoomNames.has(room.name));
    const roomByName = new Map(allowedRooms.map(room => [room.name, room]));
    const roomNames = allowedRooms.map(room => room.name);
    const conversationIds = conversations.map(conv => String(conv._id));
    const fetchLimit = skip + limit;
    const effectiveFilters = { ...(filters || {}) };
    let modifiedQuery = query || '';
    if (modifiedQuery.toLowerCase().includes('has:link')) {
      effectiveFilters.has = 'link';
      modifiedQuery = modifiedQuery.replace(/has:link/gi, '').trim();
    }

    const buildConditions = (base: any[], includeMentionsField: boolean) => {
      const conditions: any[] = [...base];
      if (modifiedQuery) {
        const escapedQuery = modifiedQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        conditions.push({
          $or: [
            { message: { $regex: escapedQuery, $options: 'i' } },
            { sender: { $regex: escapedQuery, $options: 'i' } },
          ],
        });
      }
      if (effectiveFilters.from) {
        const escapedFrom = effectiveFilters.from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        conditions.push({ sender: { $regex: `^${escapedFrom}$`, $options: 'i' } });
      }
      if (effectiveFilters.has) {
        switch (effectiveFilters.has) {
          case 'image': conditions.push({ messageType: 'image' }); break;
          case 'file': conditions.push({ messageType: 'file' }); break;
          case 'gif': conditions.push({ messageType: 'gif' }); break;
          case 'voice': conditions.push({ messageType: { $in: ['voice', 'audio'] } }); break;
          case 'link': conditions.push({ message: { $regex: 'https?://', $options: 'i' } }); break;
        }
      }
      if (effectiveFilters.before) conditions.push({ createdAt: { $lt: new Date(effectiveFilters.before) } });
      if (effectiveFilters.after) conditions.push({ createdAt: { $gt: new Date(effectiveFilters.after) } });
      if (effectiveFilters.mentions) {
        const escapedMention = effectiveFilters.mentions.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const mentionConditions: any[] = [
          { 'replyToMessage.sender': { $regex: `^${escapedMention}$`, $options: 'i' } },
        ];
        if (includeMentionsField) {
          mentionConditions.push({ mentions: { $regex: `^${escapedMention}$`, $options: 'i' } });
        }
        conditions.push({ $or: mentionConditions });
      }
      return { $and: conditions };
    };

    const [roomMessages, dmMessages] = await Promise.all([
      roomNames.length
        ? this.messageModel
            .find(buildConditions([await this.searchScope('room', roomNames, username), { isDeleted: false }], true))
            .sort({ createdAt: -1 })
            .limit(fetchLimit)
            .exec()
        : Promise.resolve([]),
      conversationIds.length
        ? this.dmMessageModel
            .find(buildConditions([await this.searchScope('dm', conversationIds, username), { isDeleted: false }], false))
            .sort({ createdAt: -1 })
            .limit(fetchLimit)
            .exec()
        : Promise.resolve([]),
    ]);

    const mapped: any[] = [
      ...roomMessages.map((msg: any) => {
        const room = roomByName.get(msg.room);
        return {
          ...msg.toObject(),
          conversationType: 'room',
          conversationId: msg.room,
          room: msg.room,
          contextLabel: room?.displayName || msg.room,
        };
      }),
      ...dmMessages.map((msg: any) => ({
        ...msg.toObject(),
        conversationType: 'dm',
        conversationId: msg.conversationId,
        contextLabel: 'Direct message',
      })),
    ].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    const page = mapped.slice(skip, skip + limit);
    const senderNames = [...new Set(page.map(item => item.sender).filter(Boolean))];
    const users = senderNames.length
      ? await this.userModel.find({ username: { $in: senderNames } }).select('username displayName avatar').lean()
      : [];
    const userByUsername = new Map(users.map(user => [user.username, user]));
    return page.map(item => ({
      ...item,
      senderDisplayName: userByUsername.get(item.sender)?.displayName || item.sender,
      senderAvatar: userByUsername.get(item.sender)?.avatar,
    }));
  }

  // Fetch one message plus a window around it. Used when a search result or a
  // deep link points to a message older than the loaded chat history.
  async getMessageContext(room: string, messageId: string, limit: number = 25, viewer = ''): Promise<{ status: 'ok' | 'not_found' | 'deleted' | 'wrong_room'; messages?: any[]; targetMessageId?: string }> {
    if (!/^[a-f0-9]{24}$/i.test(messageId)) return { status: 'not_found' };
    const target = await this.messageModel.findById(messageId).exec();
    if (!target) return { status: 'not_found' };
    if (target.room !== room) return { status: 'wrong_room' };
    const range = await this.visible('room', room, viewer);
    if (range.createdAt && target.createdAt <= range.createdAt.$gt) return { status: 'not_found' };
    if (target.isDeleted) return { status: 'deleted' };
    const [before, fromTarget] = await Promise.all([
      this.messageModel
        .find({ room, isDeleted: false, createdAt: { ...range.createdAt, $lt: target.createdAt } })
        .sort({ createdAt: -1 })
        .limit(limit)
        .exec(),
      this.messageModel
        .find({ room, isDeleted: false, createdAt: { $gte: target.createdAt } })
        .sort({ createdAt: 1 })
        .limit(limit)
        .exec(),
    ]);
    const messages = [...before.reverse(), ...fromTarget]
      .filter((msg, index, arr) => arr.findIndex(other => String(other._id) === String(msg._id)) === index)
      .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
    return { status: 'ok', messages, targetMessageId: String(target._id) };
  }

  async getDMMessageContext(conversationId: string, messageId: string, limit: number = 25, viewer = ''): Promise<{ status: 'ok' | 'not_found' | 'deleted' | 'wrong_room'; messages?: any[]; targetMessageId?: string }> {
    if (!/^[a-f0-9]{24}$/i.test(messageId)) return { status: 'not_found' };
    const target = await this.dmMessageModel.findById(messageId).exec();
    if (!target) return { status: 'not_found' };
    if (String(target.conversationId) !== conversationId) return { status: 'wrong_room' };
    const range = await this.visible('dm', conversationId, viewer);
    if (range.createdAt && target.createdAt <= range.createdAt.$gt) return { status: 'not_found' };
    if (target.isDeleted) return { status: 'deleted' };
    const [before, fromTarget] = await Promise.all([
      this.dmMessageModel
        .find({ conversationId, isDeleted: false, createdAt: { ...range.createdAt, $lt: target.createdAt } })
        .sort({ createdAt: -1 })
        .limit(limit)
        .exec(),
      this.dmMessageModel
        .find({ conversationId, isDeleted: false, createdAt: { $gte: target.createdAt } })
        .sort({ createdAt: 1 })
        .limit(limit)
        .exec(),
    ]);
    const messages = [...before.reverse(), ...fromTarget]
      .filter((msg, index, arr) => arr.findIndex(other => String(other._id) === String(msg._id)) === index)
      .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
    return { status: 'ok', messages, targetMessageId: String(target._id) };
  }

  // Pin/Unpin Messages
  async pinMessage(messageId: string): Promise<MessageDocument | null> {
    return await this.messageModel
      .findByIdAndUpdate(messageId, { isPinned: true }, { new: true })
      .exec();
  }

  async unpinMessage(messageId: string): Promise<MessageDocument | null> {
    return await this.messageModel
      .findByIdAndUpdate(messageId, { isPinned: false }, { new: true })
      .exec();
  }

  async getPinnedMessages(room: string, viewer = ''): Promise<MessageDocument[]> {
    return await this.messageModel
      .find({ ...await this.visible('room', room, viewer), room, isPinned: true, isDeleted: false })
      .sort({ createdAt: -1 })
      .exec();
  }

  // User Profile Management
  async createUser(userData: any): Promise<UserDocument> {
    const user = new this.userModel(userData);
    return await user.save();
  }

  async getUserByUsername(username: string): Promise<UserDocument | null> {
    return await this.userModel.findOne({ username }).exec();
  }

  async updateUserProfile(username: string, updates: any): Promise<UserDocument | null> {
    const escapedUsername = username.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return await this.userModel
      .findOneAndUpdate({ username: new RegExp('^' + escapedUsername + '$', 'i') }, updates, { new: true })
      .exec();
  }

  async updateUserStatus(username: string, status: string): Promise<UserDocument | null> {
    return await this.userModel
      .findOneAndUpdate(
        { username },
        { status, lastSeen: new Date() },
        { new: true }
      )
      .exec();
  }

  // Room Management
  async createRoom(roomData: {
    name: string;
    description?: string;
    type: 'public' | 'private';
    createdBy: string;
  }): Promise<RoomDocument> {
    return this.withRoomCreationLock(async () => {
      if (await this.isPlatformBanned(roomData.createdBy)) {
        throw new RoomCreationError('Your account is banned from the platform.');
      }

      const { allowed, reason } = await this.canUserCreateRoomWithReason(roomData.createdBy);
      if (!allowed) {
        throw new RoomCreationError(reason ?? 'You are not eligible to create rooms.');
      }

      const name = roomData.name;
      if (/^general$/i.test(name)) {
        throw new RoomCreationError('The general room already exists and cannot be recreated.');
      }

      const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const existing = await this.roomModel
        .findOne({ name: new RegExp(`^${escapedName}$`, 'i') })
        .exec();
      if (existing) {
        throw new RoomCreationError('A room with this name already exists.');
      }

      try {
        const room = new this.roomModel({
          name,
          description: roomData.description || '',
          type: roomData.type,
          createdBy: roomData.createdBy,
          members: [roomData.createdBy],
          moderators: [],
          isActive: true,
        });
        const saved = await room.save();
        await this.userStatsService?.recordRoomCreated({
          roomId: String(saved._id),
          username: roomData.createdBy,
          occurredAt: (saved as any).createdAt || new Date(),
        });
        const awards = (await this.badgesService?.evaluateBadges(roomData.createdBy)) || [];
        this.attachMeta(saved, { __awards: awards });
        return saved;
      } catch (error: any) {
        if (error?.code === 11000) {
          throw new RoomCreationError('A room with this name already exists.');
        }
        throw error;
      }
    });
  }

  private async withRoomCreationLock<T>(create: () => Promise<T>): Promise<T> {
    // Serialize the quota check and case-insensitive name check across app instances.
    const lockKey = 'room-creation:lock';
    const token = randomUUID();
    const lockTtlMs = 120000;
    const acquireTimeoutMs = 10000;
    const acquireDeadline = Date.now() + acquireTimeoutMs;

    while (Date.now() < acquireDeadline) {
      const acquired = await this.redis.set(lockKey, token, { NX: true, PX: lockTtlMs });
      if (acquired === 'OK') {
        try {
          return await create();
        } finally {
          try {
            await this.redis.eval(
              'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end',
              { keys: [lockKey], arguments: [token] },
            );
          } catch (error) {
            SecurityLogger.logError(error, { event: 'roomCreationLockRelease' });
          }
        }
      }

      await new Promise<void>(resolve => setTimeout(resolve, 100));
    }

    throw new RoomCreationError('Room creation is busy. Please try again.');
  }

  async findOrCreatePublicRoom(): Promise<RoomDocument> {
    return await this.roomModel.findOneAndUpdate(
      { name: /^general$/i },
      {
        $set: { isSystemRoom: true, displayName: 'General', type: 'public' },
        $unset: { createdBy: 1 },
        $setOnInsert: {
          name: 'general',
          members: [],
          isActive: true,
        },
      },
      { new: true, upsert: true, setDefaultsOnInsert: true },
    ).exec();
  }

  async getRoomByName(name: string): Promise<RoomDocument | null> {
    return await this.roomModel.findOne({ name }).exec();
  }

  async getRoomById(id: string): Promise<RoomDocument | null> {
    return await this.roomModel.findById(id).exec();
  }

  async getAllRooms(): Promise<RoomDocument[]> {
    return await this.roomModel.find({ isActive: true }).exec();
  }

  async getRoomsByUser(username: string): Promise<RoomDocument[]> {
    return await this.roomModel
      .find({ members: username, isActive: true })
      .exec();
  }

  async addMemberToRoom(roomName: string, username: string): Promise<RoomDocument | null> {
    return await this.roomModel
      .findOneAndUpdate(
        { name: roomName },
        { $addToSet: { members: username } },
        { new: true }
      )
      .exec();
  }

  async removeMemberFromRoom(roomName: string, username: string): Promise<RoomDocument | null> {
    return await this.roomModel
      .findOneAndUpdate(
        { name: roomName },
        { $pull: { members: username } },
        { new: true }
      )
      .exec();
  }

  async deleteRoom(roomId: string): Promise<RoomDocument | null> {
    const room = await this.roomModel.findById(roomId).select('name isSystemRoom').exec();
    if (!room || room.isSystemRoom || /^general$/i.test(room.name)) return null;
    const deleted = await this.roomModel.findOneAndUpdate(
      { _id: roomId, isActive: true, isSystemRoom: { $ne: true } },
      { isActive: false }, { new: true },
    ).exec();
    if (deleted) {
      await this.history.updateOne({ _id: this.historyKey('room', deleted.name, '') } as any,
        { $max: { through: new Date() }, $set: { kind: 'room', chat: deleted.name, viewer: '' } }, { upsert: true });
    }
    return deleted;
  }

  async updateRoom(
    roomId: string,
    updates: { displayName?: string; description?: string; avatar?: string },
  ): Promise<RoomDocument | null> {
    const room = await this.roomModel.findById(roomId).exec();
    if (!room) return null;
    if (updates.displayName !== undefined) room.displayName = updates.displayName;
    if (updates.description !== undefined) room.description = updates.description;
    if (updates.avatar !== undefined) room.avatar = updates.avatar || undefined;
    return room.save();
  }

  async promoteUser(roomName: string, username: string, role: 'moderator' | 'member'): Promise<RoomDocument | null> {
    if (role === 'member') {
      return await this.roomModel
        .findOneAndUpdate(
          { name: roomName },
          { $pull: { moderators: username } },
          { new: true }
        )
        .exec();
    }

    // Only 'moderator' left as a promotable room role
    return await this.roomModel
      .findOneAndUpdate(
        { name: roomName, members: username },
        { $addToSet: { moderators: username } },
        { new: true }
      )
      .exec();
  }


  // File Management (metadata only, actual files stored separately)
  async saveFileMessage(room: string, sender: string, fileData: any, messageId?: string, senderDisplayName?: string): Promise<MessageDocument> {
    let messageType = 'file';
    if (fileData.mimetype.startsWith('image/')) {
      messageType = 'image';
    } else if (fileData.mimetype.startsWith('audio/')) {
      messageType = 'voice';    // ✅ Add this condition
    }

    const messageData = {
      room,
      sender,
      senderDisplayName,
      message: fileData.originalName,
      messageType,
      fileData,
      readBy: [sender],        // ✅ Important: set readBy to avoid unread count issues
      ...(messageId ? { messageId } : {}),
    };

    return await this.createMessage(messageData);
  }

  // Analytics
  async getMessageCount(room: string): Promise<number> {
    return await this.messageModel.countDocuments({ room, isDeleted: false });
  }

  async getUserMessageCount(room: string, username: string): Promise<number> {
    return await this.messageModel.countDocuments({
      room,
      sender: username,
      isDeleted: false,
    });
  }

  async getUnreadCount(room: string, username: string): Promise<number> {
    return await this.messageModel.countDocuments({
      room,
      ...await this.visible('room', room, username),
      sender: { $ne: username },
      readBy: { $ne: username },
      isDeleted: false,
    });
  }

  // Block user (DM level)
  async blockUser(blockerUsername: string, blockedUsername: string): Promise<UserDocument | null> {
    return await this.userModel
      .findOneAndUpdate(
        { username: blockerUsername },
        { $addToSet: { blockedUsers: blockedUsername } },
        { new: true }
      )
      .exec();
  }

  async unblockUser(blockerUsername: string, blockedUsername: string): Promise<UserDocument | null> {
    return await this.userModel
      .findOneAndUpdate(
        { username: blockerUsername },
        { $pull: { blockedUsers: blockedUsername } },
        { new: true }
      )
      .exec();
  }

  async isUserBlocked(blockerUsername: string, blockedUsername: string): Promise<boolean> {
    const user = await this.userModel.findOne({ username: blockerUsername });
    return user?.blockedUsers?.includes(blockedUsername) || false;
  }

  async getBlockedUsers(username: string): Promise<string[]> {
    const user = await this.userModel.findOne({ username }).select('blockedUsers').exec();
    if (!user) throw new Error('Authenticated user was not found.');
    return user.blockedUsers || [];
  }

  async canReceiveDirectMessage(senderUsername: string, receiverUsername: string): Promise<boolean> {
    const receiver = await this.userModel
      .findOne({ username: receiverUsername })
      .select('preferences blockedUsers')
      .lean();
    if (!receiver || receiver.blockedUsers?.includes(senderUsername)) return false;
    if (await this.isUserBlocked(senderUsername, receiverUsername)) return false;
    const privacy = receiver?.preferences?.dmPrivacy || 'everyone';
    if (privacy === 'nobody') return false;
    if (privacy === 'friends') return this.areFriends(senderUsername, receiverUsername);
    return true;
  }

  async canReceiveRoomInvite(inviterUsername: string, receiverUsername: string): Promise<boolean> {
    const receiver = await this.userModel
      .findOne({ username: receiverUsername })
      .select('preferences')
      .lean();
    const privacy = receiver?.preferences?.roomInvitePrivacy || 'everyone';
    if (await this.isUserBlocked(receiverUsername, inviterUsername)) return false;
    if (await this.isUserBlocked(inviterUsername, receiverUsername)) return false;
    if (privacy === 'friends') return this.areFriends(inviterUsername, receiverUsername);
    return true;
  }

  // Infinite scroll - load older messages
  async loadOlderMessages(room: string, beforeMessageId: string, limit: number = 50, viewer = ''): Promise<MessageDocument[]> {
    const beforeMessage = await this.messageModel.findById(beforeMessageId);
    if (!beforeMessage) return [];

    return await this.messageModel
      .find({
        room,
        isDeleted: false,
        createdAt: { ...(await this.visible('room', room, viewer)).createdAt, $lt: beforeMessage.createdAt },
      })
      .sort({ createdAt: -1 })
      .limit(limit)
      .exec();
  }

  // --- ⚖️ STRICT HIERARCHY WEIGHT ENGINE ---
  async getUserHierarchyWeight(username: string, roomName?: string): Promise<number> {
    if (!username) return 0;

    // 1. Supreme Owner (Environment Variable)
    if (this.isOwner(username)) return 100;

    // Fetch user and room documents concurrently to prevent race condition window
    const [user, roomDoc] = await Promise.all([
      this.userModel.findOne({ username }).lean(),
      roomName ? this.roomModel.findOne({ name: roomName }).lean() : Promise.resolve(null),
    ]);

    // 2. Platform Admin
    if (user?.globalRole === 'admin') return 80;

    // 3. Global Moderator
    if (user?.globalRole === 'global_mod') return 60;

    // Room specific roles
    if (roomDoc) {
      // 4. Room Owner
      if (roomDoc.createdBy === username) return 40;
      // 5. Room Moderator
      if (roomDoc.moderators?.includes(username)) return 20;
    }

    // 7. Regular User / Guest
    return 0;
  }

  // --- 🧹 SOFT DELETE & EXPIRED DATA CLEANUP ---
  // A later clear restarts the grace period. Never purge on one user's
  // personal room clear or a unilateral DM clear.
  async cleanupClearedHistory(now = new Date()) {
    const cutoff = new Date(now.getTime() - 30 * 86400000);
    const eligible = { through: { $lte: cutoff }, $or: [
      { kind: 'room', viewer: '' }, { kind: 'dm' },
    ] };
    const unheld = { isReported: { $ne: true }, isDeleted: false };
    for await (const state of this.history.find(eligible)) {
      if (state.kind === 'room') {
        await this.messageModel.deleteMany({
          room: state.chat, createdAt: { $lte: state.through }, ...unheld,
        });
        continue;
      }
      const dm = await this.dmConversationModel.findById(state.chat).select('participants').lean();
      if (dm?.participants?.length !== 2 || dm.participants[0] !== state.viewer) continue;
      const other = dm.participants[1];
      if (!other || other === state.viewer) continue;
      const otherState = await this.history.findOne({
        _id: this.historyKey('dm', state.chat, other), through: { $lte: cutoff },
      } as any);
      if (!otherState) continue;
      const through = new Date(Math.min(+state.through, +otherState.through));
      await this.dmMessageModel.deleteMany({
        conversationId: state.chat, createdAt: { $lte: through }, ...unheld,
      });
    }
  }

  async cleanupSoftDeletedMessages(daysOld: number = 30): Promise<{ deletedCount: number }> {
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - daysOld);

    const result = await this.messageModel.deleteMany({
      isDeleted: true,
      isReported: { $ne: true },
      updatedAt: { $lt: cutoffDate }
    });

    console.log(`🧹 Cleaned up ${result.deletedCount || 0} soft-deleted messages older than ${daysOld} days`);
    return { deletedCount: result.deletedCount || 0 };
  }

  // --- Mute management ---
  private isActiveMuteRecord(mute?: RoomMuteRecord): boolean {
    if (!mute) return false;
    if (!mute.expiresAt) return true;
    const expiresAt = new Date(mute.expiresAt).getTime();
    return !Number.isFinite(expiresAt) || expiresAt > Date.now();
  }

  async isUserMuted(roomName: string, username: string, guestId?: string): Promise<boolean> {
    const room = await this.roomModel.findOne({ name: roomName });
    if (!room) return false;

    const mutes = room.mutes || {};
    if (Object.prototype.hasOwnProperty.call(mutes, username)) {
      return this.isActiveMuteRecord(mutes[username]);
    }
    if (guestId) {
      const match = Object.values(mutes).find(mute => mute.guestId === guestId);
      if (match) return this.isActiveMuteRecord(match);
    }

    return room.mutedUsers?.includes(username) || false;
  }

  async muteUser(
    roomName: string,
    username: string,
    mutedBy: string,
    reason: string,
    durationMinutes: number,
    guestId?: string,
  ): Promise<RoomMuteRecord> {
    const mutedAt = new Date();
    const mute: RoomMuteRecord = {
      id: new Types.ObjectId().toString(),
      ...(guestId ? { guestId } : {}),
      mutedBy,
      reason,
      mutedAt,
      durationMinutes,
      ...(durationMinutes > 0
        ? { expiresAt: new Date(mutedAt.getTime() + durationMinutes * 60 * 1000) }
        : {}),
    };

    await this.roomModel.updateOne(
      { name: roomName },
      {
        $set: { [`mutes.${username}`]: mute },
        $pull: { mutedUsers: username },
      },
    );
    return mute;
  }

  async unmuteUser(roomName: string, username: string, guestId?: string): Promise<void> {
    const update: any = {
      $unset: { [`mutes.${username}`]: 1 },
      $pull: { mutedUsers: username },
    };
    await this.roomModel.updateOne({ name: roomName }, update);
    if (guestId) {
      // Remove any record matched by guest ID under a different snapshot name.
      const room = await this.roomModel.findOne({ name: roomName }).exec();
      const staleKeys = Object.entries(room?.mutes || {})
        .filter(([, mute]) => mute.guestId === guestId)
        .map(([key]) => key);
      for (const key of staleKeys) {
        await this.roomModel.updateOne({ name: roomName }, { $unset: { [`mutes.${key}`]: 1 } });
      }
    }
  }

  async getRoomMutes(roomName: string): Promise<Array<{
    username: string;
    id?: string;
    guestId?: string;
    mutedBy?: string;
    reason?: string;
    mutedAt?: Date;
    durationMinutes: number;
    expiresAt?: Date;
  }>> {
    const room = await this.roomModel.findOne({ name: roomName }).exec();
    if (!room) return [];

    const now = Date.now();
    const mutes = room.mutes || {};
    const activeMutes = Object.entries(mutes).flatMap(([username, mute]) => {
      if (mute.expiresAt) {
        const expiresAt = new Date(mute.expiresAt).getTime();
        if (Number.isFinite(expiresAt) && expiresAt <= now) return [];
      }
      return [{ username, ...mute }];
    });
    const legacyMutes = (room.mutedUsers || [])
      .filter(username => !Object.prototype.hasOwnProperty.call(mutes, username))
      .map(username => ({ username, durationMinutes: 0 }));

    return [...activeMutes, ...legacyMutes];
  }

  async expireRoomMutes(now = new Date()): Promise<Array<{ roomName: string; username: string }>> {
    const rooms = await this.roomModel.find({}, { name: 1, mutes: 1 }).exec();
    const expiredMutes: Array<{ roomName: string; username: string }> = [];

    for (const room of rooms) {
      for (const [username, mute] of Object.entries(room.mutes || {})) {
        const expiresAt = mute.expiresAt ? new Date(mute.expiresAt).getTime() : Number.NaN;
        if (!Number.isFinite(expiresAt) || expiresAt > now.getTime()) continue;

        const result = await this.roomModel.updateOne(
          { _id: room._id, [`mutes.${username}.expiresAt`]: { $lte: now } },
          { $unset: { [`mutes.${username}`]: 1 } },
        ).exec();

        if (result.modifiedCount > 0) {
          expiredMutes.push({ roomName: room.name, username });
        }
      }
    }

    return expiredMutes;
  }

  // --- 📜 MODERATION LOGGING ---
  async logModerationAction(
    action: string,
    moderator: string,
    targetUser: string,
    roomName?: string,
    reason?: string,
    relatedRecordId?: string,
    scope?: 'room' | 'platform' | 'report',
    details?: {
      targetType?: 'user' | 'guest';
      targetId?: string;
      targetUsername?: string;
      roomId?: string;
      expiresAt?: Date;
    },
  ) {
    try {
      const resolvedScope = scope || (roomName === 'PLATFORM' ? 'platform' : roomName ? 'room' : 'report');
      const targetType = details?.targetType ||
        (targetUser.startsWith('Guest_') || (targetUser && targetUser.startsWith('guest_')) ? 'guest' : 'user');
      await this.moderationLogModel.create({
        action,
        moderator,
        targetUser,
        targetType,
        ...(details?.targetId ? { targetId: details.targetId } : {}),
        targetUsername: details?.targetUsername || targetUser,
        roomName,
        ...(details?.roomId ? { roomId: details.roomId } : {}),
        reason,
        relatedRecordId,
        ...(details?.expiresAt ? { expiresAt: details.expiresAt } : {}),
        actorRole: await this.getModerationActorRole(moderator, roomName === 'PLATFORM' ? undefined : roomName),
        scope: resolvedScope,
      });
    } catch (error) {
      SecurityLogger.logError(error, {
        event: 'logModerationAction',
        action,
        moderator,
        targetUser,
        roomName,
      });
      throw error;
    }
  }

  async getModerationActorRole(username: string, roomName?: string): Promise<string> {
    if (this.isOwner(username)) return 'owner';
    const user = await this.userModel.findOne({ username }).select('globalRole').lean();
    if (user?.globalRole === 'admin') return 'admin';
    if (user?.globalRole === 'global_mod') return 'global_mod';
    if (roomName) {
      const room = await this.roomModel.findOne({ name: roomName }).select('createdBy moderators').lean();
      if (room?.createdBy === username) return 'room_owner';
      if (room?.moderators?.includes(username)) return 'moderator';
    }
    return 'member';
  }

  // --- 🗑️ AUTO-DELETE INACTIVE ROOMS ---
  // Runs every 24 h. Marks a room inactive if it has had no messages in 7 days
  // and currently has zero active members.
  async autoDeleteInactiveRooms(): Promise<void> {
    try {
      const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000); // 7 days ago

      // Find rooms that have been active but haven't received a message since the cutoff
      const staleRooms = await this.roomModel.find({ isActive: true });

      for (const room of staleRooms) {
        // Skip rooms that have currently active users
        const activeInRoom = await this.getUsersInRoom(room.name);
        if (activeInRoom && activeInRoom.length > 0) continue;

        // Check last message timestamp
        const lastMessage = await this.messageModel
          .findOne({ room: room.name, isDeleted: false })
          .sort({ createdAt: -1 })
          .select('createdAt')
          .exec();

        const lastActivity = lastMessage ? (lastMessage as any).createdAt : (room as any).createdAt;
        if (lastActivity < cutoff) {
          await this.roomModel.findByIdAndUpdate(room._id, { isActive: false });
          console.log(`[AutoDelete] Marked room '${room.name}' inactive after 7 days of inactivity.`);
        }
      }
    } catch (error) {
      console.error('[AutoDelete] Error during inactive room cleanup:', error);
    }
  }

  // ==================== DM SYSTEM ====================

  async registerUserSocket(username: string, socketId: string) {
    await this.redis.sAdd(`user:sockets:${username}`, socketId);
  }

  async unregisterUserSocket(username: string, socketId: string) {
    await this.redis.sRem(`user:sockets:${username}`, socketId);
    // Clean up empty sets
    const remaining = await this.redis.sCard(`user:sockets:${username}`);
    if (remaining === 0) {
      await this.redis.del(`user:sockets:${username}`);
    }
  }

  async getUserSocketIds(username: string): Promise<string[]> {
    if (!this.redisService) return [];
    try {
      return await this.redis.sMembers(`user:sockets:${username}`);
    } catch {
      return [];
    }
  }

  async getOrCreateDMConversation(user1: string, user2: string): Promise<DMConversationDocument> {
    // Sort participants for consistent lookup
    const participants = [user1, user2].sort();

    let conversation = await this.dmConversationModel.findOne({
      participants: { $all: participants, $size: 2 },
    });

    if (!conversation) {
      try {
        conversation = new this.dmConversationModel({
          participants,
          lastMessage: '',
          lastMessageAt: new Date(),
          deletedBy: [],
        });
        // Initialize unreadCount as a Map
        conversation.unreadCount = new Map<string, number>();
        conversation.unreadCount.set(user1, 0);
        conversation.unreadCount.set(user2, 0);
        await conversation.save();
      } catch (err: any) {
        // Handle race condition: if another request created it between findOne and create
        if (err.code === 11000) {
          conversation = await this.dmConversationModel.findOne({
            participants: { $all: participants, $size: 2 },
          });
          if (!conversation) throw err;
        } else {
          throw err;
        }
      }
    }

    // If user had soft-deleted, un-delete for them
    if (conversation.deletedBy?.includes(user1)) {
      await this.dmConversationModel.updateOne(
        { _id: conversation._id },
        { $pull: { deletedBy: user1 } },
      );
      conversation.deletedBy = conversation.deletedBy.filter(u => u !== user1);
    }

    return conversation;
  }

  async sendDMMessage(
    conversationId: string,
    sender: string,
    receiver: string,
    message: string,
    messageType: string = 'text',
    fileData?: any,
    replyTo?: string,
    replyToMessage?: any,
    extra?: { isForwarded?: boolean; forwardedFrom?: string; caption?: string; messageId?: string },
  ): Promise<DMMessageDocument> {
    const suppliedId = typeof extra?.messageId === 'string' && extra.messageId.trim() ? extra.messageId.trim() : null;
    const messageId = suppliedId || randomUUID();
    let dmMessage: DMMessageDocument;
    let duplicate = false;
    try {
      dmMessage = await this.dmMessageModel.create({
        conversationId,
        sender,
        receiver,
        message,
        messageId,
        messageType: messageType as 'text' | 'image' | 'file' | 'voice' | 'gif' | 'sticker',
        fileData,
        replyTo,
        replyToMessage,
        ...(extra?.isForwarded ? { isForwarded: true, forwardedFrom: extra.forwardedFrom } : {}),
        ...(extra?.caption ? { caption: extra.caption } : {}),
      });
    } catch (error: any) {
      if (error?.code === 11000 && suppliedId) {
        const existing = await this.dmMessageModel.findOne({ sender, messageId }).exec();
        if (!existing) throw error;
        dmMessage = existing;
        duplicate = true;
      } else {
        throw error;
      }
    }

    // Update conversation metadata only for a newly persisted message.
    if (!duplicate) {
      // Update both participants in one write. A new outgoing message also
      // restores a conversation deleted on another device.
      await this.dmConversationModel.updateOne(
        { _id: conversationId, participants: { $all: [sender, receiver] } },
        {
          $set: { lastMessage: message.slice(0, 100), lastMessageSender: sender, lastMessageAt: dmMessage.createdAt },
          $inc: { ['unreadCount.' + receiver]: 1 },
          $pull: { deletedBy: { $in: [sender, receiver] } },
        },
      );
    }

    await this.userStatsService?.recordMessage({
      messageId: String(dmMessage._id),
      username: sender,
      scope: 'dm',
      occurredAt: dmMessage.createdAt || new Date(),
      otherUsers: [receiver],
    });
    const awards = duplicate ? [] : (await this.badgesService?.evaluateBadges(sender)) || [];
    this.attachMeta(dmMessage, { __duplicate: duplicate, __awards: awards });
    return dmMessage;
  }

  async getDMConversations(username: string): Promise<any[]> {
    const conversations = await this.dmConversationModel
      .find({
        participants: username,
        deletedBy: { $ne: username },
      })
      .sort({ lastMessageAt: -1 })
      .lean()
      .exec();

    const dates = await this.cutoffs('dm', conversations.map(c => String(c._id)), username);
    // Enrich with other user's profile data
    const enriched = await Promise.all(
      conversations.map(async (conv) => {
        const otherUsername = conv.participants.find((p: string) => p !== username);
        const otherUser = await this.userModel
          .findOne({ username: otherUsername })
          .select('username avatar status bio displayName preferences')
          .lean();

                const { preferences: otherPreferences, ...publicOtherUser } = otherUser || {};
        const otherSocketIds = otherUser ? await this.getUserSocketIds(otherUsername) : [];
        const otherConnected = otherSocketIds.length > 0;
        return {
          ...conv,
          deletedBy: undefined,
          ...(dates.get(String(conv._id)) >= conv.lastMessageAt
            ? { lastMessage: '', lastMessageSender: '', lastMessageAt: null } : {}),
          otherUser: otherUser
            ? {
                ...publicOtherUser,
                status: (otherPreferences?.showOnlineStatus === false || !otherConnected)
                  ? 'offline'
                  : (otherUser.status || 'online'),
              }
            : { username: otherUsername, avatar: null, status: 'offline' },
          unreadCount: conv.unreadCount instanceof Map
            ? (conv.unreadCount.get(username) || 0)
            : (conv.unreadCount?.[username] || 0),
        };
      }),
    );

    return enriched;
  }

  async getDMMessages(
    conversationId: string,
    limit: number = 50,
    skip: number = 0,
    viewer = '',
  ): Promise<DMMessageDocument[]> {
    return await this.dmMessageModel
      .find({ ...await this.visible('dm', conversationId, viewer), conversationId, isDeleted: false })
      .sort({ createdAt: -1 })
      .limit(limit)
      .skip(skip)
      .exec();
  }

  async markDMAsRead(conversationId: string, username: string): Promise<void> {
    // Mark individual messages as read
    await this.dmMessageModel.updateMany(
      { conversationId, receiver: username, readAt: null },
      { readAt: new Date() },
    );

    // Reset unread counter
    const conversation = await this.dmConversationModel.findById(conversationId);
    if (conversation) {
      if (!conversation.unreadCount || typeof conversation.unreadCount.set !== 'function') {
        const oldData = conversation.unreadCount || {};
        conversation.unreadCount = new Map<string, number>();
        for (const [k, v] of Object.entries(oldData)) {
          if (typeof v === 'number') conversation.unreadCount.set(k, v);
        }
      }
      conversation.unreadCount.set(username, 0);
      await conversation.save();
    }
  }

  async markDMMessageDelivered(messageId: string): Promise<void> {
    await this.dmMessageModel.findByIdAndUpdate(messageId, { deliveredAt: new Date() });
  }

  async markPendingDMsAsDelivered(username: string): Promise<DMMessageDocument[]> {
    const now = new Date();
    const messages = await this.dmMessageModel.find({
      receiver: username,
      deliveredAt: null,
      isDeleted: false,
    }).exec();

    if (messages.length > 0) {
      await this.dmMessageModel.updateMany(
        { receiver: username, deliveredAt: null, isDeleted: false },
        { deliveredAt: now },
      );
      // Return with deliveredAt set for notification
      return messages.map(m => { m.deliveredAt = now; return m; });
    }
    return [];
  }

  async clearDMHistory(conversationId: string, username: string, remove: boolean) {
    if (!/^[a-f0-9]{24}$/.test(conversationId) || !username || /[.$]/.test(username)) throw new ForbiddenException();
    const filter = { _id: conversationId, participants: username };
    if (!await this.dmConversationModel.exists(filter)) throw new ForbiddenException();
    const through = await this.clearHistory('dm', conversationId, username);
    await this.dmConversationModel.updateOne({
      ...filter, $or: [{ lastMessageAt: { $lte: through } }, { lastMessageAt: null }],
    }, {
      $set: { ['unreadCount.' + username]: 0 },
      ...(remove ? { $addToSet: { deletedBy: username } } : {}),
    });
    return through;
  }

  async pinDMMessage(messageId: string): Promise<DMMessageDocument | null> {
    return await this.dmMessageModel.findByIdAndUpdate(messageId, { isPinned: true }, { new: true }).exec();
  }

  async unpinDMMessage(messageId: string): Promise<DMMessageDocument | null> {
    return await this.dmMessageModel.findByIdAndUpdate(messageId, { isPinned: false }, { new: true }).exec();
  }

  async reportDMMessage(messageId: string): Promise<DMMessageDocument | null> {
    return await this.dmMessageModel.findByIdAndUpdate(messageId, { isReported: true }, { new: true }).exec();
  }

  async getDMMessageById(messageId: string, viewer?: string): Promise<DMMessageDocument | null> {
    const message = await this.dmMessageModel.findById(messageId).exec();
    if (message && viewer) {
      const range = await this.visible('dm', message.conversationId, viewer);
      if (range.createdAt && message.createdAt <= range.createdAt.$gt) return null;
    }
    return message;
  }

  async changeAppearance(
    kind: 'room' | 'dm', id: string, backgroundId: string,
    actor: { username: string; userId: string }, globalStaff: boolean, roomId?: Types.ObjectId,
  ) {
    const updatedAt = new Date();
    const update = {
      $set: {
        'appearance.backgroundId': backgroundId,
        'appearance.updatedBy': actor.userId,
        'appearance.updatedAt': updatedAt,
      },
      $inc: { 'appearance.revision': 1 },
    };
    // The pre-image gives the actual prior value even for simultaneous writes.
    const options = { returnDocument: 'before' as const, projection: { appearance: 1, participants: 1 } };
    const before = kind === 'dm'
      ? await this.dmConversationModel.findOneAndUpdate(
          { _id: id, participants: { $size: 2, $in: [actor.username] } }, update, options,
        )
      : await this.roomModel.findOneAndUpdate({
          _id: roomId, name: id, isActive: true, bannedUsers: { $ne: actor.username },
          ...(globalStaff ? {} : { $or: [{ createdBy: actor.username }, { moderators: actor.username }] }),
        }, update, options);
    if (!before) return null;

    const previous = before.appearance?.backgroundId ?? 'default';
    const revision = (before.appearance?.revision ?? 0) + 1;
    SecurityLogger.logAppearanceChange({
      kind, id: String(before._id), userId: actor.userId, previous, next: backgroundId, updatedAt, revision,
    });
    if (kind === 'room') {
      // A secondary log failure must not suppress delivery of a committed change.
      await this.logModerationAction('chat_appearance', actor.username, actor.username,
        id, `${previous} → ${backgroundId}`, undefined, 'room', { roomId: String(before._id) })
        .catch(() => undefined); // logModerationAction already reports the error
    }
    return { revision, participants: 'participants' in before ? before.participants : [] };
  }

  async getDMConversationById(conversationId: string): Promise<DMConversationDocument | null> {
    return await this.dmConversationModel.findById(conversationId).exec();
  }

  // Atomic DM reactions: a read-modify-write loses one reaction when both
  // participants react at the same moment (same defect class as QA-02).
  async addDMReaction(messageId: string, emoji: string, username: string): Promise<DMMessageDocument | null> {
    const updated = await this.dmMessageModel
      .findByIdAndUpdate(
        messageId,
        [
          {
            $set: {
              reactions: {
                $cond: [
                  { $in: [emoji, { $ifNull: ['$reactions.emoji', []] }] },
                  {
                    $map: {
                      input: { $ifNull: ['$reactions', []] },
                      as: 'reaction',
                      in: {
                        $cond: [
                          { $eq: ['$$reaction.emoji', emoji] },
                          {
                            emoji: '$$reaction.emoji',
                            users: {
                              $setUnion: [{ $ifNull: ['$$reaction.users', []] }, [username]],
                            },
                          },
                          '$$reaction',
                        ],
                      },
                    },
                  },
                  {
                    $concatArrays: [
                      { $ifNull: ['$reactions', []] },
                      [{ emoji, users: [username] }],
                    ],
                  },
                ],
              },
            },
          },
        ],
        { new: true, updatePipeline: true },
      )
      .exec();
    if (updated) {
      await this.userStatsService?.recordReaction({
        messageId: String(updated._id),
        scope: 'dm',
        senderUsername: updated.sender,
        reactorUsername: username,
        emoji,
      });
      const awards = (await this.badgesService?.evaluateBadges(updated.sender)) || [];
      this.attachMeta(updated, { __awards: awards });
    }
    return updated;
  }

  async removeDMReaction(messageId: string, emoji: string, username: string): Promise<DMMessageDocument | null> {
    return await this.dmMessageModel
      .findByIdAndUpdate(
        messageId,
        [
          {
            $set: {
              reactions: {
                $filter: {
                  input: {
                    $map: {
                      input: { $ifNull: ['$reactions', []] },
                      as: 'reaction',
                      in: {
                        $cond: [
                          { $eq: ['$$reaction.emoji', emoji] },
                          {
                            emoji: '$$reaction.emoji',
                            users: {
                              $filter: {
                                input: { $ifNull: ['$$reaction.users', []] },
                                as: 'reactionUser',
                                cond: { $ne: ['$$reactionUser', username] },
                              },
                            },
                          },
                          '$$reaction',
                        ],
                      },
                    },
                  },
                  as: 'reaction',
                  cond: { $gt: [{ $size: '$$reaction.users' }, 0] },
                },
              },
            },
          },
        ],
        { new: true, updatePipeline: true },
      )
      .exec();
  }

  async softDeleteDMMessage(messageId: string, username: string): Promise<boolean> {
    const msg = await this.dmMessageModel.findById(messageId);
    if (!msg || msg.sender !== username) return false;

    // Using soft delete to keep history if needed or just physical delete based on schema
    // Assuming physical delete for simplicity as requested 'deleteDMMessage' 
    // Or we can set isDeleted=true if schema supports it
    await this.dmMessageModel.findByIdAndDelete(messageId);
    return true;
  }

  async editDMMessage(messageId: string, newMessage: string, username: string): Promise<DMMessageDocument | null> {
    const msg = await this.dmMessageModel.findById(messageId);
    if (!msg || msg.sender !== username) return null;

    msg.message = newMessage;
    msg.isEdited = true;
    msg.editedAt = new Date();
    await msg.save();
    return msg;
  }

  async getUserFullProfile(username: string, viewerUsername?: string): Promise<any> {
    const user = await this.userModel
      .findOne({ username })
      .select('username displayName email avatar coverPhoto bio age country gender status lastSeen globalRole createdAt blockedUsers preferences following')
      .lean();

    if (!user) return null;
    const [followersCount, friendsCount, badgeProfiles] = await Promise.all([
      this.userModel.countDocuments({ following: username }),
      this.friendRequestModel.countDocuments({
        $or: [{ from: username }, { to: username }],
        status: 'accepted',
      }),
      (this.badgesService?.getBadgeProfiles([user.username]) ?? Promise.resolve({} as Record<string, any>)).catch(() => ({} as Record<string, any>)),
    ]);

    return {
      identityType: 'registered',
      isGuest: false,
      username: user.username,
      badgeProfile: badgeProfiles[user.username] || null,
      displayName: user.displayName || user.username,
      avatar: user.avatar,
      coverPhoto: (user as any).coverPhoto,
      bio: user.bio || '',
      age: (user as any).age,
      country: user.country,
      gender: user.gender,
      status: await (async () => {
        if (user.preferences?.showOnlineStatus === false) return 'offline';
        const socketIds = await this.getUserSocketIds(user.username);
        if (!socketIds || socketIds.length === 0) return 'offline';
        return user.status || 'online';
      })(),
      lastSeen: user.preferences?.lastSeenVisibility === 'nobody' ? undefined : user.lastSeen,
      canViewLastSeen: user.preferences?.lastSeenVisibility !== 'nobody',
      globalRole: this.getEffectiveGlobalRole(user.username, user.globalRole),
      createdAt: (user as any).createdAt,
      isFollowing: !!viewerUsername && (user.following || []).includes(viewerUsername),
      followersCount,
      followingCount: (user.following || []).length,
      friendsCount,
    };
  }

  // ==================== FRIEND SYSTEM ====================

  async sendFriendRequest(from: string, to: string): Promise<FriendRequestDocument> {
    // Check if a request already exists in either direction
    const existing = await this.friendRequestModel.findOne({
      $or: [
        { from, to },
        { from: to, to: from },
      ],
    });

    if (existing) {
      if (existing.status === 'accepted') {
        throw new Error('You are already friends.');
      }
      if (existing.status === 'pending' && existing.from === from) {
        throw new Error('Friend request already sent.');
      }
      if (existing.status === 'pending' && existing.from === to) {
        // The other user already sent us a request — auto-accept
        existing.status = 'accepted';
        await existing.save();
        return existing;
      }
      if (existing.status === 'rejected') {
        // Allow re-sending after rejection
        existing.status = 'pending';
        existing.from = from;
        existing.to = to;
        await existing.save();
        return existing;
      }
    }

    return await this.friendRequestModel.create({ from, to, status: 'pending' });
  }

  async respondToFriendRequest(requestId: string, username: string, action: 'accept' | 'reject'): Promise<FriendRequestDocument | null> {
    const request = await this.friendRequestModel.findById(requestId);
    if (!request || request.to !== username) return null;
    request.status = action === 'accept' ? 'accepted' : 'rejected';
    await request.save();
    return request;
  }

  async getFriendRequests(username: string): Promise<any[]> {
    const requests = await this.friendRequestModel
      .find({ to: username, status: 'pending' })
      .sort({ createdAt: -1 })
      .lean();

    // Enrich with sender profile
    return await Promise.all(
      requests.map(async (req) => {
        const user = await this.userModel
          .findOne({ username: req.from })
          .select('username avatar displayName status preferences')
          .lean();
        const { preferences, ...publicUser } = user || {};
        return {
          ...req,
          fromUser: user
            ? {
                ...publicUser,
                                status: await (async () => {
                  if (preferences?.showOnlineStatus === false) return 'offline';
                  const socketIds = await this.getUserSocketIds(user.username);
                  if (!socketIds || socketIds.length === 0) return 'offline';
                  return user.status || 'online';
                })(),
              }
            : { username: req.from },
        };
      }),
    );
  }

  async getFriends(username: string): Promise<any[]> {
    const accepted = await this.friendRequestModel
      .find({
        $or: [{ from: username }, { to: username }],
        status: 'accepted',
      })
      .lean();

    const friendUsernames = accepted.map((r) =>
      r.from === username ? r.to : r.from,
    );

    // Enrich with profile data
    const friends = await Promise.all(
      friendUsernames.map(async (friendName) => {
        const user = await this.userModel
          .findOne({ username: friendName })
          .select('username avatar displayName status bio preferences')
          .lean();
        if (!user) return { username: friendName, avatar: null, status: 'offline' };
        const { preferences, ...publicUser } = user;
        return {
          ...publicUser,
          status: await (async () => {
            if (preferences?.showOnlineStatus === false) return 'offline';
            const socketIds = await this.getUserSocketIds(user.username);
            if (!socketIds || socketIds.length === 0) return 'offline';
            return user.status || 'online';
          })(),
        };
      }),
    );

    return friends;
  }

  async removeFriend(username: string, friendUsername: string): Promise<boolean> {
    const result = await this.friendRequestModel.deleteOne({
      $or: [
        { from: username, to: friendUsername, status: 'accepted' },
        { from: friendUsername, to: username, status: 'accepted' },
      ],
    });
    return result.deletedCount > 0;
  }

  async areFriends(user1: string, user2: string): Promise<boolean> {
    const friendship = await this.friendRequestModel.findOne({
      $or: [
        { from: user1, to: user2, status: 'accepted' },
        { from: user2, to: user1, status: 'accepted' },
      ],
    });
    return !!friendship;
  }

  async getAllRegisteredUsers(): Promise<any[]> {
    const users = await this.userModel.find(
      { isPlatformBanned: { $ne: true } },
      { username: 1, displayName: 1, avatar: 1, gender: 1, country: 1, status: 1, globalRole: 1, bio: 1, preferences: 1 },
    ).lean();
    const enriched = await Promise.all(
      users.map(async ({ preferences, ...user }) => {
        const socketIds = await this.getUserSocketIds(user.username);
        return {
          ...user,
          status: (preferences?.showOnlineStatus === false || socketIds.length === 0)
            ? 'offline'
            : (user.status || 'online'),
        };
      }),
    );
    return enriched;
  }
}
