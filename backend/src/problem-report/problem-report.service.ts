import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { fileTypeFromBuffer } from 'file-type';
import sharp from 'sharp';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import {
  ProblemReport,
  ProblemReportCategory,
  ProblemReportDocument,
  ProblemReportStatus,
  PROBLEM_REPORT_CATEGORIES,
  PROBLEM_REPORT_STATUSES,
} from '../schemas/problem-report.schema';
import { User, UserDocument } from '../schemas/user.schema';
import { NotificationService } from '../notification/notification.service';
import { RedisService } from '../redis/redis.service';

const MAX_ATTACHMENTS = 3;
const MAX_ATTACHMENT_SIZE = 5 * 1024 * 1024;
const ATTACHMENT_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const SUBMISSION_LIMIT_PER_HOUR = 5;
const PAGE_SIZE = 10;
const ADMIN_PAGE_SIZE = 10;

const STATUS_LABELS: Record<ProblemReportStatus, string> = {
  pending: 'Pending',
  under_review: 'Under Review',
  in_progress: 'In Progress',
  resolved: 'Resolved',
  rejected: 'Rejected',
  duplicate: 'Duplicate',
};

const TERMINAL_STATUSES: ProblemReportStatus[] = ['resolved', 'rejected', 'duplicate'];

function cleanText(
  value: unknown,
  field: string,
  options: { max: number; min?: number; required?: boolean },
): string | undefined {
  if (value === undefined || value === null) {
    if (options.required) throw new BadRequestException(`${field} is required.`);
    return undefined;
  }
  if (typeof value !== 'string') {
    throw new BadRequestException(`${field} must be text.`);
  }
  const cleaned = value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim();
  const min = options.min ?? (options.required ? 1 : 0);
  if (!cleaned.length) {
    if (options.required) throw new BadRequestException(`${field} is required.`);
    return undefined;
  }
  if (cleaned.length < min) {
    throw new BadRequestException(`${field} must be at least ${min} characters.`);
  }
  if (cleaned.length > options.max) {
    throw new BadRequestException(`${field} cannot exceed ${options.max} characters.`);
  }
  return cleaned;
}

function todayStamp(date: Date) {
  return date.toISOString().slice(0, 10).replace(/-/g, '');
}

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

@Injectable()
export class ProblemReportService {
  private readonly logger = new Logger(ProblemReportService.name);

  constructor(
    @InjectModel(ProblemReport.name)
    private readonly reportModel: Model<ProblemReportDocument>,
    @InjectModel(User.name)
    private readonly userModel: Model<UserDocument>,
    private readonly notificationService: NotificationService,
    private readonly redisService: RedisService,
  ) {}

  private get uploadDir() {
    return path.join(process.cwd(), 'private-uploads', 'problem-reports');
  }

  private async consumeSubmissionLimit(username: string): Promise<boolean> {
    const hourBucket = Math.floor(Date.now() / (60 * 60 * 1000));
    const key = `problem-report:limit:${username}:${hourBucket}`;
    const count = await this.redisService.getClient().eval(
      'local count = redis.call("INCR", KEYS[1]); if count == 1 then redis.call("EXPIRE", KEYS[1], ARGV[1]); end; return count',
      { keys: [key], arguments: ['3601'] },
    );
    return Number(count) <= SUBMISSION_LIMIT_PER_HOUR;
  }

  async requirePlatformAdmin(actor: { username?: string; isOwner?: boolean; userId?: string }) {
    if (!actor?.username) throw new UnauthorizedException('Authenticated user was not found.');
    if (actor.isOwner || (process.env.OWNER_ID && actor.username === process.env.OWNER_ID)) {
      return { username: actor.username, isOwner: true };
    }
    const user = await this.userModel.findOne({ username: actor.username }).select('username globalRole').lean();
    if (!user) throw new UnauthorizedException('Authenticated user was not found.');
    if (user.globalRole !== 'admin') {
      throw new ForbiddenException('Only platform administrators can manage problem reports.');
    }
    return { username: actor.username, isOwner: false };
  }

  private async findForUser(reportIdOrId: string, userId: string): Promise<ProblemReportDocument> {
    if (typeof reportIdOrId !== 'string' || !reportIdOrId.trim()) {
      throw new NotFoundException('Problem report not found.');
    }
    const key = reportIdOrId.trim();
    const query: any = { reporterId: new Types.ObjectId(userId) };
    if (/^[a-f0-9]{24}$/i.test(key)) {
      query.$or = [{ _id: key }, { reportId: key.toUpperCase() }];
    } else {
      query.reportId = key.toUpperCase();
    }
    const report = await this.reportModel.findOne(query);
    if (!report) throw new NotFoundException('Problem report not found.');
    return report;
  }

