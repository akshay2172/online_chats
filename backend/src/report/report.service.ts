import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  ProfileReport,
  ProfileReportAction,
  ProfileReportDocument,
  ProfileReportReason,
  ProfileReportStatus,
} from '../schemas/profile-report.schema';
import { User, UserDocument } from '../schemas/user.schema';
import { isOwnerUsername } from '../utils/platform-owner';
import { ModerationLog, ModerationLogDocument } from '../schemas/moderation-log.schema';
import { ModerationHide, ModerationHideDocument } from '../schemas/moderation-hide.schema';
import { RoomBan, RoomBanDocument } from '../schemas/room-ban.schema';
import { NotificationService } from '../notification/notification.service';
import { CHAT_GATEWAY, ChatNotificationGateway } from '../chat/chat-gateway.token';
import { ChatService } from '../chat/chat.service';

const REPORT_REASONS: ProfileReportReason[] = [
  'impersonation',
  'offensive_content',
  'harassment',
  'hate_speech',
  'threats',
  'sexual_content',
  'scam',
  'spam',
  'inappropriate_profile',
  'other',
];
const MESSAGE_REPORT_REASONS: ProfileReportReason[] = [
  'harassment',
  'hate_speech',
  'threats',
  'spam',
  'sexual_content',
  'scam',
  'impersonation',
  'other',
];
const REPORT_STATUSES: ProfileReportStatus[] = [
  'pending',
  'under_review',
  'resolved',
  'dismissed',
  'withdrawn',
];
const MY_REPORT_FILTERS = ['pending', 'under_review', 'resolved', 'rejected', 'dismissed', 'withdrawn'];

@Injectable()
export class ReportService {
  private readonly logger = new Logger(ReportService.name);

  constructor(
    @InjectModel(ProfileReport.name)
    private readonly reportModel: Model<ProfileReportDocument>,
    @InjectModel(User.name)
    private readonly userModel: Model<UserDocument>,
    @InjectModel(ModerationLog.name)
    private readonly moderationLogModel: Model<ModerationLogDocument>,
    @InjectModel(ModerationHide.name)
    private readonly moderationHideModel: Model<ModerationHideDocument>,
    @InjectModel(RoomBan.name)
    private readonly roomBanModel: Model<RoomBanDocument>,
    private readonly notificationService: NotificationService,
    @Inject(CHAT_GATEWAY)
    private readonly chatGateway: ChatNotificationGateway,
    private readonly chatService: ChatService,
  ) {}

