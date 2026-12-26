// backend/src/appeal/appeal.service.ts
import { Injectable, BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Appeal, AppealDocument } from '../schemas/appeal.schema';
import { User, UserDocument } from '../schemas/user.schema';
import { ModerationLog, ModerationLogDocument } from '../schemas/moderation-log.schema';
import { isOwnerUsername } from '../utils/platform-owner';

@Injectable()
export class AppealService {
    constructor(
        @InjectModel(Appeal.name) private appealModel: Model<AppealDocument>,
        @InjectModel(User.name) private userModel: Model<UserDocument>,
        @InjectModel(ModerationLog.name) private modLogModel: Model<ModerationLogDocument>,
    ) { }

    // ---------------------------------------------------------------
    // SUBMIT APPEAL (banned user only)
    // ---------------------------------------------------------------
    async submitAppeal(username: string, reason: string): Promise<AppealDocument> {
        if (typeof reason !== 'string' || !reason.trim() || reason.length > 2000) {
            throw new BadRequestException('Enter an explanation of up to 2,000 characters.');
        }
        // 1. Confirm user is actually globally banned
        const user = await this.userModel.findOne({ username });
        if (!user) throw new NotFoundException('User not found.');
        if (!user.isPlatformBanned) {
            throw new BadRequestException('You are not currently banned and do not need to submit an appeal.');
        }

        // 2. Prevent duplicate pending appeals
        const existing = await this.appealModel.findOne({ username, status: 'pending' });
        if (existing) {
            throw new BadRequestException('You already have a pending appeal. Please wait for it to be reviewed.');
        }

        // 3. Find who issued the ban (most recent 'ban' or 'platformBan' log entry)
        const banLog = await this.modLogModel
            .findOne({ targetUser: username, action: { $in: ['platformBan', 'platform_ban', 'platform_banned'] } })
            .sort({ createdAt: -1 });

        const recent = await this.appealModel.exists({
            username, status: 'rejected', reviewedAt: { $gt: new Date(Date.now() - 86400000) },
        });
        if (recent) throw new BadRequestException('Wait 24 hours after a rejection before appealing again.');
        return this.appealModel.create({
            banLogId: banLog?._id.toString(),
            username,
            reason: reason.trim().slice(0, 2000), // cap at 2000 chars
            bannedBy: banLog?.moderator ?? 'unknown',
            status: 'pending',
        }).catch(error => {
            if (error.code === 11000) throw new BadRequestException('An appeal is already pending.');
            throw error;
        });
    }

    // ---------------------------------------------------------------
    // GET ALL APPEALS (Admin only)
    // ---------------------------------------------------------------
    async getAppeals(
        requesterUsername: string,
        statusFilter?: string,
    ): Promise<AppealDocument[]> {
        await this.requireAdmin(requesterUsername);

        const query: any = {};
        if (statusFilter) query.status = statusFilter;

        return await this.appealModel
            .find(query)
            .sort({ createdAt: -1 })
            .exec();
    }

    // ---------------------------------------------------------------
    // GET SINGLE APPEAL (Admin only)
    // ---------------------------------------------------------------
    async getAppeal(appealId: string, requesterUsername: string): Promise<AppealDocument> {
        await this.requireAdmin(requesterUsername);
        const appeal = await this.appealModel.findById(appealId);
        if (!appeal) throw new NotFoundException('Appeal not found.');
        return appeal;
    }

    // ---------------------------------------------------------------
    // REVIEW APPEAL (Admin only, cannot review own ban action)
    // ---------------------------------------------------------------
    async reviewAppeal(
        appealId: string,
        adminUsername: string,
        decision: 'approved' | 'rejected',
        adminNote?: string,
    ): Promise<AppealDocument> {
        // 1. Confirm reviewer is admin
        await this.requireAdmin(adminUsername);

        // 2. Load appeal
        const appeal = await this.appealModel.findById(appealId);
        if (!appeal) throw new NotFoundException('Appeal not found.');
        if (appeal.status !== 'pending') {
            throw new BadRequestException('This appeal has already been reviewed.');
        }

        // 3. Prevent reviewing own moderation action
        if (appeal.username === adminUsername || appeal.bannedBy === adminUsername) {
            throw new ForbiddenException(
                'You cannot review an appeal for a ban that you issued. Another admin must handle this.',
            );
        }

        const latest = await this.modLogModel.findOne({
            targetUser: appeal.username, action: { $in: ['platformBan', 'platform_ban', 'platform_banned'] },
        }).sort({ createdAt: -1 });
        if (decision === 'approved' && (latest?.moderator === adminUsername ||
            (appeal.banLogId && latest?._id.toString() !== appeal.banLogId))) {
            throw new ForbiddenException('This ban requires a different reviewer or a new appeal.');
        }
        const reviewed = await this.appealModel.findOneAndUpdate(
            { _id: appealId, status: 'pending' },
            { $set: { status: decision, reviewedBy: adminUsername, reviewedAt: new Date(), adminNote: adminNote?.trim() || '' } },
            { new: true },
        );
        if (!reviewed) throw new BadRequestException('This appeal has already been reviewed.');
        if (decision === 'approved') {
            try {
                await this.userModel.updateOne({ username: appeal.username, isPlatformBanned: true },
                    { $set: { isPlatformBanned: false } });
            } catch (error) {
                await this.appealModel.updateOne({ _id: appealId, status: decision, reviewedBy: adminUsername },
                    { $set: { status: 'pending' }, $unset: { reviewedBy: 1, reviewedAt: 1, adminNote: 1 } });
                throw error;
            }
        }
        return reviewed;
    }

    // ---------------------------------------------------------------
    // CHECK OWN APPEAL STATUS (the banned user themselves)
    // ---------------------------------------------------------------
    async getMyAppeal(username: string): Promise<AppealDocument | null> {
        return await this.appealModel
            .findOne({ username })
            .sort({ createdAt: -1 })
            .exec();
    }

    // ---------------------------------------------------------------
    // HELPER: enforce Admin role
    // ---------------------------------------------------------------
    private async requireAdmin(username: string): Promise<void> {
        // Owner is always allowed
        const isOwner = isOwnerUsername(username);
        if (isOwner) return;

        const user = await this.userModel.findOne({ username });
        if (!user || user.globalRole !== 'admin' || user.isPlatformBanned || user.platformSuspendedUntil > new Date()) {
            throw new ForbiddenException('Only admins can access appeal management.');
        }
    }
}