  private async findAsAdmin(reportIdOrId: string): Promise<ProblemReportDocument> {
    if (typeof reportIdOrId !== 'string' || !reportIdOrId.trim()) {
      throw new NotFoundException('Problem report not found.');
    }
    const key = reportIdOrId.trim();
    const query: any = /^[a-f0-9]{24}$/i.test(key)
      ? { $or: [{ _id: key }, { reportId: key.toUpperCase() }] }
      : { reportId: key.toUpperCase() };
    const report = await this.reportModel.findOne(query);
    if (!report) throw new NotFoundException('Problem report not found.');
    return report;
  }

  private publicAttachment(report: ProblemReportDocument, attachment: any) {
    return {
      fileId: attachment.fileId,
      filename: attachment.filename,
      mimetype: attachment.mimetype,
      size: attachment.size,
      uploadedAt: attachment.uploadedAt,
      url: `/api/problem-reports/${encodeURIComponent(report.reportId)}/attachments/${attachment.fileId}`,
    };
  }

  private toPublicSummary(report: ProblemReportDocument) {
    return {
      id: report._id.toString(),
      reportId: report.reportId,
      title: report.title,
      category: report.category,
      status: report.status,
      createdAt: report.createdAt,
      updatedAt: report.updatedAt,
      resolvedAt: report.resolvedAt,
      publicResponse: report.publicResponse,
    };
  }

  private toPublicDetail(report: ProblemReportDocument) {
    const publicTimeline = (report.history || [])
      .filter(entry => entry.action === 'status_changed' || entry.action === 'public_response')
      .map(entry => ({
        action: entry.action,
        fromStatus: entry.fromStatus,
        toStatus: entry.toStatus,
        publicResponse: entry.publicResponse,
        at: entry.at,
      }));
    return {
      ...this.toPublicSummary(report),
      description: report.description,
      stepsToReproduce: report.stepsToReproduce,
      expectedBehaviour: report.expectedBehaviour,
      actualBehaviour: report.actualBehaviour,
      attachments: (report.attachments || []).map(a => this.publicAttachment(report, a)),
      diagnostics: report.diagnostics || {},
      publicResponses: report.publicResponses || [],
      duplicateOf: report.duplicateOf,
      timeline: publicTimeline,
    };
  }

  private toAdminSummary(report: ProblemReportDocument) {
    return {
      ...this.toPublicSummary(report),
      reporterUsername: report.reporterUsername,
      assignedTo: report.assignedTo,
      duplicateOf: report.duplicateOf,
    };
  }

  private async toAdminDetail(report: ProblemReportDocument) {
    let reporter: any = null;
    try {
      const user = await this.userModel
        .findById(report.reporterId)
        .select('username displayName email avatar globalRole createdAt')
        .lean();
      if (user) {
        reporter = {
          username: user.username,
          displayName: user.displayName,
          email: user.email,
          avatar: user.avatar,
          globalRole: user.globalRole,
          createdAt: (user as any).createdAt,
        };
      }
    } catch (error) {
      this.logger.warn(`Reporter lookup failed for ${report.reportId}: ${(error as Error).message}`);
    }
    return {
      ...this.toPublicDetail(report),
      reporterUsername: report.reporterUsername,
      reporter,
      assignedTo: report.assignedTo,
      internalNotes: report.internalNotes || [],
      history: report.history || [],
    };
  }

