// backend/auth/auth.service.ts
import { Injectable, BadRequestException, UnauthorizedException, NotFoundException, ForbiddenException, ConflictException, ServiceUnavailableException, HttpException, Inject, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { User, UserDocument } from '../schemas/user.schema';
import { Message, MessageDocument } from '../schemas/message.schema';
import { Room, RoomDocument } from '../schemas/room.schema';
import { RoomBan, RoomBanDocument } from '../schemas/room-ban.schema';
import { ModerationLog, ModerationLogDocument } from '../schemas/moderation-log.schema';
import { DMConversation, DMConversationDocument } from '../schemas/dm-conversation.schema';
import { DMMessage, DMMessageDocument } from '../schemas/dm-message.schema';
import { FriendRequest, FriendRequestDocument } from '../schemas/friend-request.schema';
import { Notification, NotificationDocument } from '../schemas/notification.schema';
import { Invite, InviteDocument } from '../schemas/invite.schema';
import { Appeal, AppealDocument } from '../schemas/appeal.schema';
import * as bcrypt from 'bcrypt';
import * as jwt from 'jsonwebtoken';
import { createHash, createHmac, randomInt, randomUUID, timingSafeEqual } from 'crypto';
import { RefreshSession, RefreshSessionDocument } from '../schemas/refresh-session.schema';
import { EmailService } from './email.service';
import { RedisService } from '../redis/redis.service';
import { InputSanitizer } from '../utils/input-sanitizer';
import { getOwnerUsername, isOwnerUsername } from '../utils/platform-owner';
import { CHAT_GATEWAY, ChatNotificationGateway } from '../chat/chat-gateway.token';
import {
  assertDevLoginConfiguration,
  getPasswordPolicyError,
  secretsMatch,
} from './auth-security';

@Injectable()
export class AuthService {
  private readonly JWT_SECRET: string;
  private readonly JWT_REFRESH_SECRET: string;
  private readonly ACCESS_TOKEN_EXPIRY = '15m';
  private dummyPasswordHash: string | null = null;



  constructor(
    @InjectModel(User.name) private userModel: Model<UserDocument>,
    @InjectModel(Message.name) private messageModel: Model<MessageDocument>,
    @InjectModel(Room.name) private roomModel: Model<RoomDocument>,
    @InjectModel(RoomBan.name) private roomBanModel: Model<RoomBanDocument>,
    @InjectModel(ModerationLog.name) private moderationLogModel: Model<ModerationLogDocument>,
    @InjectModel(DMConversation.name) private dmConversationModel: Model<DMConversationDocument>,
    @InjectModel(DMMessage.name) private dmMessageModel: Model<DMMessageDocument>,
    @InjectModel(FriendRequest.name) private friendRequestModel: Model<FriendRequestDocument>,
    @InjectModel(Notification.name) private notificationModel: Model<NotificationDocument>,
    @InjectModel(Invite.name) private inviteModel: Model<InviteDocument>,
    @InjectModel(Appeal.name) private appealModel: Model<AppealDocument>,
    @InjectModel(RefreshSession.name) private refreshSessionModel: Model<RefreshSessionDocument>,
    private readonly emailService: EmailService,
    private readonly redisService: RedisService,
    @Optional() @Inject(CHAT_GATEWAY)
    private readonly chatGateway?: ChatNotificationGateway,
  ) {
    const jwtSecret = process.env.JWT_SECRET;
    if (!jwtSecret) {
      throw new Error('JWT_SECRET environment variable is required');
    }

    const jwtRefreshSecret = process.env.JWT_REFRESH_SECRET;
    if (!jwtRefreshSecret) {
      throw new Error('JWT_REFRESH_SECRET environment variable is required');
    }

    if (jwtSecret === jwtRefreshSecret) {
      throw new Error('JWT_SECRET and JWT_REFRESH_SECRET must be different values');
    }
    if (process.env.NODE_ENV === 'production' && !process.env.OTP_SECRET) {
      throw new Error('OTP_SECRET environment variable is required in production');
    }

    this.JWT_SECRET = jwtSecret;
    this.JWT_REFRESH_SECRET = jwtRefreshSecret;
    assertDevLoginConfiguration();
  }

  private escapeRegex(value: string): string {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  // Run a real bcrypt compare for unknown accounts so response timing does not
  // reveal whether the email exists.
  private async dummyPasswordCompare(password: string): Promise<void> {
    try {
      if (!this.dummyPasswordHash) {
        this.dummyPasswordHash = await bcrypt.hash('dummy-password-for-timing-only', 12);
      }
      await bcrypt.compare(String(password ?? ''), this.dummyPasswordHash);
    } catch {
      // Timing equalization only; never fail the login on this step.
    }
  }

  private async disconnectUserSockets(username?: string): Promise<void> {
    if (!username || !this.chatGateway) return;
    try {
      await this.chatGateway.disconnectUserSockets(username);
    } catch {
      // Session revocation already succeeded; a socket disconnect failure must not hide it.
    }
  }

  private otpHashKey(): string {
    if (process.env.OTP_SECRET) return process.env.OTP_SECRET;
    if (process.env.NODE_ENV === 'production') {
      throw new Error('OTP_SECRET environment variable is required in production');
    }
    return this.JWT_SECRET;
  }

  private hashOtp(otp: string): string {
    return createHmac('sha256', this.otpHashKey()).update(otp).digest('hex');
  }

  private otpMatches(storedHash: string, otp: unknown): boolean {
    if (typeof otp !== 'string' || !/^\d{6}$/.test(otp)) return false;
    if (typeof storedHash !== 'string' || !/^[a-f0-9]{64}$/i.test(storedHash)) return false;
    const left = Buffer.from(storedHash, 'hex');
    const right = Buffer.from(this.hashOtp(otp), 'hex');
    return left.length === right.length && timingSafeEqual(left, right);
  }

  private async consumeOtpAtomically(key: string, expectedHash: string): Promise<boolean> {
    const result = await this.redis.eval(
      'local value = redis.call("GET", KEYS[1]); if value == ARGV[1] then redis.call("DEL", KEYS[1]); return 1 else return 0 end',
      { keys: [key], arguments: [expectedHash] },
    );
    return Number(result) === 1;
  }

  private get redis() {
    return this.redisService.getClient();
  }

  async signup(userData: any) {
    const policyError = getPasswordPolicyError(userData.password);
    if (policyError) {
      throw new BadRequestException(policyError);
    }
    const username = typeof userData.username === 'string' ? userData.username.trim() : '';
    const email = typeof userData.email === 'string' ? userData.email.trim().toLowerCase() : '';
    if (username.length < 3 || username.length > 30 || !/^[a-zA-Z0-9_-]+$/.test(username)) {
      throw new BadRequestException('Username must be 3-30 characters and contain only letters, numbers, underscores, or hyphens.');
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new BadRequestException('Enter a valid email address.');
    }
    // The owner username is reserved even when the owner account does not exist yet.
    const ownerUsername = getOwnerUsername();
    if (ownerUsername && username.toLowerCase() === ownerUsername.toLowerCase()) {
      throw new BadRequestException('Username already exists. Please choose a different one.');
    }
    const existingUsername = await this.userModel.findOne({
      username: { $regex: `^${this.escapeRegex(username)}$`, $options: 'i' },
    });
    if (existingUsername) {
      throw new BadRequestException('Username already exists. Please choose a different one.');
    }

    const existingEmail = await this.userModel.findOne({
      email: { $regex: `^${this.escapeRegex(email)}$`, $options: 'i' },
    });
    if (existingEmail) {
      throw new BadRequestException('Email is already registered.');
    }

    const hashedPassword = await this.hashPassword(userData.password);

    const user = new this.userModel({
      username,
      email,
      password: hashedPassword,
      displayName: userData.displayName || username,
      gender: userData.gender,
      country: userData.country,
      bio: userData.bio,
      status: 'offline',
    });

    try {
      await user.save();
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && (error as any).code === 11000) {
        throw new ConflictException('Username or email is already in use.');
      }
      throw error;
    }

    return { 
      message: 'User created successfully.',
      userId: user._id.toString()
    };
  }

  private async verifyCredentials(email: string, password: string) {
    const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const genericError = () => new UnauthorizedException('Invalid email or password');
    const failureKey = `login_failures:${createHash('sha256').update(normalizedEmail).digest('hex')}`;
    const failures = Number((await this.redis.get(failureKey)) || 0);
    if (failures >= 10) {
      throw new HttpException('Too many failed login attempts. Please try again later.', 429);
    }

    const user = await this.userModel.findOne({
      email: { $regex: `^${this.escapeRegex(normalizedEmail)}$`, $options: 'i' },
    });

    if (!user) {
      await this.dummyPasswordCompare(password);
      await this.redis.set(failureKey, String(failures + 1), { EX: 15 * 60 });
      throw genericError();
    }

    const isValid = await this.verifyPassword(password, user.password);
    if (!isValid) {
      await this.redis.set(failureKey, String(failures + 1), { EX: 15 * 60 });
      throw genericError();
    }
    await this.redis.del(failureKey);

    return user;
  }

  // This path must never create a refresh session or issue chat credentials.
  async identifyAppellant(email: string, password: string) {
    const user = await this.verifyCredentials(email, password);
    return user.username;
  }

  async login(email: string, password: string) {
    const user = await this.verifyCredentials(email, password);
    // 🚫 Block globally banned users — Owner is always exempt
    const isOwner = isOwnerUsername(user.username);
    if (!isOwner && user.isPlatformBanned) {
      throw new ForbiddenException('Your account has been permanently banned from this platform.');
    }
    if (
      !isOwner &&
      user.platformSuspendedUntil &&
      user.platformSuspendedUntil.getTime() > Date.now()
    ) {
      throw new ForbiddenException(
        `Your account is suspended until ${user.platformSuspendedUntil.toISOString()}.`,
      );
    }

    const { sessionId, refreshToken } = await this.createRefreshSession(user._id.toString());
    const accessToken = this.generateAccessToken(user._id.toString(), user.username, isOwner, sessionId);

    return {
      userId: user._id.toString(),
      accessToken,
      refreshToken,
      username: user.username,
      email: user.email,
      avatar: user.avatar || null,
      bio: user.bio || '',
      displayName: user.displayName || user.username,
      gender: user.gender || 'other',
      country: user.country || 'Unknown',
      isOwner, // UI-only hint; all real privilege checks are server-side
      isVerified: user.isVerified || false,
    };
  }

  /** 🔧 Developer owner login.
   *  Off by default. It works only when DEV_LOGIN_ENABLED=true is set on the server.
   *  It creates a normal session for the OWNER_ID account, so every privilege check
   *  still runs on the server against the environment variable. */
  async devOwnerLogin(secret?: string) {
    if (process.env.DEV_LOGIN_ENABLED !== 'true') {
      throw new ForbiddenException('Developer login is disabled.');
    }

    const requiredSecret = process.env.DEV_LOGIN_SECRET;
    // A missing secret must never disable verification. Fail closed.
    const minimumLength = process.env.NODE_ENV === 'production' ? 32 : 16;
    if (!requiredSecret || requiredSecret.length < minimumLength) {
      throw new ForbiddenException('Developer login is not configured.');
    }
    if (!secretsMatch(requiredSecret, secret)) {
      throw new UnauthorizedException('Invalid developer login secret.');
    }

    const ownerUsername = getOwnerUsername();
    if (!ownerUsername) {
      throw new BadRequestException('OWNER_ID is not set on the server.');
    }

    const user = await this.userModel.findOne({ username: ownerUsername });
    if (!user) {
      throw new NotFoundException('The owner account was not found.');
    }

    const { sessionId, refreshToken } = await this.createRefreshSession(user._id.toString());
    const accessToken = this.generateAccessToken(user._id.toString(), user.username, true, sessionId);

    console.log(`🔧 Developer owner login for ${user.username} - auth.service.ts`);

    return {
      userId: user._id.toString(),
      accessToken,
      refreshToken,
      username: user.username,
      email: user.email,
      avatar: user.avatar || null,
      bio: user.bio || '',
      displayName: user.displayName || user.username,
      gender: user.gender || 'other',
      country: user.country || 'Unknown',
      isOwner: true,
      isVerified: user.isVerified || false,
    };
  }

  async hashPassword(password: string): Promise<string> {
    const saltRounds = 12; // Increased from default 10
    return bcrypt.hash(password, saltRounds);
  }

  async verifyPassword(password: string, hash: string): Promise<boolean> {
    return bcrypt.compare(password, hash);
  }

  generateAccessToken(userId: string, username: string, isOwner = false, sessionId?: string): string {
    return jwt.sign(
      {
        userId,
        username,
        isOwner, // For frontend badge display only — never trusted server-side
        type: 'access',
        jti: randomUUID(),
        ...(sessionId ? { sid: sessionId } : {}),
        iat: Math.floor(Date.now() / 1000)
      },
      this.JWT_SECRET,
      { expiresIn: this.ACCESS_TOKEN_EXPIRY }
    );
  }

  private get refreshTokenTtlSeconds(): number {
    const configuredDays = Number(process.env.REFRESH_TOKEN_INACTIVITY_DAYS || 7);
    const days = Number.isFinite(configuredDays) && configuredDays >= 1 && configuredDays <= 90
      ? configuredDays
      : 7;
    return Math.floor(days * 24 * 60 * 60);
  }

  private get refreshRotationGraceMs(): number {
    const configuredMs = Number(process.env.REFRESH_TOKEN_ROTATION_GRACE_MS || 30_000);
    return Number.isFinite(configuredMs) && configuredMs >= 0 && configuredMs <= 60_000
      ? configuredMs
      : 30_000;
  }

  private hashRefreshToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private hashesEqual(left?: string, right?: string): boolean {
    if (!left || !right || left.length !== right.length) return false;
    return timingSafeEqual(Buffer.from(left, 'hex'), Buffer.from(right, 'hex'));
  }

  private async createRefreshSession(userId: string): Promise<{ sessionId: string; refreshToken: string; expiresAt: Date }> {
    const sessionId = randomUUID();
    const nowSeconds = Math.floor(Date.now() / 1000);
    const refreshToken = jwt.sign(
      { userId, sid: sessionId, jti: randomUUID(), type: 'refresh', iat: nowSeconds },
      this.JWT_REFRESH_SECRET,
      { expiresIn: this.refreshTokenTtlSeconds },
    );
    const decoded = jwt.decode(refreshToken) as jwt.JwtPayload;
    const expiresAt = new Date((decoded.exp || nowSeconds + this.refreshTokenTtlSeconds) * 1000);
    await this.refreshSessionModel.create({
      userId,
      sessionId,
      tokenHash: this.hashRefreshToken(refreshToken),
      expiresAt,
      lastUsedAt: new Date(),
    });
    return { sessionId, refreshToken, expiresAt };
  }

  verifyAccessToken(token: string): any {
    try {
      return jwt.verify(token, this.JWT_SECRET, { algorithms: ['HS256'] });
    } catch (error) {
      throw new UnauthorizedException('Invalid token');
    }
  }

  async verifyRefreshToken(token: string, userId: string): Promise<boolean> {
    try {
      const decoded = jwt.verify(token, this.JWT_REFRESH_SECRET, { algorithms: ['HS256'] }) as jwt.JwtPayload;
      if (decoded.userId !== userId) return false;
      if (typeof decoded.sid === 'string') {
        const session = await this.refreshSessionModel.findOne({ userId, sessionId: decoded.sid })
          .select('+tokenHash +previousTokenHash').exec();
        const tokenHash = this.hashRefreshToken(token);
        return !!session && (
          this.hashesEqual(tokenHash, session.tokenHash) ||
          (!!session.previousTokenValidUntil && session.previousTokenValidUntil.getTime() >= Date.now() &&
            this.hashesEqual(tokenHash, session.previousTokenHash))
        );
      }
      const user = await this.userModel.findById(userId).select('+refreshToken');
      return !!user?.refreshToken && await bcrypt.compare(token, user.refreshToken);
    } catch (error) {
      return false;
    }
  }

  async revokeRefreshToken(userId: string): Promise<void> {
    const sessions = await this.refreshSessionModel.find({ userId }).select('sessionId').lean().exec();
    if (!this.redis.isOpen) {
      throw new ServiceUnavailableException('Session revocation is temporarily unavailable. Please try again.');
    }
    // Write revocation records first. If this fails, keep the session rows so the
    // caller can retry instead of reporting a logout that never took effect.
    await Promise.all(sessions.map(session =>
      this.redis.set(`session_revoked:${session.sessionId}`, Date.now().toString(), { EX: 15 * 60 }),
    ));
    await Promise.all([
      this.refreshSessionModel.deleteMany({ userId }).exec(),
      this.userModel.findByIdAndUpdate(userId, { $unset: { refreshToken: 1 } }).exec(),
    ]);
  }

  // Refresh access token using refresh token
  async refreshAccessToken(refreshToken: string) {
    try {
      if (!refreshToken) {
        console.warn('⚠️ Refresh attempt with no token - auth.service.ts:182');
        throw new UnauthorizedException('No refresh token provided');
      }

      const decoded = jwt.verify(refreshToken, this.JWT_REFRESH_SECRET, { algorithms: ['HS256'] }) as jwt.JwtPayload & { userId: string; sid?: string };
      const userId = decoded.userId;
      const user = await this.userModel.findById(userId).select('+refreshToken');
      if (!user) throw new UnauthorizedException('Refresh token revoked or invalid');

      // ✅ Check for owner status
      const isOwner = isOwnerUsername(user.username);
      if (!isOwner && user.isPlatformBanned) {
        throw new ForbiddenException('Your account has been permanently banned from this platform.');
      }
      if (
        !isOwner &&
        user.platformSuspendedUntil &&
        user.platformSuspendedUntil.getTime() > Date.now()
      ) {
        throw new ForbiddenException(
          `Your account is suspended until ${user.platformSuspendedUntil.toISOString()}.`,
        );
      }

      let sessionId = decoded.sid;
      let nextRefreshToken: string | undefined;

      // One-time migration for refresh tokens issued before per-session storage.
      if (!sessionId) {
        if (!user.refreshToken || !(await bcrypt.compare(refreshToken, user.refreshToken))) {
          throw new UnauthorizedException('Refresh token revoked or invalid');
        }
        const created = await this.createRefreshSession(userId);
        const migration = await this.userModel.updateOne(
          { _id: userId, refreshToken: user.refreshToken },
          { $unset: { refreshToken: 1 } },
        ).exec();
        if (migration.modifiedCount !== 1) {
          await this.refreshSessionModel.deleteOne({ sessionId: created.sessionId }).exec();
          throw new UnauthorizedException('Refresh token has already been used');
        }
        sessionId = created.sessionId;
        nextRefreshToken = created.refreshToken;
      } else {
        const session = await this.refreshSessionModel.findOne({ userId, sessionId })
          .select('+tokenHash +previousTokenHash').exec();
        if (!session) throw new UnauthorizedException('Refresh session revoked or expired');

        const incomingHash = this.hashRefreshToken(refreshToken);
        if (this.hashesEqual(incomingHash, session.tokenHash)) {
          const nowSeconds = Math.floor(Date.now() / 1000);
          nextRefreshToken = jwt.sign(
            { userId, sid: sessionId, jti: randomUUID(), type: 'refresh', iat: nowSeconds },
            this.JWT_REFRESH_SECRET,
            { expiresIn: this.refreshTokenTtlSeconds },
          );
          const nextPayload = jwt.decode(nextRefreshToken) as jwt.JwtPayload;
          const nextExpiresAt = new Date((nextPayload.exp || nowSeconds + this.refreshTokenTtlSeconds) * 1000);
          const nextHash = this.hashRefreshToken(nextRefreshToken);
          const rotated = await this.refreshSessionModel.findOneAndUpdate(
            { _id: session._id, tokenHash: session.tokenHash },
            { $set: {
              previousTokenHash: incomingHash,
              previousTokenValidUntil: new Date(Date.now() + this.refreshRotationGraceMs),
              tokenHash: nextHash,
              expiresAt: nextExpiresAt,
              lastUsedAt: new Date(),
            } },
            { new: true },
          ).exec();

          if (!rotated) {
            const racedSession = await this.refreshSessionModel.findOne({ userId, sessionId })
              .select('+tokenHash +previousTokenHash').exec();
            if (
              !racedSession ||
              !racedSession.previousTokenValidUntil ||
              racedSession.previousTokenValidUntil.getTime() < Date.now() ||
              !this.hashesEqual(incomingHash, racedSession.previousTokenHash)
            ) {
              if (racedSession) await this.revokeSession(userId, sessionId);
              throw new UnauthorizedException('Refresh token reuse detected');
            }
            // A parallel tab already rotated this cookie. It gets a fresh
            // access token; the winning response sets the shared new cookie.
            sessionId = racedSession.sessionId;
          }
        } else if (
          this.hashesEqual(incomingHash, session.previousTokenHash) &&
          !!session.previousTokenValidUntil &&
          session.previousTokenValidUntil.getTime() >= Date.now()
        ) {
          // Accept only an in-flight duplicate rotation during the short grace.
          nextRefreshToken = undefined;
        } else {
          await this.revokeSession(userId, sessionId);
          throw new UnauthorizedException('Refresh token reuse detected');
        }
      }

      const newAccessToken = this.generateAccessToken(userId, user.username, isOwner, sessionId);

      return {
        accessToken: newAccessToken,
        refreshToken: nextRefreshToken,
        userId,
        username: user.username,
        email: user.email,
        avatar: user.avatar || null,
        bio: user.bio || '',
        displayName: user.displayName || user.username,
        gender: user.gender || 'other',
        country: user.country || 'Unknown',
        isOwner,
        isVerified: user.isVerified || false,
      };
    } catch (error) {
      console.error(
        '❌ refreshAccessToken error:',
        error instanceof Error ? error.message : error,
      );
      if (
        error instanceof UnauthorizedException ||
        error instanceof NotFoundException ||
        error instanceof ForbiddenException ||
        error instanceof ServiceUnavailableException
      ) {
        throw error;
      }
      throw new UnauthorizedException('Invalid refresh token');
    }
  }                                   

  // Logout - revoke refresh token
  async revokeSession(userId: string, sessionId: string): Promise<void> {
    if (!this.redis.isOpen) {
      throw new ServiceUnavailableException('Session revocation is temporarily unavailable. Please try again.');
    }
    await this.redis.set(`session_revoked:${sessionId}`, Date.now().toString(), { EX: 15 * 60 });
    await this.refreshSessionModel.deleteOne({ userId, sessionId }).exec();
  }

  async logout(accessToken?: string, refreshToken?: string): Promise<void> {
    let claims: (jwt.JwtPayload & { userId?: string; sid?: string; type?: string }) | null = null;
    for (const [token, secret] of [[refreshToken, this.JWT_REFRESH_SECRET], [accessToken, this.JWT_SECRET]] as const) {
      if (!token) continue;
      try {
        const verified = jwt.verify(token, secret, { ignoreExpiration: true }) as jwt.JwtPayload & { userId?: string; sid?: string; type?: string };
        if ((secret === this.JWT_SECRET && verified.type === 'access') || (secret === this.JWT_REFRESH_SECRET && verified.type === 'refresh')) {
          claims = verified;
          break;
        }
      } catch {
        // Invalid cookies do not identify a session to revoke.
      }
    }
    if (!claims?.userId) return;
    if (claims.sid) {
      await this.revokeSession(claims.userId, claims.sid);
      const sessionUser = await this.userModel.findById(claims.userId).select('username').lean().catch(() => null);
      await this.disconnectUserSockets((sessionUser as { username?: string } | null)?.username);
      return;
    }
    const user = await this.userModel.findById(claims.userId).select('+refreshToken').exec();
    if (user?.refreshToken && refreshToken && await bcrypt.compare(refreshToken, user.refreshToken)) {
      await this.userModel.findByIdAndUpdate(claims.userId, { $unset: { refreshToken: 1 } }).exec();
    }
  }

  // Change password & invalidate existing sessions
  async changePassword(userId: string, oldPassword: string, newPassword: string): Promise<{ message: string }> {
    const user = await this.userModel.findById(userId);
    if (!user) {
      throw new NotFoundException('User not found');
    }

    const isValid = await this.verifyPassword(oldPassword, user.password);
    if (!isValid) {
      throw new BadRequestException('Incorrect current password');
    }

    const policyError = getPasswordPolicyError(newPassword);
    if (policyError) {
      throw new BadRequestException(policyError);
    }

    const hashedPassword = await this.hashPassword(newPassword);

    // Invalidate sessions before changing the password so an outage cannot leave
    // old access tokens valid after the password update succeeds.
    await this.revokeRefreshToken(userId);
    await this.redis.set(`session_invalidated:${userId}`, Date.now().toString(), { EX: 86400 });
    user.password = hashedPassword;
    await user.save();
    await this.disconnectUserSockets(user.username);

    return { message: 'Password changed successfully. Please log in again with your new password.' };
  }

  async getAccountDetails(userId: string) {
    const user = await this.userModel.findById(userId).select('username displayName email isVerified').exec();
    if (!user) throw new NotFoundException('User not found');
    return {
      username: user.username,
      displayName: user.displayName || user.username,
      email: user.email,
      isVerified: user.isVerified || false,
    };
  }

  async getPrivacySettings(userId: string) {
    const user = await this.userModel.findById(userId).select('preferences blockedUsers').exec();
    if (!user) throw new NotFoundException('User not found');
    const preferences = user.preferences || {};
    return {
      lastSeenVisibility: preferences.lastSeenVisibility || 'everyone',
      showOnlineStatus: preferences.showOnlineStatus !== false,
      dmPrivacy: preferences.dmPrivacy || 'everyone',
      roomInvitePrivacy: preferences.roomInvitePrivacy || 'everyone',
      blockedUsers: user.blockedUsers || [],
    };
  }

  async updatePrivacySettings(
    userId: string,
    updates: {
      lastSeenVisibility?: 'everyone' | 'nobody';
      showOnlineStatus?: boolean;
      dmPrivacy?: 'everyone' | 'friends' | 'nobody';
      roomInvitePrivacy?: 'everyone' | 'friends';
    },
  ) {
    const user = await this.userModel.findById(userId).exec();
    if (!user) throw new NotFoundException('User not found');
    if (updates.lastSeenVisibility !== undefined && !['everyone', 'nobody'].includes(updates.lastSeenVisibility)) {
      throw new BadRequestException('Invalid last-seen visibility setting.');
    }
    if (updates.showOnlineStatus !== undefined && typeof updates.showOnlineStatus !== 'boolean') {
      throw new BadRequestException('Online status setting must be a boolean.');
    }
    if (updates.dmPrivacy !== undefined && !['everyone', 'friends', 'nobody'].includes(updates.dmPrivacy)) {
      throw new BadRequestException('Invalid direct-message privacy setting.');
    }
    if (updates.roomInvitePrivacy !== undefined && !['everyone', 'friends'].includes(updates.roomInvitePrivacy)) {
      throw new BadRequestException('Invalid room-invite privacy setting.');
    }

    user.preferences = { ...(user.preferences || {}), ...updates };
    await user.save();
    return this.getPrivacySettings(userId);
  }

  async getNotificationSettings(userId: string): Promise<{ notificationMode: 'all' | 'mentions_and_dms' | 'nothing' }> {
    const user = await this.userModel.findById(userId).select('preferences').exec();
    if (!user) throw new NotFoundException('User not found');
    return { notificationMode: user.preferences?.notificationMode || 'all' };
  }

  async updateNotificationSettings(
    userId: string,
    updates: { notificationMode?: 'all' | 'mentions_and_dms' | 'nothing' },
  ): Promise<{ notificationMode: 'all' | 'mentions_and_dms' | 'nothing' }> {
    const user = await this.userModel.findById(userId).exec();
    if (!user) throw new NotFoundException('User not found');
    const notificationMode = updates.notificationMode;
    if (!notificationMode || !['all', 'mentions_and_dms', 'nothing'].includes(notificationMode)) {
      throw new BadRequestException('Select a valid notification mode.');
    }

    user.preferences = { ...(user.preferences || {}), notificationMode };
    await user.save();
    return { notificationMode };
  }

  async getLanguageRegionSettings(userId: string) {
    const user = await this.userModel.findById(userId).select('preferences').exec();
    if (!user) throw new NotFoundException('User not found');
    return user.preferences?.languageRegion || {
      language: 'en',
      dateFormat: 'DD/MM/YYYY',
      timeFormat: '12h',
      timeZoneMode: 'automatic',
      manualTimeZone: 'UTC',
    };
  }

  async updateLanguageRegionSettings(
    userId: string,
    updates: {
      language?: 'en' | 'es' | 'fr' | 'de' | 'hi' | 'ar' | 'zh' | 'ja';
      dateFormat?: 'DD/MM/YYYY' | 'MM/DD/YYYY';
      timeFormat?: '12h' | '24h';
      timeZoneMode?: 'automatic' | 'manual';
      manualTimeZone?: string;
    },
  ) {
    const allowedLanguages = ['en', 'es', 'fr', 'de', 'hi', 'ar', 'zh', 'ja'];
    const allowedDateFormats = ['DD/MM/YYYY', 'MM/DD/YYYY'];
    const allowedTimeFormats = ['12h', '24h'];
    const allowedTimeZoneModes = ['automatic', 'manual'];
    if (!updates.language || !allowedLanguages.includes(updates.language)) {
      throw new BadRequestException('Select a supported language.');
    }
    if (!updates.dateFormat || !allowedDateFormats.includes(updates.dateFormat)) {
      throw new BadRequestException('Select a supported date format.');
    }
    if (!updates.timeFormat || !allowedTimeFormats.includes(updates.timeFormat)) {
      throw new BadRequestException('Select a supported time format.');
    }
    if (!updates.timeZoneMode || !allowedTimeZoneModes.includes(updates.timeZoneMode)) {
      throw new BadRequestException('Select automatic or manual time zone mode.');
    }
    if (!updates.manualTimeZone || updates.manualTimeZone.length > 100) {
      throw new BadRequestException('Select a valid time zone.');
    }
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: updates.manualTimeZone });
    } catch (error) {
      if (error instanceof RangeError) throw new BadRequestException('Select a valid time zone.');
      throw error;
    }

    const user = await this.userModel.findById(userId).exec();
    if (!user) throw new NotFoundException('User not found');
    const languageRegion = {
      language: updates.language,
      dateFormat: updates.dateFormat,
      timeFormat: updates.timeFormat,
      timeZoneMode: updates.timeZoneMode,
      manualTimeZone: updates.manualTimeZone,
    };
    user.preferences = { ...(user.preferences || {}), languageRegion };
    await user.save();
    return languageRegion;
  }

  async updateAccount(
    userId: string,
    updates: { displayName?: string; username?: string; email?: string; currentPassword?: string },
  ) {
    const user = await this.userModel.findById(userId).exec();
    if (!user) throw new NotFoundException('User not found');

    const nextDisplayName = updates.displayName === undefined
      ? undefined
      : InputSanitizer.sanitizeText(updates.displayName, 50).trim();
    const nextUsername = updates.username?.trim();
    const nextEmail = updates.email?.trim().toLowerCase();
    if (updates.username !== undefined && !nextUsername) {
      throw new BadRequestException('Username cannot be empty.');
    }
    if (updates.email !== undefined && !nextEmail) {
      throw new BadRequestException('Email address cannot be empty.');
    }

    const usernameChanged = !!nextUsername && nextUsername !== user.username;
    const emailChanged = !!nextEmail && nextEmail.toLowerCase() !== user.email.toLowerCase();

    if (updates.displayName !== undefined) {
      if (!nextDisplayName || nextDisplayName.length > 50) {
        throw new BadRequestException('Display name must be between 1 and 50 characters.');
      }
      user.displayName = nextDisplayName;
    }

    if (usernameChanged || emailChanged) {
      if (!updates.currentPassword || !(await this.verifyPassword(updates.currentPassword, user.password))) {
        throw new BadRequestException('Enter your current password to change your username or email address.');
      }
    }

    if (usernameChanged) {
      if (nextUsername.length < 3 || nextUsername.length > 30 || !/^[a-zA-Z0-9_-]+$/.test(nextUsername)) {
        throw new BadRequestException('Username must be 3-30 characters and contain only letters, numbers, underscores, or hyphens.');
      }
      if (isOwnerUsername(user.username)) {
        throw new ForbiddenException('The configured owner username cannot be changed.');
      }

      const escapedUsername = nextUsername.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const existingUsername = await this.userModel.findOne({
        _id: { $ne: user._id },
        username: { $regex: `^${escapedUsername}$`, $options: 'i' },
      }).exec();
      if (existingUsername) throw new ConflictException('That username is already taken.');
    }

    if (emailChanged) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) {
        throw new BadRequestException('Enter a valid email address.');
      }
      const existingEmail = await this.userModel.findOne({
        _id: { $ne: user._id },
        email: { $regex: `^${nextEmail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' },
      }).exec();
      if (existingEmail) throw new ConflictException('That email address is already registered.');
    }

    if (usernameChanged) {
      await this.renameUsernameReferences(user.username, nextUsername);
      user.username = nextUsername;
    }

    if (emailChanged) {
      user.email = nextEmail;
      user.isVerified = false;
      await this.redis.del([`otp:${userId}`, `otp_cooldown:${userId}`, `otp_attempts:${userId}`]);
    }

    try {
      await user.save();
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 11000) {
        throw new ConflictException('That username or email address is already in use.');
      }
      throw error;
    }

    return {
      username: user.username,
      displayName: user.displayName || user.username,
      email: user.email,
      isVerified: user.isVerified || false,
    };
  }

  async deleteAccount(userId: string, password: string): Promise<{ message: string }> {
    const user = await this.userModel.findById(userId).exec();
    if (!user) throw new NotFoundException('User not found');
    if (!password || !(await this.verifyPassword(password, user.password))) {
      throw new BadRequestException('Incorrect password.');
    }
    if (isOwnerUsername(user.username)) {
      throw new ForbiddenException('The platform owner account cannot be deleted.');
    }

    await this.redis.set(`account_deleted:${userId}`, '1', { EX: 15 * 60 });
    await this.revokeRefreshToken(userId);
    await this.redis.set(`session_invalidated:${userId}`, Date.now().toString(), { EX: 86400 });
    await this.disconnectUserSockets(user.username);
    await this.friendRequestModel.deleteMany({ $or: [{ from: user.username }, { to: user.username }] }).exec();
    await this.notificationModel.deleteMany({ recipientUsername: user.username }).exec();
    await this.userModel.deleteOne({ _id: userId }).exec();

    return { message: 'Your account has been permanently deleted. Existing messages and conversation history have been preserved.' };
  }

  private async replaceArrayUsername(
    model: Model<any>,
    field: string,
    oldUsername: string,
    newUsername: string,
  ): Promise<void> {
    await model.updateMany(
      { [field]: oldUsername },
      { $set: { [`${field}.$[accountUsername]`]: newUsername } },
      { arrayFilters: [{ accountUsername: oldUsername }] },
    ).exec();
  }

  private async renameUsernameReferences(oldUsername: string, newUsername: string): Promise<void> {
    await this.userModel.updateMany(
      { blockedUsers: oldUsername },
      { $set: { 'blockedUsers.$[accountUsername]': newUsername } },
      { arrayFilters: [{ accountUsername: oldUsername }] },
    ).exec();

    const roomArrayFields = ['members', 'moderators', 'bannedUsers', 'mutedUsers'];
    for (const field of roomArrayFields) {
      await this.replaceArrayUsername(this.roomModel, field, oldUsername, newUsername);
    }
    await this.roomModel.updateMany({ createdBy: oldUsername }, { $set: { createdBy: newUsername } }).exec();

    const roomsWithMutes = await this.roomModel.find({
      $or: [
        { [`mutes.${oldUsername}`]: { $exists: true } },
        { 'mutes.mutedBy': oldUsername },
      ],
    }).exec();
    for (const room of roomsWithMutes) {
      const mutes = { ...(room.mutes || {}) };
      if (mutes[oldUsername]) {
        mutes[newUsername] = mutes[oldUsername];
        delete mutes[oldUsername];
      }
      for (const mute of Object.values(mutes)) {
        if (mute.mutedBy === oldUsername) mute.mutedBy = newUsername;
      }
      await this.roomModel.updateOne({ _id: room._id }, { $set: { mutes } }).exec();
    }

    await this.messageModel.updateMany({ sender: oldUsername }, { $set: { sender: newUsername } }).exec();
    await this.messageModel.updateMany(
      { 'replyToMessage.sender': oldUsername },
      { $set: { 'replyToMessage.sender': newUsername } },
    ).exec();
    for (const field of ['mentions', 'readBy']) {
      await this.replaceArrayUsername(this.messageModel, field, oldUsername, newUsername);
    }
    await this.messageModel.updateMany(
      { 'reactions.users': oldUsername },
      { $set: { 'reactions.$[reaction].users.$[accountUsername]': newUsername } },
      { arrayFilters: [{ 'reaction.users': oldUsername }, { accountUsername: oldUsername }] },
    ).exec();

    for (const field of ['participants', 'deletedBy']) {
      await this.replaceArrayUsername(this.dmConversationModel, field, oldUsername, newUsername);
    }
    await this.dmConversationModel.updateMany(
      { lastMessageSender: oldUsername },
      { $set: { lastMessageSender: newUsername } },
    ).exec();
    await this.dmConversationModel.updateMany(
      { [`unreadCount.${oldUsername}`]: { $exists: true } },
      { $rename: { [`unreadCount.${oldUsername}`]: `unreadCount.${newUsername}` } },
    ).exec();

    await this.dmMessageModel.updateMany(
      { $or: [{ sender: oldUsername }, { receiver: oldUsername }] },
      [
        {
          $set: {
            sender: { $cond: [{ $eq: ['$sender', oldUsername] }, newUsername, '$sender'] },
            receiver: { $cond: [{ $eq: ['$receiver', oldUsername] }, newUsername, '$receiver'] },
          },
        },
      ],
    ).exec();
    await this.dmMessageModel.updateMany(
      { 'replyToMessage.sender': oldUsername },
      { $set: { 'replyToMessage.sender': newUsername } },
    ).exec();
    await this.dmMessageModel.updateMany(
      { 'reactions.users': oldUsername },
      { $set: { 'reactions.$[reaction].users.$[accountUsername]': newUsername } },
      { arrayFilters: [{ 'reaction.users': oldUsername }, { accountUsername: oldUsername }] },
    ).exec();

    await this.friendRequestModel.updateMany({ from: oldUsername }, { $set: { from: newUsername } }).exec();
    await this.friendRequestModel.updateMany({ to: oldUsername }, { $set: { to: newUsername } }).exec();
    await this.notificationModel.updateMany(
      { recipientUsername: oldUsername },
      { $set: { recipientUsername: newUsername } },
    ).exec();
    for (const field of ['mentionedBy', 'invitedBy', 'kickedBy', 'bannedBy', 'mutedBy', 'unmutedBy', 'promotedBy']) {
      await this.notificationModel.updateMany(
        { [`data.${field}`]: oldUsername },
        { $set: { [`data.${field}`]: newUsername } },
      ).exec();
    }
    await this.roomBanModel.updateMany({ username: oldUsername }, { $set: { username: newUsername } }).exec();
    await this.roomBanModel.updateMany({ bannedBy: oldUsername }, { $set: { bannedBy: newUsername } }).exec();
    await this.moderationLogModel.updateMany({ moderator: oldUsername }, { $set: { moderator: newUsername } }).exec();
    await this.moderationLogModel.updateMany({ targetUser: oldUsername }, { $set: { targetUser: newUsername } }).exec();
    await this.inviteModel.updateMany({ createdBy: oldUsername }, { $set: { createdBy: newUsername } }).exec();
    await this.replaceArrayUsername(this.inviteModel, 'usedBy', oldUsername, newUsername);
    await this.appealModel.updateMany({ username: oldUsername }, { $set: { username: newUsername } }).exec();
    await this.appealModel.updateMany({ bannedBy: oldUsername }, { $set: { bannedBy: newUsername } }).exec();
    await this.appealModel.updateMany({ reviewedBy: oldUsername }, { $set: { reviewedBy: newUsername } }).exec();
  }

  // --- 📧 EMAIL VERIFICATION (OTP) ---

  async getEmailVerificationStatus(userId: string): Promise<{ isVerified: boolean }> {
    const user = await this.userModel.findById(userId).select('isVerified');
    if (!user) throw new NotFoundException('User not found');
    return { isVerified: user.isVerified || false };
  }

  async requestPasswordReset(email: string): Promise<{ message: string }> {
    const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const emailHash = createHash('sha256').update(normalizedEmail).digest('hex');
    const genericMessage = 'If an account exists for that email, a password reset code has been sent.';
    if (!normalizedEmail) return { message: genericMessage };

    const escapedEmail = normalizedEmail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const user = await this.userModel.findOne({
      email: { $regex: `^${escapedEmail}$`, $options: 'i' },
    });
    const attemptsKey = `password_reset_attempts:${emailHash}`;
    const cooldownKey = `password_reset_cooldown:${emailHash}`;
    const attempts = Number(await this.redis.get(attemptsKey) || 0);
    const cooldown = await this.redis.ttl(cooldownKey);
    if (attempts >= 5 || cooldown > 0) return { message: genericMessage };

    if (attempts === 0) await this.redis.set(attemptsKey, '1', { EX: 3600 });
    else await this.redis.incr(attemptsKey);
    await this.redis.set(cooldownKey, '1', { EX: 60 });

    if (user) {
      const otp = randomInt(100000, 1000000).toString();
      await this.redis.set(`password_reset_otp:${emailHash}`, this.hashOtp(otp), { EX: 600 });
      // Keep the verification-attempt budget across resends so a new code cannot reset it.
      const sent = await this.emailService.sendPasswordResetOtpEmail(user.email, otp);
      if (!sent) await this.redis.del(`password_reset_otp:${emailHash}`);
    }

    return { message: genericMessage };
  }

  async resetPasswordWithOtp(email: string, otp: string, newPassword: string): Promise<{ message: string }> {
    const policyError = getPasswordPolicyError(newPassword);
    if (policyError) {
      throw new BadRequestException(policyError);
    }
    const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const emailHash = createHash('sha256').update(normalizedEmail).digest('hex');
    const otpKey = `password_reset_otp:${emailHash}`;
    const attemptsKey = `password_reset_verify_attempts:${emailHash}`;
    const storedOtp = await this.redis.get(otpKey);
    const attempts = Number(await this.redis.get(attemptsKey) || 0);
    if (!storedOtp || attempts >= 5) {
      await this.redis.del(otpKey);
      throw new BadRequestException('The code is invalid or expired. Request a new code and try again.');
    }
    const storedOtpHash = String(storedOtp);
    if (!this.otpMatches(storedOtpHash, otp)) {
      if (attempts === 0) await this.redis.set(attemptsKey, '1', { EX: 600 });
      else await this.redis.incr(attemptsKey);
      throw new BadRequestException('The code is invalid or expired. Request a new code and try again.');
    }

    const escapedEmail = normalizedEmail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const user = await this.userModel.findOne({
      email: { $regex: `^${escapedEmail}$`, $options: 'i' },
    });
    if (!user) throw new BadRequestException('The code is invalid or expired. Request a new code and try again.');

    const consumed = await this.consumeOtpAtomically(otpKey, storedOtpHash);
    if (!consumed) {
      throw new BadRequestException('The code is invalid or expired. Request a new code and try again.');
    }

    const hashedPassword = await this.hashPassword(newPassword);
    await this.revokeRefreshToken(user._id.toString());
    await this.redis.set(`session_invalidated:${user._id}`, Date.now().toString(), { EX: 86400 });
    user.password = hashedPassword;
    await user.save();
    await this.redis.del([otpKey, attemptsKey, `password_reset_attempts:${emailHash}`, `password_reset_cooldown:${emailHash}`]);
    await this.disconnectUserSockets(user.username);
    return { message: 'Password reset successfully. You can now log in with your new password.' };
  }
  
  async generateAndSendOtp(userId: string): Promise<{ message: string }> {
    const user = await this.userModel.findById(userId);
    if (!user) {
      throw new NotFoundException('User not found');
    }

    if (user.isVerified) {
      throw new BadRequestException('User is already verified');
    }

    // Rate limit OTP generation (max 5 per hour). Increment first so parallel
    // requests cannot all pass the check before the counter changes.
    const attemptsKey = `otp_attempts:${userId}`;
    const attempts = Number(await this.redis.incr(attemptsKey));
    if (attempts === 1) {
      await this.redis.set(attemptsKey, '1', { EX: 3600 });
    }
    if (!Number.isFinite(attempts) || attempts > 5) {
      throw new BadRequestException('Too many OTP requests. Please try again later.');
    }

    // Generate 6 digit OTP with a cryptographically secure generator
    const otp = randomInt(100000, 1000000).toString();

    // Store only a keyed hash of the OTP with 10 minute expiration
    const otpKey = `otp:${userId}`;
    await this.redis.set(otpKey, this.hashOtp(otp), { EX: 600 });
    
    // Store cooldown (1 minute)
    const cooldownKey = `otp_cooldown:${userId}`;
    await this.redis.set(cooldownKey, '1', { EX: 60 });

    // Send email
    const success = await this.emailService.sendOtpEmail(user.email, otp);
    if (!success) {
      await this.redis.del(otpKey);
      throw new BadRequestException('Failed to send email. Please try again later.');
    }

    return { message: 'Verification code sent to your email.' };
  }

  async verifyOtp(userId: string, otp: string): Promise<{ message: string }> {
    const user = await this.userModel.findById(userId);
    if (!user) throw new NotFoundException('User not found');
    if (user.isVerified) throw new BadRequestException('User is already verified');

    const otpKey = `otp:${userId}`;
    const storedOtp = await this.redis.get(otpKey);

    if (!storedOtp) {
      throw new BadRequestException('OTP expired or not requested.');
    }

    // Increment before comparing so parallel guesses cannot all pass the check.
    const verifyAttemptsKey = `otp_verify_attempts:${userId}`;
    const verifyAttempts = Number(await this.redis.incr(verifyAttemptsKey));
    if (verifyAttempts === 1) {
      await this.redis.set(verifyAttemptsKey, '1', { EX: 600 });
    }

    if (!Number.isFinite(verifyAttempts) || verifyAttempts > 5) {
      // Lockout clears the code but keeps the counter until it expires.
      await this.redis.del(otpKey);
      throw new BadRequestException('Too many failed attempts. Please request a new code.');
    }

    const storedOtpHash = String(storedOtp);
    if (!this.otpMatches(storedOtpHash, otp)) {
      throw new BadRequestException('Invalid OTP.');
    }

    // Single-use: consume atomically so two concurrent requests cannot both verify.
    const consumed = await this.consumeOtpAtomically(otpKey, storedOtpHash);
    if (!consumed) {
      throw new BadRequestException('OTP expired or not requested.');
    }

    // Match success!
    user.isVerified = true;
    await user.save();

    // Clean up
    await this.redis.del(verifyAttemptsKey);
    await this.redis.del(`otp_attempts:${userId}`);
    await this.redis.del(`otp_cooldown:${userId}`);

    return { message: 'Email verified successfully.' };
  }

  async resendOtp(userId: string): Promise<{ message: string }> {
    const user = await this.userModel.findById(userId);
    if (!user) throw new NotFoundException('User not found');
    if (user.isVerified) throw new BadRequestException('User is already verified');

    const cooldownKey = `otp_cooldown:${userId}`;
    const ttl = await this.redis.ttl(cooldownKey);
    if (ttl > 0) {
      throw new BadRequestException(`Please wait ${ttl} seconds before requesting another code.`);
    }

    return await this.generateAndSendOtp(userId);
  }
}
