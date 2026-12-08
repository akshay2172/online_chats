import {
  BadRequestException,
  ForbiddenException,
  Injectable,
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
import { ModerationLog, ModerationLogDocument } from '../schemas/moderation-log.schema';
import { NotificationService } from '../notification/notification.service';
import { ChatGateway } from '../chat/chat.gateway';

const REPORT_REASONS: ProfileReportReason[] = [
  'impersonation',
  'offensive_content',
  'harassment',
  'scam',
  'spam',
  'inappropriate_profile',
  'other',
];
const REPORT_STATUSES: ProfileReportStatus[] = [
  'pending',
  'under_review',
  'resolved',
  'dismissed',
];

@Injectable()
export class ReportService {
  constructor(
    @InjectModel(ProfileReport.name)
    private readonly reportModel: Model<ProfileReportDocument>,
    @InjectModel(User.name)
    private readonly userModel: Model<UserDocument>,
    @InjectModel(ModerationLog.name)
    private readonly moderationLogModel: Model<ModerationLogDocument>,
    private readonly notificationService: NotificationService,
    private readonly chatGateway: ChatGateway,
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

    const report = await this.reportModel.create({
      reporterUserId: reporter._id,
      reportedUserId: reportedUser._id,
      reporterUsername,
      reportedUsername,
      reason,
      details: details?.trim() || undefined,
    });

    return { success: true, reportId: report._id.toString() };
  }

  async listReports(moderatorUsername: string, status?: string) {
    await this.requireModerator(moderatorUsername);
    if (status && !REPORT_STATUSES.includes(status as ProfileReportStatus)) {
      throw new BadRequestException('Invalid report status.');
    }
    const query = status ? { status } : {};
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

  async getReportDetail(moderatorUsername: string, reportId: string) {
    await this.requireModerator(moderatorUsername);
    const reportRecord = await this.findReport(reportId);
    const [report, previousReports, previousReportsCount, moderationHistory] = await Promise.all([
      this.reportModel
        .findById(reportRecord._id)
        .populate('reporterUserId', 'username displayName avatar')
        .populate(
          'reportedUserId',
          'username displayName avatar bio globalRole createdAt isPlatformBanned platformSuspendedUntil',
        )
        .lean(),
      this.reportModel
        .find({
          reportedUserId: reportRecord.reportedUserId,
          _id: { $ne: reportRecord._id },
        })
        .populate('reporterUserId', 'username')
        .sort({ createdAt: -1 })
        .limit(20)
        .lean(),
      this.reportModel.countDocuments({
        reportedUserId: reportRecord.reportedUserId,
        _id: { $ne: reportRecord._id },
      }),
      this.moderationLogModel
        .find({ targetUser: reportRecord.reportedUsername })
        .sort({ createdAt: -1 })
        .limit(20)
        .lean(),
    ]);
    if (!report) throw new NotFoundException('Report not found.');

    return { report, previousReports, previousReportsCount, moderationHistory };
  }

  async markUnderReview(moderatorUsername: string, reportId: string) {
    await this.requireModerator(moderatorUsername);
    const report = await this.findReport(reportId);
    if (report.status === 'resolved' || report.status === 'dismissed') {
      throw new BadRequestException('This report has already been closed.');
    }
    report.status = 'under_review';
    report.assignedModerator = moderatorUsername;
    await report.save();
    return { success: true, status: report.status };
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
  ) {
    await this.requireModerator(moderatorUsername);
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
    if (report.status === 'resolved' || report.status === 'dismissed') {
      throw new BadRequestException('This report has already been closed.');
    }

    const target = await this.userModel.findById(report.reportedUserId);
    if (!target) throw new NotFoundException('Reported user no longer exists.');
    const isOwner = !!process.env.OWNER_ID && moderatorUsername === process.env.OWNER_ID;
    if (
      action !== 'dismiss' &&
      process.env.OWNER_ID &&
      target.username === process.env.OWNER_ID
    ) {
      throw new ForbiddenException('The platform owner cannot be moderated.');
    }
    if (!isOwner && target.globalRole && target.globalRole !== 'user' && action !== 'dismiss') {
      throw new ForbiddenException('Only the platform owner can moderate staff accounts.');
    }

    let suspensionExpiresAt: Date | undefined;
    if (action === 'suspend') {
      const durationDays = options.durationDays;
      if (
        !Number.isInteger(durationDays) ||
        durationDays! < 1 ||
        durationDays! > 30
      ) {
        throw new BadRequestException('Suspension duration must be from 1 to 30 days.');
      }
      suspensionExpiresAt = new Date(Date.now() + durationDays! * 24 * 60 * 60 * 1000);
      target.platformSuspendedUntil = suspensionExpiresAt;
      target.isPlatformBanned = false;
      await target.save();
    } else if (action === 'ban') {
      target.isPlatformBanned = true;
      target.platformSuspendedUntil = undefined;
      await target.save();
    }

    const status: ProfileReportStatus = action === 'dismiss' ? 'dismissed' : 'resolved';
    const note = options.note?.trim() || report.details || '';
    report.status = status;
    report.assignedModerator = report.assignedModerator || moderatorUsername;
    report.resolutionAction = action;
    report.resolutionNote = note || undefined;
    report.resolvedBy = moderatorUsername;
    report.resolvedAt = new Date();
    report.suspensionExpiresAt = suspensionExpiresAt;
    report.notifyReporter = options.notifyReporter !== false;
    await report.save();

    await this.moderationLogModel.create({
      action: this.getLogAction(action),
      moderator: moderatorUsername,
      targetUser: target.username,
      reason: note || `Resolved profile report ${report._id.toString()}`,
    });

    if (action === 'warn' || action === 'suspend' || action === 'ban') {
      const notificationType = action === 'warn'
        ? 'platform_warning'
        : action === 'suspend'
          ? 'platform_suspended'
          : 'platform_banned';
      const notification = await this.notificationService.createPlatformModerationNotification(
        target.username,
        notificationType,
        moderatorUsername,
        note,
        suspensionExpiresAt,
      );
      await this.chatGateway.emitNotificationToUser(target.username, notification);
    }

    if (action === 'suspend' || action === 'ban') {
      await this.chatGateway.disconnectUserSockets(target.username);
    }

    if (report.notifyReporter) {
      const reporterNotification = await this.notificationService.createNotification({
        recipientUsername: report.reporterUsername,
        type: 'report_resolved',
        title: 'Your profile report was reviewed',
        message: `Your report about ${target.username} was ${status}.`,
        data: { reportId: report._id.toString(), reportedUsername: target.username, action },
        expiresAt: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000),
      });
      await this.chatGateway.emitNotificationToUser(
        report.reporterUsername,
        reporterNotification,
      );
    }

    return { success: true, status, action, suspensionExpiresAt };
  }

  private async requireModerator(username: string) {
    const user = await this.userModel.findOne({ username });
    if (!user) throw new UnauthorizedException('Authenticated user was not found.');
    const isOwner = !!process.env.OWNER_ID && username === process.env.OWNER_ID;
    if (!isOwner && user.globalRole !== 'admin' && user.globalRole !== 'global_mod') {
      throw new ForbiddenException('Only moderators and admins can access reports.');
    }
    return user;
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