  async submitReport(
    actor: { userId?: string; username?: string },
    body: Record<string, any>,
    files: Express.Multer.File[] = [],
  ) {
    if (!actor?.username || !actor?.userId) {
      throw new UnauthorizedException('Authenticated user was not found.');
    }
    const payload = body || {};
    const categoryRaw = typeof payload.category === 'string' ? payload.category.trim() : '';
    if (!PROBLEM_REPORT_CATEGORIES.includes(categoryRaw as ProblemReportCategory)) {
      throw new BadRequestException('Select a valid problem category.');
    }
    const category = categoryRaw as ProblemReportCategory;
    const title = cleanText(payload.title, 'Title', { max: 150, min: 3, required: true })!;
    const description = cleanText(payload.description, 'Description', { max: 5000, min: 5, required: true })!;
    const stepsToReproduce = cleanText(payload.stepsToReproduce, 'Steps to reproduce', { max: 5000 });
    const expectedBehaviour = cleanText(payload.expectedBehaviour, 'Expected behaviour', { max: 3000 });
    const actualBehaviour = cleanText(payload.actualBehaviour, 'Actual behaviour', { max: 3000 });

    // Diagnostic data is collected with disclosure. Never accept credentials or
    // free-form unknown fields; only the allowlisted non-sensitive values are kept.
    let diagnosticsInput: any = {};
    if (typeof payload.diagnostics === 'string' && payload.diagnostics.trim()) {
      try {
        diagnosticsInput = JSON.parse(payload.diagnostics);
      } catch {
        throw new BadRequestException('Diagnostic information is not valid.');
      }
    } else if (payload.diagnostics && typeof payload.diagnostics === 'object' && !Array.isArray(payload.diagnostics)) {
      diagnosticsInput = payload.diagnostics;
    }
    if (!diagnosticsInput || typeof diagnosticsInput !== 'object' || Array.isArray(diagnosticsInput)) {
      throw new BadRequestException('Diagnostic information is not valid.');
    }
    const pickDiag = (key: string, max = 120) => {
      const value = diagnosticsInput[key];
      if (typeof value !== 'string') return undefined;
      const cleaned = value.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, max);
      return cleaned || undefined;
    };
    const deviceType = pickDiag('deviceType', 20);
    const diagnostics = {
      browser: pickDiag('browser'),
      browserVersion: pickDiag('browserVersion', 40),
      os: pickDiag('os'),
      deviceType: ['desktop', 'mobile', 'tablet'].includes(deviceType || '') ? deviceType : 'unknown',
      appVersion: pickDiag('appVersion', 40),
      currentPage: pickDiag('currentPage', 300),
      submittedAt: new Date(),
    };

    if (!Array.isArray(files)) files = [];
    if (files.length > MAX_ATTACHMENTS) {
      throw new BadRequestException(`Attach no more than ${MAX_ATTACHMENTS} screenshots.`);
    }

    const user = await this.userModel.findOne({ username: actor.username }).select('_id username').lean();
    if (!user) throw new UnauthorizedException('Authenticated user was not found.');