  async submitReport(
    reporterUsername: string,
    reportedUsername: string,
    reason: ProfileReportReason,
    details?: string,
  ) {
    if (
      typeof reportedUsername !== 'string' ||
      !/^[a-zA-Z0-9_-]{3,30}$/.test(reportedUsername)
    ) {
      throw new BadRequestException('Enter a valid username to report.');
    }
    if (!REPORT_REASONS.includes(reason)) {
      throw new BadRequestException('Select a valid report reason.');
    }
    if (typeof details !== 'undefined' && typeof details !== 'string') {
      throw new BadRequestException('Report details must be text.');
    }
    if (details && details.length > 2000) {
      throw new BadRequestException('Report details cannot exceed 2000 characters.');
    }
    if (reporterUsername === reportedUsername) {
      throw new BadRequestException('You cannot report your own profile.');
    }

    const [reporter, reportedUser] = await Promise.all([
      this.userModel.findOne({ username: reporterUsername }).select('_id'),
      this.userModel
        .findOne({ username: reportedUsername })
        .select('_id username'),
    ]);
    if (!reporter) throw new UnauthorizedException('Authenticated user was not found.');
    if (!reportedUser) throw new NotFoundException('User not found.');

    if (!await this.chatService.consumeProfileReportSubmission(reporterUsername)) {
      throw new HttpException(
        'You can submit up to 5 profile reports per hour.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const reporterId = reporter._id;
    const reportedId = reportedUser._id;
    const openReport = await this.reportModel.findOne({
      reporterUserId: reporterId,
      reportedUserId: reportedId,
      reportKind: { $ne: 'message' },
      status: { $in: ['pending', 'under_review'] },
    }).sort({ createdAt: -1 });

    if (openReport) {
      return this.appendEvidenceToOpenReport(
        openReport,
        reporterId,
        reportedId,
        reason,
        details?.trim() || undefined,
      );
    }

    const cooldownSince = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const recentClosedReport = await this.reportModel.findOne({
      reporterUserId: reporterId,
      reportedUserId: reportedId,
      reportKind: { $ne: 'message' },
      status: { $in: ['resolved', 'dismissed'] },
      resolvedAt: { $gte: cooldownSince },
    });
    if (recentClosedReport) {
      throw new BadRequestException('You can report this user again 24 hours after the previous report was closed.');
    }

    const openReporterTargetKey = `${reporterId.toString()}:${reportedId.toString()}`;
    try {
      const report = await this.reportModel.create({
        reporterUserId: reporterId,
        reportedUserId: reportedId,
        reporterUsername,
        reportedUsername,
        reason,
        details: details?.trim() || undefined,
        openReporterTargetKey,
      });
      return { success: true, reportId: report._id.toString(), duplicate: false };
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
      const racedReport = await this.reportModel.findOne({
        reporterUserId: reporterId,
        reportedUserId: reportedId,
        reportKind: { $ne: 'message' },
        status: { $in: ['pending', 'under_review'] },
      }).sort({ createdAt: -1 });
      if (!racedReport) throw error;
      return this.appendEvidenceToOpenReport(
        racedReport,
        reporterId,
        reportedId,
        reason,
        details?.trim() || undefined,
      );
    }
  }

  async submitMessageReport(
    reporterUsername: string,
    messageId: string,
    reason: ProfileReportReason,
    details?: string,
  ) {
    if (typeof messageId !== 'string' || !/^[a-f0-9]{24}$/i.test(messageId)) {
      throw new BadRequestException('Enter a valid message to report.');
    }
    if (!MESSAGE_REPORT_REASONS.includes(reason)) {
      throw new BadRequestException('Select a valid report reason.');
    }
    if (typeof details !== 'undefined' && typeof details !== 'string') {
      throw new BadRequestException('Report details must be text.');
    }
    const trimmedDetails = typeof details === 'string' ? details.trim() : '';
    if (trimmedDetails.length > 2000) {
      throw new BadRequestException('Report details cannot exceed 2000 characters.');
    }
    if (reason === 'other' && !trimmedDetails) {
      throw new BadRequestException('Describe the problem when you select Other.');
    }

    const reporter = await this.userModel.findOne({ username: reporterUsername }).select('_id username');
    if (!reporter) throw new UnauthorizedException('Authenticated user was not found.');

    const resolved = await this.resolveReportableMessage(messageId, reporterUsername);
    const reportedUser = await this.userModel.findOne({ username: resolved.sender }).select('_id username');
    if (!reportedUser) throw new NotFoundException('The sender of this message was not found.');

    const reporterId = reporter._id;
    const duplicate = await this.reportModel.findOne({
      reporterUserId: reporterId,
      reportKind: 'message',
      messageId,
      status: { $in: ['pending', 'under_review'] },
    }).sort({ createdAt: -1 }).lean();
    if (duplicate) {
      return {
        success: true,
        reportId: duplicate._id.toString(),
        duplicate: true,
        message: 'You already reported this message. It is still under review.',
      };
    }

    if (!await this.chatService.consumeMessageReportSubmission(reporterUsername)) {
      throw new HttpException(
        'You can submit up to 10 message reports per hour.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const reportData = {
      reporterUserId: reporterId,
      reportedUserId: reportedUser._id,
      reporterUsername,
      reportedUsername: reportedUser.username,
      reason,
      details: trimmedDetails || undefined,
      reportKind: 'message' as const,
      messageId,
      conversationType: resolved.conversationType,
      conversationId: resolved.conversationId,
      roomName: resolved.roomName,
      messagePreview: resolved.preview,
      messageType: resolved.messageType,
      messageCreatedAt: resolved.messageCreatedAt,
      openReporterMessageKey: `${reporterId.toString()}:${messageId}`,
    };

    try {
      const report = await this.reportModel.create(reportData);
      if (resolved.conversationType === 'room') {
        await this.chatService.updateMessage(messageId, { isReported: true });
      } else {
        await this.chatService.reportDMMessage(messageId);
      }
      return { success: true, reportId: report._id.toString(), duplicate: false };
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
      const raced = await this.reportModel.findOne({
        reporterUserId: reporterId,
        reportKind: 'message',
        messageId,
        status: { $in: ['pending', 'under_review'] },
      }).sort({ createdAt: -1 }).lean();
      if (!raced) throw error;
      return {
        success: true,
        reportId: raced._id.toString(),
        duplicate: true,
        message: 'You already reported this message. It is still under review.',
      };
    }
  }

  private async resolveReportableMessage(messageId: string, reporterUsername: string) {
    const roomMessage = await this.chatService.getMessageById(messageId);
    if (roomMessage) {
      const room = await this.chatService.getRoomByName(roomMessage.room);
      if (!room || !room.isActive) throw new NotFoundException('Message not found.');
      if (room.type === 'private' && !room.members?.includes(reporterUsername)) {
        throw new ForbiddenException('You cannot report a message from a private room you cannot access.');
      }
      if (await this.chatService.isUserBanned(room.name, reporterUsername)) {
        throw new ForbiddenException('You cannot report a message in this room.');
      }
      if (roomMessage.isDeleted) throw new BadRequestException('This message is no longer available.');
      if (roomMessage.sender === reporterUsername) {
        throw new BadRequestException('You cannot report your own message.');
      }
      return {
        sender: roomMessage.sender,
        conversationType: 'room' as const,
        conversationId: roomMessage.room,
        roomName: roomMessage.room,
        messageType: roomMessage.messageType || 'text',
        messageCreatedAt: roomMessage.createdAt,
        preview: this.buildMessagePreview(roomMessage),
      };
    }

    const dmMessage = await this.chatService.getDMMessageById(messageId);
    if (dmMessage) {
      const conversation = await this.chatService.getDMConversationById(dmMessage.conversationId);
      if (!conversation || !conversation.participants?.includes(reporterUsername)) {
        throw new ForbiddenException('You cannot report this message.');
      }
      if (dmMessage.isDeleted) throw new BadRequestException('This message is no longer available.');
      if (dmMessage.sender === reporterUsername) {
        throw new BadRequestException('You cannot report your own message.');
      }
      return {
        sender: dmMessage.sender,
        conversationType: 'dm' as const,
        conversationId: String(dmMessage.conversationId),
        roomName: undefined,
        messageType: dmMessage.messageType || 'text',
        messageCreatedAt: dmMessage.createdAt,
        preview: this.buildMessagePreview(dmMessage),
      };
    }

    throw new NotFoundException('Message not found.');
  }

  private buildMessagePreview(message: any): string {
    const type = message.messageType || 'text';
    const raw = typeof message.message === 'string' ? message.message : '';
    if (type === 'text') return raw.slice(0, 500);
    const labels: Record<string, string> = {
      image: '[Image]',
      gif: '[GIF]',
      sticker: '[Sticker]',
      voice: '[Audio]',
      audio: '[Audio]',
      video: '[Video]',
      file: message.fileData?.originalName ? `[File] ${message.fileData.originalName}` : '[File]',
    };
    const label = labels[type] || '[Attachment]';
    const caption = typeof message.caption === 'string' ? message.caption.trim() : '';
    return (caption ? `${label} ${caption}` : label).slice(0, 500);
  }

  async listMyReports(userId: string, status?: string, page = 0) {
    const reporterId = this.getAuthenticatedReporterId(userId);
    if (!Number.isInteger(page) || page < 0) {
      throw new BadRequestException('Invalid complaints page.');
    }
    if (status && !MY_REPORT_FILTERS.includes(status)) {
      throw new BadRequestException('Invalid complaint status filter.');
    }

    const normalizedStatus = status === 'rejected' ? 'dismissed' : status;
    const filters: Record<string, unknown> = {
      reporterUserId: reporterId,
      hiddenFromReporter: { $ne: true },
    };
    if (normalizedStatus) filters.status = normalizedStatus;

    const pageSize = 25;
    const [reports, total] = await Promise.all([
      this.reportModel
        .find(filters)
        .select('reportedUserId reportedUsername reason details additionalEvidence duplicateSubmissions status assignedModerator resolutionAction resolutionNote resolvedBy resolvedAt suspensionExpiresAt withdrawnAt createdAt updatedAt processingToken reportKind messageId conversationType conversationId roomName messagePreview messageType messageCreatedAt')
        .populate('reportedUserId', 'username displayName avatar')
        .sort({ createdAt: -1 })
        .skip(page * pageSize)
        .limit(pageSize)
        .lean(),
      this.reportModel.countDocuments(filters),
    ]);

    return {
      reports: reports.map(report => {
        const { processingToken, ...publicReport } = report;
        return {
          ...publicReport,
          canWithdraw: report.status === 'pending' && !processingToken,
        };
      }),
      total,
      page,
      pageSize,
    };
  }

  async getMyReportDetail(userId: string, reportId: string) {
    const reporterId = this.getAuthenticatedReporterId(userId);
    const objectId = this.getReportObjectId(reportId);
    const report = await this.reportModel
      .findOne({
        _id: objectId,
        reporterUserId: reporterId,
        hiddenFromReporter: { $ne: true },
      })
      .select('reportedUserId reportedUsername reason details additionalEvidence duplicateSubmissions status assignedModerator resolutionAction resolutionNote resolvedBy resolvedAt suspensionExpiresAt withdrawnAt createdAt updatedAt processingToken reportKind messageId conversationType conversationId roomName messagePreview messageType messageCreatedAt')
      .populate('reportedUserId', 'username displayName avatar')
      .lean();
    if (!report) throw new NotFoundException('Complaint not found.');
    const { processingToken, ...publicReport } = report;
    return {
      ...publicReport,
      canWithdraw: report.status === 'pending' && !processingToken,
    };
  }

  async withdrawMyReport(userId: string, reportId: string) {
    const reporterId = this.getAuthenticatedReporterId(userId);
    const objectId = this.getReportObjectId(reportId);
    const withdrawnAt = new Date();
    const report = await this.reportModel.findOneAndUpdate(
      {
        _id: objectId,
        reporterUserId: reporterId,
        hiddenFromReporter: { $ne: true },
        status: 'pending',
        processingToken: { $exists: false },
      },
      {
        $set: { status: 'withdrawn', withdrawnAt },
        $unset: { openReporterTargetKey: 1, openReporterMessageKey: 1 },
      },
      { new: true },
    ).select('status withdrawnAt').lean();

    if (!report) {
      const ownedReport = await this.reportModel
        .findOne({ _id: objectId, reporterUserId: reporterId, hiddenFromReporter: { $ne: true } })
        .select('status processingToken')
        .lean();
      if (!ownedReport) throw new NotFoundException('Complaint not found.');
      if (ownedReport.status !== 'pending') {
        throw new BadRequestException('Only pending complaints can be withdrawn.');
      }
      throw new BadRequestException('This complaint is currently being reviewed and cannot be withdrawn.');
    }

    return { success: true, status: report.status, withdrawnAt: report.withdrawnAt };
  }

  async hideMyReport(userId: string, reportId: string) {
    const reporterId = this.getAuthenticatedReporterId(userId);
    const objectId = this.getReportObjectId(reportId);
    const hiddenAt = new Date();
    const report = await this.reportModel.findOneAndUpdate(
      { _id: objectId, reporterUserId: reporterId, hiddenFromReporter: { $ne: true } },
      { $set: { hiddenFromReporter: true, hiddenAt } },
      { new: true },
    ).select('_id').lean();

    if (!report) {
      const alreadyHidden = await this.reportModel.exists({
        _id: objectId,
        reporterUserId: reporterId,
        hiddenFromReporter: true,
      });
      if (!alreadyHidden) throw new NotFoundException('Complaint not found.');
    }
    return { success: true, hidden: true };
  }

  private getAuthenticatedReporterId(userId: string): Types.ObjectId {
    if (typeof userId !== 'string' || !Types.ObjectId.isValid(userId)) {
      throw new UnauthorizedException('Authenticated user was not found.');
    }
    return new Types.ObjectId(userId);
  }

  private getReportObjectId(reportId: string): Types.ObjectId {
    if (!Types.ObjectId.isValid(reportId)) {
      throw new BadRequestException('Invalid complaint ID.');
    }
    return new Types.ObjectId(reportId);
  }

  async listReports(moderatorUsername: string, status?: string, roomName?: string) {
    await this.requireModerator(moderatorUsername, roomName);
    if (status && !REPORT_STATUSES.includes(status as ProfileReportStatus)) {
      throw new BadRequestException('Invalid report status.');
    }
    const query: { status?: ProfileReportStatus } = status
      ? { status: status as ProfileReportStatus }
      : {};
    return this.reportModel
      .find(query)
      .populate('reporterUserId', 'username displayName avatar')
      .populate(
        'reportedUserId',
        'username displayName avatar bio globalRole createdAt isPlatformBanned platformSuspendedUntil',
      )
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
  }

  async listBannedUsers(moderatorUsername: string, page = 0, search = '', roomName?: string) {
    const actor = await this.requireModerator(moderatorUsername, roomName);
    if (!Number.isInteger(page) || page < 0) {
      throw new BadRequestException('Invalid banned-users page.');
    }

    const platformFilters: Record<string, unknown> = { isPlatformBanned: true };
    const roomBanFilters: Record<string, unknown> = {
      isActive: true,
      $or: [
        { banType: 'permanent' },
        { banType: 'temporary', expiresAt: { $gt: new Date() } },
      ],
    };
    const canViewAllRooms = this.chatService.isOwner(moderatorUsername) ||
      actor.globalRole === 'admin' || actor.globalRole === 'global_mod';
    if (roomName && !canViewAllRooms) roomBanFilters.roomName = roomName;
    const normalizedSearch = typeof search === 'string' ? search.trim().slice(0, 100) : '';
    if (normalizedSearch) {
      const escapedSearch = normalizedSearch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const searchExpression = { $regex: escapedSearch, $options: 'i' };
      platformFilters.$or = [{ username: searchExpression }, { displayName: searchExpression }];
      roomBanFilters.$and = [{ $or: [{ username: searchExpression }, { roomName: searchExpression }] }];
    }

    const pageSize = 25;
    const [users, platformTotal, roomBans, roomBanTotal] = await Promise.all([
      this.userModel
        .find(platformFilters)
        .select('username displayName avatar globalRole createdAt')
        .lean(),
      this.userModel.countDocuments(platformFilters),
      this.roomBanModel.find(roomBanFilters).sort({ createdAt: -1 }).lean(),
      this.roomBanModel.countDocuments(roomBanFilters),
    ]);

    const usernames = users.map(user => user.username);
    const banLogs = usernames.length
      ? await this.moderationLogModel
          .find({ targetUser: { $in: usernames }, action: { $in: ['platform_ban', 'platform_banned'] } })
          .select('targetUser moderator reason createdAt')
          .sort({ createdAt: -1 })
          .lean()
      : [];
    const latestBanByUsername = new Map<string, (typeof banLogs)[number]>();
    for (const log of banLogs) {
      if (!latestBanByUsername.has(log.targetUser)) latestBanByUsername.set(log.targetUser, log);
    }

    const roomUsernames = [...new Set(roomBans.map(ban => ban.username))];
    const roomUsers = roomUsernames.length
      ? await this.userModel.find({ username: { $in: roomUsernames } })
          .select('username displayName avatar globalRole createdAt').lean()
      : [];
    const userByUsername = new Map(roomUsers.map(user => [user.username, user]));
    const combined: Array<Record<string, any>> = [
      ...users.map(user => ({
        ...user,
        recordKind: 'platform' as const,
        ban: latestBanByUsername.get(user.username) || null,
        createdAt: (latestBanByUsername.get(user.username) as any)?.createdAt,
      })),
      ...roomBans.map(ban => {
        const targetType: 'user' | 'guest' = ban.targetType ||
          ((ban.username || '').startsWith('Guest_') ? 'guest' : 'user');
        // Platform-scoped records live in the RoomBan collection with the sentinel
        // room name PLATFORM. Never expose that sentinel as a real room.
        const isPlatformBan = ban.roomName === 'PLATFORM';
        const registeredUser = isPlatformBan ? undefined : userByUsername.get(ban.username);
        const displayName = isPlatformBan
          ? ban.targetUsername || ban.username
          : registeredUser?.displayName || ban.username;
        return {
          _id: ban._id.toString(),
          ...(registeredUser || {}),
          username: ban.username,
          displayName,
          targetType,
          ...(ban.targetId ? { targetId: ban.targetId } : {}),
          recordKind: isPlatformBan ? ('platform' as const) : ('room' as const),
          ...(isPlatformBan ? {} : { roomName: ban.roomName }),
          roomBanId: ban._id.toString(),
          createdAt: (ban as any).createdAt,
          ban: {
            moderator: ban.bannedBy,
            reason: ban.reason,
            createdAt: (ban as any).createdAt,
            expiresAt: ban.expiresAt,
            banType: ban.banType,
          },
        };
      }),
    ];
    combined.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());

    return {
      users: combined.slice(page * pageSize, (page + 1) * pageSize),
      total: platformTotal + roomBanTotal,
      page,
      pageSize,
    };
  }

  async listModerationLogs(moderatorUsername: string, page = 0, search = '', roomName?: string) {
    const actor = await this.requireModerator(moderatorUsername, roomName);
    if (!Number.isInteger(page) || page < 0) throw new BadRequestException('Invalid moderation-log page.');
    const broadAccess = this.chatService.isOwner(moderatorUsername) || actor.globalRole === 'admin';
    const filters: Record<string, unknown> = {};
    if (!broadAccess) filters.moderator = moderatorUsername;
    const normalizedSearch = typeof search === 'string' ? search.trim().slice(0, 100) : '';
    if (normalizedSearch) {
      const escapedSearch = normalizedSearch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const expression = { $regex: escapedSearch, $options: 'i' };
      filters.$or = [
        { action: expression }, { moderator: expression }, { targetUser: expression },
        { targetId: expression }, { targetUsername: expression },
        { roomName: expression }, { reason: expression },
      ];
    }
    const hidden = await this.moderationHideModel.find({ itemType: 'moderation_log', moderator: moderatorUsername }).select('itemId').lean();
    filters._id = { $nin: hidden.map(item => item.itemId) };
    const pageSize = 50;
    const [logs, total] = await Promise.all([
      this.moderationLogModel.find(filters).sort({ createdAt: -1 }).skip(page * pageSize).limit(pageSize).lean(),
      this.moderationLogModel.countDocuments(filters),
    ]);
    return { logs, total, page, pageSize, scope: broadAccess ? 'all' : 'personal' };
  }

  async hideModerationLog(moderatorUsername: string, logId: string, roomName?: string) {
    const actor = await this.requireModerator(moderatorUsername, roomName);
    if (!Types.ObjectId.isValid(logId)) throw new BadRequestException('Invalid moderation log ID.');
    const log = await this.moderationLogModel.findById(logId).select('_id moderator');
    if (!log) throw new NotFoundException('Moderation log not found.');
    const broadAccess = this.chatService.isOwner(moderatorUsername) || actor.globalRole === 'admin';
    if (!broadAccess && log.moderator !== moderatorUsername) {
      throw new NotFoundException('Moderation log not found.');
    }
    await this.moderationHideModel.updateOne(
      { itemType: 'moderation_log', itemId: logId, moderator: moderatorUsername },
      { $setOnInsert: { itemType: 'moderation_log', itemId: logId, moderator: moderatorUsername } },
      { upsert: true },
    );
    return { success: true, hidden: true };
  }

  async hidePreviousReport(moderatorUsername: string, reportId: string, previousReportId: string, roomName?: string) {
    await this.requireModerator(moderatorUsername, roomName);
    if (!Types.ObjectId.isValid(reportId) || !Types.ObjectId.isValid(previousReportId)) {
      throw new BadRequestException('Invalid report ID.');
    }
    const parent = await this.reportModel.findById(reportId).select('reportedUserId');
    const previous = await this.reportModel.findById(previousReportId).select('reportedUserId');
    if (!parent || !previous || parent._id.toString() === previous._id.toString() ||
        parent.reportedUserId.toString() !== previous.reportedUserId.toString()) {
      throw new NotFoundException('Previous report not found.');
    }
    await this.moderationHideModel.updateOne(
      { itemType: 'previous_report', itemId: previousReportId, moderator: moderatorUsername },
      { $setOnInsert: { itemType: 'previous_report', itemId: previousReportId, moderator: moderatorUsername } },
      { upsert: true },
    );
    return { success: true, hidden: true };
  }

  async unbanRoomUser(moderatorUsername: string, roomName: string, targetUsername: string) {
    if (typeof roomName !== 'string' || roomName.trim().length < 3 || roomName.trim().length > 50 || !/^[a-zA-Z0-9\s_-]+$/.test(roomName)) {
      throw new BadRequestException('Enter a valid room name.');
    }
    if (typeof targetUsername !== 'string' || !/^[a-zA-Z0-9_-]{3,30}$/.test(targetUsername)) {
      throw new BadRequestException('Enter a valid username.');
    }
    const room = await this.chatService.getRoomByName(roomName);
    if (!room) throw new NotFoundException('Room not found.');
    await this.requireModerator(moderatorUsername, roomName);
    const permission = await this.chatService.getRoomBans(roomName).then(bans => {
      const ban = bans.find(item => item.username === targetUsername);
      if (!ban) return null;
      return { ban };
    });
    if (!permission) throw new BadRequestException('This user is not currently banned from the room.');
    const [actorWeight, targetWeight] = await Promise.all([
      this.chatService.getUserHierarchyWeight(moderatorUsername, roomName),
      this.chatService.getUserHierarchyWeight(targetUsername, roomName),
    ]);
    const issuerWeight = permission.ban.bannedByWeight ?? await this.chatService.getUserHierarchyWeight(permission.ban.bannedBy, roomName);
    if (actorWeight <= targetWeight || (permission.ban.bannedBy !== moderatorUsername && actorWeight <= issuerWeight)) {
      throw new ForbiddenException('You cannot reverse this room ban.');
    }
    await this.chatService.unbanUserFromRoom(roomName, targetUsername);
    await this.chatService.logModerationAction('room_unban', moderatorUsername, targetUsername, roomName, 'Room ban lifted', permission.ban._id.toString());
    await this.chatGateway.emitRoomEvent(roomName, 'userUnbanned', { username: targetUsername, by: moderatorUsername });
    const notification = await this.notificationService.createUnbannedNotification(targetUsername, roomName, moderatorUsername);
    await this.chatGateway.emitNotificationToUser(targetUsername, notification);
    return { success: true, username: targetUsername, roomName };
  }

  async listSuspendedUsers(moderatorUsername: string, page = 0, search = '', roomName?: string) {
    await this.requireModerator(moderatorUsername, roomName);
    if (!Number.isInteger(page) || page < 0) {
      throw new BadRequestException('Invalid suspended-users page.');
    }

    const filters: Record<string, unknown> = {
      isPlatformBanned: { $ne: true },
      platformSuspendedUntil: { $gt: new Date() },
    };
    const normalizedSearch = typeof search === 'string' ? search.trim().slice(0, 100) : '';
    if (normalizedSearch) {
      const escapedSearch = normalizedSearch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const searchExpression = { $regex: escapedSearch, $options: 'i' };
      filters.$or = [{ username: searchExpression }, { displayName: searchExpression }];
    }

    const pageSize = 25;
    const [users, total] = await Promise.all([
      this.userModel
        .find(filters)
        .select('username displayName avatar globalRole createdAt platformSuspendedUntil')
        .sort({ platformSuspendedUntil: 1 })
        .skip(page * pageSize)
        .limit(pageSize)
        .lean(),
      this.userModel.countDocuments(filters),
    ]);

    const usernames = users.map(user => user.username);
    const suspendLogs = usernames.length
      ? await this.moderationLogModel
          .find({ targetUser: { $in: usernames }, action: { $in: ['platform_suspended', 'platform_suspend'] } })
          .select('targetUser moderator reason createdAt')
          .sort({ createdAt: -1 })
          .lean()
      : [];
    const latestSuspendByUsername = new Map<string, (typeof suspendLogs)[number]>();
    for (const log of suspendLogs) {
      if (!latestSuspendByUsername.has(log.targetUser)) latestSuspendByUsername.set(log.targetUser, log);
    }

    return {
      users: users.map(user => ({
        ...user,
        suspension: latestSuspendByUsername.get(user.username) || null,
      })),
      total,
      page,
      pageSize,
    };
  }

  async liftBan(moderatorUsername: string, targetUsername: string, note?: string, roomName?: string) {
    return this.liftPlatformBlock(moderatorUsername, targetUsername, 'ban', note, roomName);
  }

  async liftSuspension(moderatorUsername: string, targetUsername: string, note?: string, roomName?: string) {
    return this.liftPlatformBlock(moderatorUsername, targetUsername, 'suspend', note, roomName);
  }

  private async liftPlatformBlock(
    moderatorUsername: string,
    targetUsername: string,
    kind: 'ban' | 'suspend',
    note?: string,
    roomName?: string,
  ) {
    await this.requireModerator(moderatorUsername, roomName);
    if (typeof targetUsername !== 'string' || !/^[a-zA-Z0-9_-]{3,30}$/.test(targetUsername)) {
      throw new BadRequestException('Enter a valid username.');
    }
    if (typeof note !== 'undefined' && typeof note !== 'string') {
      throw new BadRequestException('Moderation notes must be text.');
    }
    if (note && note.length > 1000) {
      throw new BadRequestException('Moderation notes cannot exceed 1000 characters.');
    }

    const target = await this.userModel.findOne({ username: targetUsername });
    if (!target) throw new NotFoundException('User not found.');
    const isOwner = isOwnerUsername(moderatorUsername);
    if (isOwnerUsername(target.username)) {
      throw new ForbiddenException('The platform owner cannot be moderated.');
    }
    if (!isOwner && target.globalRole && target.globalRole !== 'user') {
      throw new ForbiddenException('Only the platform owner can moderate staff accounts.');
    }

    if (kind === 'ban') {
      if (!target.isPlatformBanned) {
        throw new BadRequestException('This user is not banned.');
      }
      const result = await this.userModel.updateOne(
        { _id: target._id, isPlatformBanned: true },
        { $set: { isPlatformBanned: false } },
      );
      if (result.matchedCount === 0) {
        throw new BadRequestException('This user is not banned.');
      }
    } else {
      const suspendedUntil = target.platformSuspendedUntil
        ? new Date(target.platformSuspendedUntil)
        : null;
      if (!suspendedUntil || suspendedUntil.getTime() <= Date.now()) {
        throw new BadRequestException('This user is not suspended.');
      }
      const result = await this.userModel.updateOne(
        { _id: target._id, platformSuspendedUntil: { $gt: new Date() } },
        { $unset: { platformSuspendedUntil: 1 } },
      );
      if (result.matchedCount === 0) {
        throw new BadRequestException('This user is not suspended.');
      }
    }

    const reason = note?.trim() || (kind === 'ban' ? 'Platform ban lifted' : 'Platform suspension lifted');
    await this.chatService.logModerationAction(
      kind === 'ban' ? 'platform_unbanned' : 'platform_unsuspended',
      moderatorUsername,
      target.username,
      'PLATFORM',
      reason,
      undefined,
      'platform',
    );

    const notification = await this.notificationService.createPlatformModerationNotification(
      target.username,
      kind === 'ban' ? 'platform_unbanned' : 'platform_unsuspended',
      moderatorUsername,
      note?.trim() || '',
    );
    await this.chatGateway.emitNotificationToUser(target.username, notification);

    return { success: true, username: target.username };
  }

  async liftGuestPlatformBan(
    moderatorUsername: string,
    guestId: string,
    note?: string,
  ) {
    // Platform bans use platform staff permissions only. No room context is
    // passed here, so room-only moderators never receive this privilege.
    await this.requireModerator(moderatorUsername);
    if (typeof guestId !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(guestId)) {
      throw new BadRequestException('Enter a valid guest ID.');
    }
    if (typeof note !== 'undefined' && typeof note !== 'string') {
      throw new BadRequestException('Moderation notes must be text.');
    }
    if (note && note.length > 1000) {
      throw new BadRequestException('Moderation notes cannot exceed 1000 characters.');
    }

    const result = await this.chatService.unbanGuestPlatform(guestId);
    if (!result.found) {
      throw new NotFoundException('Guest platform ban not found.');
    }

    if (result.deactivated > 0) {
      const reason = note?.trim() || 'Platform ban lifted';
      const targetUsername = result.username || `Guest_${guestId.slice(0, 8)}`;
      await this.chatService.logModerationAction(
        'platform_unban',
        moderatorUsername,
        targetUsername,
        'PLATFORM',
        reason,
        result.recordId,
        'platform',
        { targetType: 'guest', targetId: guestId, targetUsername },
      );
    }

    return {
      success: true,
      guestId,
      alreadyLifted: result.deactivated === 0,
    };
  }

  async getReportDetail(moderatorUsername: string, reportId: string, roomName?: string) {
    await this.requireModerator(moderatorUsername, roomName);
    const reportRecord = await this.findReport(reportId);
    const hiddenPrevious = await this.moderationHideModel
      .find({ itemType: 'previous_report', moderator: moderatorUsername })
      .select('itemId').lean();
    const hiddenIds = hiddenPrevious.map(item => item.itemId);
    const previousFilter = {
      reportedUserId: reportRecord.reportedUserId,
      _id: { $ne: reportRecord._id, $nin: hiddenIds },
    };
    const [report, previousReports, previousReportsCount] = await Promise.all([
      this.reportModel
        .findById(reportRecord._id)
        .populate('reporterUserId', 'username displayName avatar')
        .populate(
          'reportedUserId',
          'username displayName avatar bio globalRole createdAt isPlatformBanned platformSuspendedUntil',
        )
        .lean(),
      this.reportModel
        .find(previousFilter)
        .populate('reporterUserId', 'username')
        .sort({ createdAt: -1 })
        .limit(20)
        .lean(),
      this.reportModel.countDocuments(previousFilter),
    ]);
    if (!report) throw new NotFoundException('Report not found.');

    return { report, previousReports, previousReportsCount };
  }

  async markUnderReview(moderatorUsername: string, reportId: string, roomName?: string) {
    await this.requireModerator(moderatorUsername, roomName);
    const report = await this.findReport(reportId);
    if (report.status === 'resolved' || report.status === 'dismissed' || report.status === 'withdrawn') {
      throw new BadRequestException('This report has already been closed.');
    }
    if (report.processingToken) {
      throw new BadRequestException('This report is currently being resolved.');
    }
    const updatedReport = await this.reportModel.findOneAndUpdate(
      { _id: report._id, status: { $in: ['pending', 'under_review'] }, processingToken: { $exists: false } },
      { $set: { status: 'under_review', assignedModerator: moderatorUsername } },
      { new: true },
    );
    if (!updatedReport) throw new BadRequestException('This report has already been updated.');
    return { success: true, status: updatedReport.status };
  }

  async resolveReport(
    moderatorUsername: string,
    reportId: string,
    action: ProfileReportAction,
    options: {
      durationDays?: number;
      note?: string;
      notifyReporter?: boolean;
    } = {},
    roomName?: string,
  ) {
    await this.requireModerator(moderatorUsername, roomName);
    if (!['warn', 'suspend', 'ban', 'dismiss'].includes(action)) {
      throw new BadRequestException('Select a valid moderation action.');
    }
    if (typeof options.note !== 'undefined' && typeof options.note !== 'string') {
      throw new BadRequestException('Moderation notes must be text.');
    }
    if (options.note && options.note.length > 1000) {
      throw new BadRequestException('Moderation notes cannot exceed 1000 characters.');
    }
    if (
      typeof options.notifyReporter !== 'undefined' &&
      typeof options.notifyReporter !== 'boolean'
    ) {
      throw new BadRequestException('notifyReporter must be a boolean.');
    }

    const report = await this.findReport(reportId);
    if (report.status === 'resolved' || report.status === 'dismissed' || report.status === 'withdrawn') {
      throw new BadRequestException('This report has already been closed.');
    }

    const durationDays = report.processingAction === action
      ? report.processingDurationDays ?? options.durationDays
      : options.durationDays;
    if (action === 'suspend') {
      if (
        !Number.isInteger(durationDays) ||
        durationDays! < 1 ||
        durationDays! > 30
      ) {
        throw new BadRequestException('Suspension duration must be from 1 to 30 days.');
      }
    }

    const processingStartedAt = new Date();
    const staleClaimBefore = new Date(processingStartedAt.getTime() - 5 * 60 * 1000);
    const claimToken = new Types.ObjectId().toString();
    const requestedNote = options.note?.trim() || report.details || '';
    const requestedNotifyReporter = options.notifyReporter !== false;
    let actionSideEffectsStarted = false;
    const claimedReport = await this.reportModel.findOneAndUpdate(
      {
        _id: report._id,
        status: { $in: ['pending', 'under_review'] },
        $or: [
          {
            processingToken: { $exists: false },
            processingAction: { $exists: false },
          },
          { processingToken: { $exists: false }, processingAction: action },
          { processingStartedAt: { $lt: staleClaimBefore }, processingAction: action },
        ],
      },
      {
        $set: {
          status: 'under_review',
          assignedModerator: report.assignedModerator || moderatorUsername,
          processingToken: claimToken,
          processingStartedAt,
          processingAction: action,
          processingModerator: report.processingAction === action
            ? report.processingModerator ?? moderatorUsername
            : moderatorUsername,
          processingDurationDays: action === 'suspend' ? durationDays : undefined,
          processingNote: report.processingAction === action
            ? report.processingNote ?? requestedNote
            : requestedNote,
          processingNotifyReporter: report.processingAction === action
            ? report.processingNotifyReporter ?? requestedNotifyReporter
            : requestedNotifyReporter,
          ...(action === 'suspend' && !report.suspensionExpiresAt
            ? {
                suspensionExpiresAt: new Date(
                  processingStartedAt.getTime() + durationDays! * 24 * 60 * 60 * 1000,
                ),
              }
            : {}),
        },
      },
      { new: true },
    );
    if (!claimedReport) {
      const latest = await this.reportModel.findById(report._id).select('status processingAction');
      if (!latest) throw new NotFoundException('Report not found.');
      if (latest.status === 'resolved' || latest.status === 'dismissed') {
        throw new BadRequestException('This report has already been closed.');
      }
      if (latest.processingAction && latest.processingAction !== action) {
        throw new BadRequestException('This report is already being resolved with a different action.');
      }
      throw new BadRequestException('This report is already being processed. Try again shortly.');
    }

    try {
      const target = await this.userModel.findById(claimedReport.reportedUserId);
      if (!target) throw new NotFoundException('Reported user no longer exists.');
      const suspensionExpiresAt = action === 'suspend'
        ? claimedReport.suspensionExpiresAt
        : undefined;
      const actionModerator = claimedReport.processingModerator || moderatorUsername;
      const note = claimedReport.processingNote || '';
      const isOwner = isOwnerUsername(actionModerator);
      if (
        action !== 'dismiss' &&
        isOwnerUsername(target.username)
      ) {
        throw new ForbiddenException('The platform owner cannot be moderated.');
      }
      if (!isOwner && target.globalRole && target.globalRole !== 'user' && action !== 'dismiss') {
        throw new ForbiddenException('Only the platform owner can moderate staff accounts.');
      }
      if (action === 'suspend') {
        actionSideEffectsStarted = true;
        const result = await this.userModel.updateOne(
          { _id: target._id },
          { $set: { platformSuspendedUntil: suspensionExpiresAt, isPlatformBanned: false } },
        );
        if (result.matchedCount === 0) throw new NotFoundException('Reported user no longer exists.');
      } else if (action === 'ban') {
        actionSideEffectsStarted = true;
        const result = await this.userModel.updateOne(
          { _id: target._id },
          { $set: { isPlatformBanned: true, platformBanRef: claimedReport._id.toString() }, $unset: { platformSuspendedUntil: 1 } },
        );
        if (result.matchedCount === 0) throw new NotFoundException('Reported user no longer exists.');
      }

      actionSideEffectsStarted = true;
      const actorRole = await this.chatService.getModerationActorRole(actionModerator, roomName);
      await this.moderationLogModel.updateOne(
        { relatedReportId: claimedReport._id.toString() },
        {
          $setOnInsert: {
            action: this.getLogAction(action),
            moderator: actionModerator,
            targetUser: target.username,
            reason: note || `Resolved profile report ${claimedReport._id.toString()}`,
            relatedReportId: claimedReport._id.toString(),
            actorRole,
            scope: 'report',
          },
        },
        { upsert: true },
      );

      if (action === 'warn' || action === 'suspend' || action === 'ban') {
        const notificationType = action === 'warn'
          ? 'platform_warning'
          : action === 'suspend'
            ? 'platform_suspended'
            : 'platform_banned';
        const notification = await this.notificationService.createPlatformModerationNotification(
          target.username,
          notificationType,
          actionModerator,
          note,
          suspensionExpiresAt,
          `report-action:${claimedReport._id.toString()}`,
        );
        await this.chatGateway.emitNotificationToUser(target.username, notification);
      }

      if (action === 'suspend' || action === 'ban') {
        await this.chatGateway.disconnectUserSockets(target.username);
      }

      const notifyReporter = claimedReport.processingNotifyReporter !== false;
      if (notifyReporter) {
        const reporterNotification = await this.notificationService.createNotification({
          recipientUsername: claimedReport.reporterUsername,
          type: 'report_resolved',
          title: 'Your profile report was reviewed',
          message: `Your report about ${target.username} was ${action === 'dismiss' ? 'dismissed' : 'resolved'}.`,
          data: { reportId: claimedReport._id.toString(), reportedUsername: target.username, action },
          expiresAt: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000),
          dedupeKey: `report-reporter:${claimedReport._id.toString()}`,
        });
        await this.chatGateway.emitNotificationToUser(
          claimedReport.reporterUsername,
          reporterNotification,
        );
      }

      const status: ProfileReportStatus = action === 'dismiss' ? 'dismissed' : 'resolved';
      const resolvedAt = new Date();
      const finalizedReport = await this.reportModel.findOneAndUpdate(
        { _id: claimedReport._id, processingToken: claimToken },
        {
          $set: {
            status,
            resolutionAction: action,
            resolutionNote: note || undefined,
            resolvedBy: actionModerator,
            resolvedAt,
            notifyReporter,
          },
          $unset: {
            processingToken: 1,
            processingStartedAt: 1,
            processingAction: 1,
            processingModerator: 1,
            processingDurationDays: 1,
            processingNote: 1,
            processingNotifyReporter: 1,
            openReporterTargetKey: 1,
            openReporterMessageKey: 1,
          },
        },
        { new: true },
      );
      if (!finalizedReport) {
        throw new BadRequestException('Report processing ownership was lost before completion.');
      }

      return { success: true, status, action, suspensionExpiresAt };
    } catch (error) {
      try {
        await this.reportModel.updateOne(
          { _id: claimedReport._id, processingToken: claimToken },
          actionSideEffectsStarted
            ? { $unset: { processingToken: 1, processingStartedAt: 1 } }
            : {
                $unset: {
                  processingToken: 1,
                  processingStartedAt: 1,
                  processingAction: 1,
                  processingModerator: 1,
                  processingDurationDays: 1,
                  processingNote: 1,
                  processingNotifyReporter: 1,
                },
              },
        );
      } catch (releaseError) {
        this.logger.error(
          `Failed to release report resolution claim ${claimedReport._id.toString()}`,
          releaseError instanceof Error ? releaseError.stack : String(releaseError),
        );
      }
      throw error;
    }
  }

  private async requireModerator(username: string, roomName?: string) {
    const user = await this.userModel.findOne({ username });
    if (!user) throw new UnauthorizedException('Authenticated user was not found.');
    const hierarchyWeight = await this.chatService.getUserHierarchyWeight(username, roomName);
    if (hierarchyWeight < 20) {
      throw new ForbiddenException('Only platform staff and room moderators or owners can access reports.');
    }
    return user;
  }

  private async appendEvidenceToOpenReport(
    report: ProfileReportDocument,
    reporterId: Types.ObjectId,
    reportedId: Types.ObjectId,
    reason: ProfileReportReason,
    details?: string,
  ) {
    if (report.processingToken) {
      throw new BadRequestException('This report is currently being reviewed; try again later.');
    }

    const updatedReport = await this.reportModel.findOneAndUpdate(
      {
        _id: report._id,
        status: { $in: ['pending', 'under_review'] },
        processingToken: { $exists: false },
      },
      {
        $set: {
          openReporterTargetKey: `${reporterId.toString()}:${reportedId.toString()}`,
        },
        $inc: { duplicateSubmissions: 1 },
        $push: {
          additionalEvidence: { reason, details, submittedAt: new Date() },
        },
      },
      { new: true },
    );
    if (!updatedReport) {
      throw new BadRequestException('This report is already being processed or has been closed.');
    }
    return {
      success: true,
      reportId: updatedReport._id.toString(),
      duplicate: true,
    };
  }

  private async findReport(reportId: string) {
    if (!Types.ObjectId.isValid(reportId)) {
      throw new BadRequestException('Invalid report ID.');
    }
    const report = await this.reportModel.findById(reportId);
    if (!report) throw new NotFoundException('Report not found.');
    return report;
  }

  private getLogAction(action: ProfileReportAction): string {
    switch (action) {
      case 'warn':
        return 'platform_warning';
      case 'suspend':
        return 'platform_suspended';
      case 'ban':
        return 'platform_banned';
      case 'dismiss':
        return 'report_dismissed';
    }
  }
}