    const prepared: Array<{
      file: Express.Multer.File;
      mimetype: string;
      ext: string;
      storedName: string;
      filename: string;
      fileId: string;
    }> = [];
    for (const file of files) {
      if (!file || !Buffer.isBuffer(file.buffer) || !file.buffer.length) {
        throw new BadRequestException('One of the screenshots is empty or invalid.');
      }
      if (file.size > MAX_ATTACHMENT_SIZE || file.buffer.length > MAX_ATTACHMENT_SIZE) {
        throw new BadRequestException('Each screenshot must be 5 MB or smaller.');
      }
      const detected = await fileTypeFromBuffer(file.buffer);
      if (!detected || !ATTACHMENT_MIME_TYPES.has(detected.mime)) {
        throw new BadRequestException('Screenshots must be JPEG, PNG, GIF, or WebP images.');
      }
      try {
        const metadata = await sharp(file.buffer, { animated: false }).metadata();
        if (!metadata.width || !metadata.height || metadata.width > 8000 || metadata.height > 8000) {
          throw new Error('Invalid dimensions');
        }
      } catch {
        throw new BadRequestException('One of the screenshots is damaged or not a valid image.');
      }
      const safeBase = path
        .basename(String(file.originalname || 'screenshot'))
        .replace(/[\u0000-\u001F\u007F/\\:*?"<>|]/g, '_')
        .slice(0, 100) || 'screenshot';
      const baseName = safeBase.replace(/\.[^.]+$/, '') || 'screenshot';
      prepared.push({
        file,
        mimetype: detected.mime,
        ext: detected.ext,
        storedName: `${crypto.randomBytes(16).toString('hex')}.${detected.ext}`,
        filename: `${baseName}.${detected.ext}`,
        fileId: crypto.randomBytes(9).toString('hex'),
      });
    }

    let allowed = false;
    try {
      allowed = await this.consumeSubmissionLimit(actor.username);
    } catch (error) {
      this.logger.error(`Problem report rate limit check failed: ${(error as Error).message}`);
      throw new HttpException('Could not submit the report right now. Please try again.', HttpStatus.SERVICE_UNAVAILABLE);
    }
    if (!allowed) {
      throw new HttpException(
        `You can submit up to ${SUBMISSION_LIMIT_PER_HOUR} problem reports per hour.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const writtenPaths: string[] = [];
    const attachments = [];
    if (prepared.length) {
      try {
        await fs.promises.mkdir(this.uploadDir, { recursive: true });
        for (const item of prepared) {
          const target = path.join(this.uploadDir, item.storedName);
          await fs.promises.writeFile(target, item.file.buffer, { mode: 0o600 });
          writtenPaths.push(target);
          attachments.push({
            fileId: item.fileId,
            filename: item.filename,
            storedName: item.storedName,
            mimetype: item.mimetype,
            size: item.file.size,
            uploadedAt: new Date(),
          });
        }
      } catch (error) {
        await Promise.allSettled(writtenPaths.map(p => fs.promises.unlink(p)));
        this.logger.error(`Problem report attachment save failed: ${(error as Error).message}`);
        throw new HttpException('Could not save the screenshots. Please try again.', HttpStatus.SERVICE_UNAVAILABLE);
      }
    }

    try {
      let created: ProblemReportDocument | null = null;
      for (let attempt = 0; attempt < 5 && !created; attempt += 1) {
        const reportId = `PR-${todayStamp(new Date())}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
        try {
          created = await this.reportModel.create({
            reportId,
            reporterId: user._id,
            reporterUsername: actor.username,
            category,
            title,
            description,
            stepsToReproduce,
            expectedBehaviour,
            actualBehaviour,
            attachments,
            diagnostics,
            status: 'pending',
            internalNotes: [],
            publicResponses: [],
            history: [{
              action: 'submitted',
              actor: actor.username,
              toStatus: 'pending',
              at: new Date(),
            }],
          });
        } catch (error) {
          if ((error as { code?: number }).code === 11000 && attempt < 4) continue;
          throw error;
        }
      }
      if (!created) throw new Error('Could not generate a unique report ID.');

      try {
        await this.notificationService.createNotification({
          recipientUsername: actor.username,
          type: 'problem_report_update',
          title: 'Problem report received',
          message: `We received your problem report ${created.reportId}: "${title}".`,
          data: { reportId: created.reportId },
          dedupeKey: `problem-report:${created.reportId}:received`,
        });
      } catch (error) {
        this.logger.warn(`Problem report receipt notification failed: ${(error as Error).message}`);
      }

      return {
        success: true,
        id: created._id.toString(),
        report: this.toPublicDetail(created),
      };
    } catch (error) {
      await Promise.allSettled(writtenPaths.map(p => fs.promises.unlink(p)));
      if (error instanceof HttpException) throw error;
      this.logger.error(`Problem report save failed: ${(error as Error).message}`);
      throw new HttpException('Could not save the report right now. Please try again.', HttpStatus.SERVICE_UNAVAILABLE);
    }
  }

  async listMyReports(userId: string, pageRaw?: string, statusRaw?: string) {
    const page = Number.isFinite(Number(pageRaw)) ? Math.max(0, Math.floor(Number(pageRaw))) : 0;
    const status = typeof statusRaw === 'string' && statusRaw.trim() ? statusRaw.trim() : undefined;
    if (status && !PROBLEM_REPORT_STATUSES.includes(status as ProblemReportStatus)) {
      throw new BadRequestException('Select a valid report status.');
    }
    const query: any = { reporterId: new Types.ObjectId(userId) };
    if (status) query.status = status;
    const [reports, total] = await Promise.all([
      this.reportModel.find(query).sort({ createdAt: -1 }).skip(page * PAGE_SIZE).limit(PAGE_SIZE).lean(),
      this.reportModel.countDocuments(query),
    ]);
    return {
      reports: reports.map(report => this.toPublicSummary(report as any)),
      total,
      page,
      pageSize: PAGE_SIZE,
    };
  }

  async getMyReport(userId: string, id: string) {
    const report = await this.findForUser(id, userId);
    return this.toPublicDetail(report);
  }

  async getAttachment(
    actor: { userId?: string; username?: string; isOwner?: boolean },
    reportIdOrId: string,
    fileId: string,
  ) {
    if (!actor?.userId || !actor?.username) {
      throw new UnauthorizedException('Authenticated user was not found.');
    }
    const key = String(reportIdOrId || '').trim();
    const query: any = /^[a-f0-9]{24}$/i.test(key)
      ? { $or: [{ _id: key }, { reportId: key.toUpperCase() }] }
      : { reportId: key.toUpperCase() };
    let report = await this.reportModel.findOne(query);
    if (!report) throw new NotFoundException('Attachment not found.');
    const isOwnerOfReport = report.reporterId.toString() === String(actor.userId);
    if (!isOwnerOfReport) {
      try {
        await this.requirePlatformAdmin(actor);
      } catch {
        // Do not reveal that another user's report exists.
        throw new NotFoundException('Attachment not found.');
      }
    }
    const attachment = (report.attachments || []).find(a => a.fileId === fileId);
    if (!attachment) throw new NotFoundException('Attachment not found.');
    const safeName = path.basename(attachment.storedName || '');
    const fullPath = path.join(this.uploadDir, safeName);
    if (!safeName || !fullPath.startsWith(this.uploadDir)) {
      throw new NotFoundException('Attachment not found.');
    }
    try {
      const buffer = await fs.promises.readFile(fullPath);
      return { buffer, mimetype: attachment.mimetype, filename: attachment.filename };
    } catch {
      throw new NotFoundException('Attachment file is no longer available.');
    }
  }

  async adminList(queryParams: Record<string, any>) {
    const page = Number.isFinite(Number(queryParams.page)) ? Math.max(0, Math.floor(Number(queryParams.page))) : 0;
    const query: any = {};

    if (typeof queryParams.status === 'string' && queryParams.status.trim()) {
      if (!PROBLEM_REPORT_STATUSES.includes(queryParams.status.trim() as ProblemReportStatus)) {
        throw new BadRequestException('Select a valid report status.');
      }
      query.status = queryParams.status.trim();
    }
    if (typeof queryParams.category === 'string' && queryParams.category.trim()) {
      if (!PROBLEM_REPORT_CATEGORIES.includes(queryParams.category.trim() as ProblemReportCategory)) {
        throw new BadRequestException('Select a valid problem category.');
      }
      query.category = queryParams.category.trim();
    }
    if (queryParams.q !== undefined) {
      if (typeof queryParams.q !== 'string') throw new BadRequestException('Search text must be text.');
      const q = queryParams.q.trim().slice(0, 100);
      if (q) {
        const regex = new RegExp(escapeRegex(q), 'i');
        query.$or = [{ reportId: regex }, { title: regex }];
      }
    }
    for (const key of ['from', 'to']) {
      if (queryParams[key] !== undefined && queryParams[key] !== '') {
        if (typeof queryParams[key] !== 'string') throw new BadRequestException('Date filters must be dates.');
        const value = queryParams[key].trim();
        const parsed = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00.000Z` : value);
        if (Number.isNaN(parsed.getTime())) throw new BadRequestException('Date filters must be valid dates.');
        if (key === 'from') {
          query.createdAt = { ...(query.createdAt || {}), $gte: parsed };
        } else {
          const end = /^\d{4}-\d{2}-\d{2}$/.test(value)
            ? new Date(parsed.getTime() + 24 * 60 * 60 * 1000 - 1)
            : parsed;
          query.createdAt = { ...(query.createdAt || {}), $lte: end };
        }
      }
    }
    const sortOrder = queryParams.sort === 'oldest' ? 1 : -1;
    const [reports, total] = await Promise.all([
      this.reportModel.find(query).sort({ createdAt: sortOrder }).skip(page * ADMIN_PAGE_SIZE).limit(ADMIN_PAGE_SIZE).lean(),
      this.reportModel.countDocuments(query),
    ]);
    return {
      reports: reports.map(report => this.toAdminSummary(report as any)),
      total,
      page,
      pageSize: ADMIN_PAGE_SIZE,
    };
  }

  async adminDetail(id: string) {
    const report = await this.findAsAdmin(id);
    return this.toAdminDetail(report);
  }

  async adminUpdate(
    actor: { username?: string; isOwner?: boolean; userId?: string },
    id: string,
    body: Record<string, any>,
  ) {
    const admin = await this.requirePlatformAdmin(actor);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new BadRequestException('Report update data is not valid.');
    }
    const allowedKeys = ['status', 'assignedTo', 'internalNote', 'publicResponse', 'duplicateOf'];
    const unknownKeys = Object.keys(body).filter(key => !allowedKeys.includes(key));
    if (unknownKeys.length) {
      throw new BadRequestException('Only report status, assignment, notes, responses and duplicate links can be updated.');
    }

    const report = await this.findAsAdmin(id);
    const now = new Date();
    const updateSet: Record<string, any> = {};
    const updateUnset: Record<string, any> = {};
    const history: any[] = [];
    const notifications: Array<() => Promise<any>> = [];
    let effectiveStatus: ProblemReportStatus = report.status;
    let statusChanged = false;

    // Status
    if (body.status !== undefined) {
      if (typeof body.status !== 'string' || !PROBLEM_REPORT_STATUSES.includes(body.status as ProblemReportStatus)) {
        throw new BadRequestException('Select a valid report status.');
      }
      const nextStatus = body.status as ProblemReportStatus;
      if (nextStatus !== report.status) {
        statusChanged = true;
        effectiveStatus = nextStatus;
        updateSet.status = nextStatus;
        if (TERMINAL_STATUSES.includes(nextStatus)) {
          updateSet.resolvedAt = now;
        } else {
          updateUnset.resolvedAt = 1;
        }
        history.push({
          action: 'status_changed',
          actor: admin.username,
          fromStatus: report.status,
          toStatus: nextStatus,
          at: now,
        });
        const label = STATUS_LABELS[nextStatus];
        notifications.push(() => this.notificationService.createNotification({
          recipientUsername: report.reporterUsername,
          type: 'problem_report_update',
          title: nextStatus === 'resolved'
            ? `Problem report ${report.reportId} resolved`
            : `Problem report ${report.reportId} status updated`,
          message: nextStatus === 'resolved'
            ? `Your problem report ${report.reportId} ("${report.title}") has been resolved.`
            : `Your problem report ${report.reportId} ("${report.title}") is now ${label}.`,
          data: { reportId: report.reportId, status: nextStatus },
        }));
      }
    }

    // Duplicate link
    let duplicateOf: string | undefined | null;
    if (body.duplicateOf !== undefined) {
      if (typeof body.duplicateOf === 'string' && body.duplicateOf.trim()) {
        const targetKey = body.duplicateOf.trim().slice(0, 40);
        const target = await this.reportModel.findOne({ reportId: targetKey.toUpperCase() }).lean();
        if (!target) throw new BadRequestException('The original report was not found.');
        if (target.reportId === report.reportId) {
          throw new BadRequestException('A report cannot be linked to itself.');
        }
        if (target.status === 'duplicate' && target.duplicateOf) {
          throw new BadRequestException('Link to the original report, not another duplicate.');
        }
        if (target.duplicateOf === report.reportId) {
          throw new BadRequestException('This link would create a duplicate cycle.');
        }
        if (body.status !== undefined && body.status !== 'duplicate') {
          throw new BadRequestException('A linked duplicate report must have the duplicate status.');
        }
        duplicateOf = target.reportId;
        updateSet.duplicateOf = target.reportId;
        if (!statusChanged && report.status !== 'duplicate') {
          statusChanged = true;
          effectiveStatus = 'duplicate';
          updateSet.status = 'duplicate';
          updateSet.resolvedAt = now;
          history.push({
            action: 'status_changed',
            actor: admin.username,
            fromStatus: report.status,
            toStatus: 'duplicate',
            at: now,
          });
        }
        history.push({
          action: 'duplicate_linked',
          actor: admin.username,
          duplicateOf: target.reportId,
          at: now,
        });
        notifications.push(() => this.notificationService.createNotification({
          recipientUsername: report.reporterUsername,
          type: 'problem_report_update',
          title: `Problem report ${report.reportId} marked as duplicate`,
          message: `Your problem report ${report.reportId} was marked as a duplicate of ${target.reportId}.`,
          data: { reportId: report.reportId, status: 'duplicate', duplicateOf: target.reportId },
        }));
      } else if (body.duplicateOf === null || body.duplicateOf === '') {
        duplicateOf = null;
        if (report.duplicateOf) {
          updateUnset.duplicateOf = 1;
          history.push({
            action: 'duplicate_unlinked',
            actor: admin.username,
            at: now,
          });
        }
      } else {
        throw new BadRequestException('The duplicate report link is not valid.');
      }
    }
    if (body.status !== undefined && body.status !== 'duplicate' && body.duplicateOf === undefined && report.duplicateOf) {
      updateUnset.duplicateOf = 1;
    }

    // Assignment
    if (body.assignedTo !== undefined) {
      if (body.assignedTo === null || body.assignedTo === '') {
        if (report.assignedTo) {
          updateUnset.assignedTo = 1;
          history.push({ action: 'unassigned', actor: admin.username, at: now });
        }
      } else {
        if (typeof body.assignedTo !== 'string') {
          throw new BadRequestException('The assignee must be a username.');
        }
        const assigneeName = body.assignedTo.trim();
        if (!/^[a-zA-Z0-9_-]{3,30}$/.test(assigneeName)) {
          throw new BadRequestException('Enter a valid administrator username.');
        }
        const assignee = await this.userModel.findOne({ username: assigneeName }).select('username globalRole').lean();
        const validAssignee = assignee && (
          assignee.globalRole === 'admin' ||
          (process.env.OWNER_ID && assignee.username === process.env.OWNER_ID)
        );
        if (!validAssignee) {
          throw new BadRequestException('Reports can only be assigned to a platform administrator.');
        }
        if (report.assignedTo !== assigneeName) {
          updateSet.assignedTo = assigneeName;
          history.push({ action: 'assigned', actor: admin.username, assignedTo: assigneeName, at: now });
        }
      }
    }

    // Internal note (never exposed to the reporter)
    if (body.internalNote !== undefined) {
      if (typeof body.internalNote !== 'string') {
        throw new BadRequestException('Internal note must be text.');
      }
      const note = body.internalNote.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
      if (!note) throw new BadRequestException('Internal note cannot be empty.');
      if (note.length > 2000) throw new BadRequestException('Internal note cannot exceed 2000 characters.');
      history.push({ action: 'internal_note', actor: admin.username, note, at: now });
    }

    // Public response (visible to the reporter)
    let publicResponse: string | undefined;
    if (body.publicResponse !== undefined) {
      if (typeof body.publicResponse !== 'string') {
        throw new BadRequestException('Public response must be text.');
      }
      const responseText = body.publicResponse.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
      if (!responseText) throw new BadRequestException('Public response cannot be empty.');
      if (responseText.length > 2000) throw new BadRequestException('Public response cannot exceed 2000 characters.');
      publicResponse = responseText;
      history.push({ action: 'public_response', actor: admin.username, publicResponse: responseText, at: now });
      notifications.push(() => this.notificationService.createNotification({
        recipientUsername: report.reporterUsername,
        type: 'problem_report_update',
        title: `Support responded to ${report.reportId}`,
        message: `New response on your problem report ${report.reportId}: ${responseText.slice(0, 300)}`,
        data: { reportId: report.reportId },
      }));
    }

    const internalNotesPush: any[] = [];
    if (body.internalNote !== undefined) {
      const note = body.internalNote.trim();
      internalNotesPush.push({ note, author: admin.username, createdAt: now });
    }
    const publicResponsesPush: any[] = [];
    if (publicResponse) {
      updateSet.publicResponse = publicResponse;
      publicResponsesPush.push({ message: publicResponse, author: admin.username, createdAt: now });
    }

    if (!Object.keys(updateSet).length && !Object.keys(updateUnset).length && !internalNotesPush.length && !publicResponsesPush.length) {
      throw new BadRequestException('No changes were provided.');
    }

    // Only expose the fields the service controls; never accept mass assignment.
    const update: any = {};
    if (Object.keys(updateSet).length) update.$set = updateSet;
    if (Object.keys(updateUnset).length) update.$unset = updateUnset;
    const push: any = {};
    if (history.length) push.history = { $each: history };
    if (internalNotesPush.length) push.internalNotes = { $each: internalNotesPush };
    if (publicResponsesPush.length) push.publicResponses = { $each: publicResponsesPush };
    if (Object.keys(push).length) update.$push = push;
    update.$set = { ...(update.$set || {}), updatedAt: now };

    // Compare against the status we read so a concurrent status change is not
    // silently overwritten.
    const updated = await this.reportModel.findOneAndUpdate(
      { _id: report._id, status: report.status },
      update,
      { new: true },
    );
    if (!updated) {
      throw new ConflictException('This report changed since you opened it. Refresh and try again.');
    }

    for (const send of notifications) {
      try {
        await send();
      } catch (error) {
        this.logger.warn(`Problem report notification failed: ${(error as Error).message}`);
      }
    }

    return this.toAdminDetail(updated);
  }
}
