import { Injectable, BadRequestException, ForbiddenException, NotFoundException, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Appeal, AppealDocument } from '../schemas/appeal.schema';
import { User, UserDocument } from '../schemas/user.schema';
import { ModerationLog, ModerationLogDocument } from '../schemas/moderation-log.schema';
import { RoomBan, RoomBanDocument } from '../schemas/room-ban.schema';
import { Room, RoomDocument } from '../schemas/room.schema';
import { ChatService } from '../chat/chat.service';
import { ModerationPermissionService } from '../chat/moderation-permission.service';
import { isOwnerUsername } from '../utils/platform-owner';

const activePeriod = () => ({ $or: [
    { banType: 'permanent' as const }, { banType: 'temporary' as const, expiresAt: { $gt: new Date() } },
] });
const platformScope = { banType: { $in: ['platform' as const, null] } };
const stale = 'This ban is no longer active or has been replaced.';
const conflict = 'You issued this ban. Another eligible reviewer must decide the appeal.';

@Injectable()
export class AppealService implements OnModuleInit {
    constructor(
        @InjectModel(Appeal.name) private appealModel: Model<AppealDocument>,
        @InjectModel(User.name) private userModel: Model<UserDocument>,
        @InjectModel(ModerationLog.name) private modLogModel: Model<ModerationLogDocument>,
        @InjectModel(RoomBan.name) private bans: Model<RoomBanDocument>,
        @InjectModel(Room.name) private rooms: Model<RoomDocument>,
        private chat: ChatService,
        private permissions: ModerationPermissionService,
    ) {}

    async onModuleInit() {
        // Create the replacement before retiring the original username-only constraint.
        await this.appealModel.createIndexes();
        const collection = this.appealModel.collection;
        if (await collection.indexExists('one_pending_appeal')) {
            await collection.dropIndex('one_pending_appeal').catch(error => {
                if (error.code !== 27) throw error; // Another instance already migrated.
            });
        }
    }

    async identity(id: string, name: string) {
        if (!Types.ObjectId.isValid(id) || !name || !await this.userModel.exists({ _id: id, username: name })) {
            throw new ForbiddenException('Please sign in again.');
        }
        return name;
    }

    async hasPlatformBan(username: string) {
        return !!await this.userModel.exists({ username, isPlatformBanned: true });
    }

    private async platformRecord(user: UserDocument) {
        if (!user?.isPlatformBanned) return null;
        const ref = user.platformBanRef;
        return this.modLogModel.findOne({
            targetUser: user.username, targetType: { $ne: 'guest' as const },
            action: { $in: ['platformBan', 'platform_ban', 'platform_banned'] },
            scope: { $ne: 'room' },
            ...(ref ? { $or: [{ relatedRecordId: ref }, { relatedReportId: ref }] } : {}),
        }).sort({ createdAt: -1, _id: -1 });
    }

    private async roomRecord(username: string, roomName: string) {
        if (typeof roomName !== 'string' || !roomName.trim() || roomName.length > 50) return null;
        const room = await this.rooms.findOne({ name: roomName, isActive: true });
        if (!room) return null;
        const ban = await this.bans.findOne({
            roomName, username, targetType: { $ne: 'guest' as const }, isActive: true, ...activePeriod(),
        }).sort({ createdAt: -1, _id: -1 });
        if (!ban) return null;
        const log = await this.modLogModel.findOne({
            targetUser: username, targetType: { $ne: 'guest' as const }, roomName, scope: 'room',
            moderator: ban.bannedBy, action: 'ban', relatedRecordId: String(ban._id),
        });
        if (!log || (log.roomId && log.roomId !== String(room._id))) return null;
        return { room, ban, log };
    }

    private async audit(appeal: AppealDocument, action: string, actor: string) {
        return this.modLogModel.create({
            action, moderator: actor, targetUser: appeal.username, targetType: 'user',
            scope: appeal.banType, roomName: appeal.roomName, roomId: appeal.roomId,
            relatedRecordId: String(appeal._id), actorRole: await this.chat.getModerationActorRole(actor, appeal.roomName),
        });
    }

    async submitAppeal(username: string, reason: string, banType: Appeal['banType'] = 'platform', roomName?: string) {
        if (typeof reason !== 'string' || !reason.trim() || reason.length > 2000) {
            throw new BadRequestException('Enter an explanation of up to 2,000 characters.');
        }
        if (!['platform', 'room'].includes(banType)) throw new BadRequestException('Invalid scope.');
        const user = await this.userModel.findOne({ username });
        if (!user) throw new NotFoundException('User not found.');
        if (banType === 'room' && (user.isPlatformBanned || user.platformSuspendedUntil > new Date())) {
            throw new ForbiddenException('Room appeals require platform access.');
        }
        // An active ban establishes the target's connection to the room even after removal.
        const record = banType === 'room' ? await this.roomRecord(username, roomName) : null;
        const log = banType === 'room' ? record?.log : await this.platformRecord(user);
        if (!log) throw new BadRequestException('No active appealable ban found for this scope.');
        const key = { username, banLogId: String(log._id) };
        if (await this.appealModel.exists({ ...key, status: 'pending' })) {
            throw new BadRequestException('You already have a pending appeal for this ban.');
        }
        if (await this.appealModel.exists({ ...key, status: 'rejected', reviewedAt: { $gt: new Date(Date.now() - 86400000) } })) {
            throw new BadRequestException('Wait 24 hours after a rejection before appealing again.');
        }
        const appeal = await this.appealModel.create({
            ...key, banType, reason: reason.trim(), bannedBy: log.moderator,
            ...(record && { roomName, roomId: String(record.room._id), roomBanId: String(record.ban._id) }),
        }).catch(error => {
            if (error.code === 11000) throw new BadRequestException('An appeal is already pending.');
            throw error;
        });
        try {
            await this.audit(appeal, 'appeal_submitted', username);
        } catch (error) {
            await this.appealModel.deleteOne({ _id: appeal._id, status: 'pending' });
            throw error;
        }
        return appeal;
    }

    async getMyAppeal(username: string, roomName?: string) {
        if (roomName !== undefined && await this.chat.isPlatformBanned(username)) throw new ForbiddenException();
        const scope = roomName === undefined ? platformScope : { banType: 'room' as const, roomName };
        if (roomName !== undefined && typeof roomName !== 'string') throw new BadRequestException('Invalid room.');
        const current = roomName === undefined
            ? await this.platformRecord(await this.userModel.findOne({ username }))
            : (await this.roomRecord(username, roomName))?.log;
        const appeal = await this.appealModel.findOne({
            username, ...scope, ...(current && { banLogId: String(current._id) }),
        }).sort({ createdAt: -1 });
        if (!current && appeal?.status === 'pending') return { ...appeal.toObject(), status: 'stale' };
        return appeal;
    }

    async myRooms(username: string) {
        if (await this.chat.isPlatformBanned(username)) throw new ForbiddenException();
        const [active, history] = await Promise.all([
            this.bans.find({ username, targetType: { $ne: 'guest' as const }, isActive: true, ...activePeriod() }).sort({ createdAt: -1 }),
            this.appealModel.find({ username, banType: 'room' }).sort({ createdAt: -1 }),
        ]);
        const names = new Set([...active.map(b => b.roomName), ...history.map(a => a.roomName)]);
        const rows = await Promise.all([...names].map(async roomName => {
            const record = await this.roomRecord(username, roomName);
            const appeal = history.find(a => a.roomName === roomName && (!record || a.roomBanId === String(record.ban._id)));
            if (!record && !appeal) return null;
            return { roomName, active: !!record, bannedBy: record?.ban.bannedBy, reason: record?.ban.reason,
                expiresAt: record?.ban.expiresAt, status: !record && appeal?.status === 'pending' ? 'stale' : appeal?.status,
                note: appeal?.adminNote };
        }));
        return rows.filter(Boolean);
    }

    private async reviewer(username: string) {
        const actor = await this.userModel.findOne({ username });
        if (!actor || actor.isPlatformBanned || actor.platformSuspendedUntil > new Date()) throw new ForbiddenException();
        const admin = isOwnerUsername(username) || actor.globalRole === 'admin';
        const global = admin || actor.globalRole === 'global_mod';
        const managed = global ? [] : await this.rooms.distinct('name', {
            isActive: true, $or: [{ createdBy: username }, { members: username, moderators: username }],
        });
        if (!global && !managed.length) throw new ForbiddenException('No appeal management permission.');
        return { username, admin, global, managed };
    }

    private async assess(appeal: AppealDocument, actor: Awaited<ReturnType<AppealService['reviewer']>>) {
        const { username, admin, global, managed } = actor;
        const room = appeal.banType === 'room';
        if (username === appeal.username || (!room && !admin) ||
            (room && ((!global && !managed.includes(appeal.roomName)) ||
                await this.chat.isUserBanned(appeal.roomName, username)))) return null;
        if (room && !global && (!Types.ObjectId.isValid(appeal.roomId) ||
            !await this.rooms.exists({ _id: appeal.roomId, name: appeal.roomName, isActive: true }))) return null;
        const user = await this.userModel.findOne({ username: appeal.username });
        const record = room ? await this.roomRecord(appeal.username, appeal.roomName) : null;
        const log = room ? record?.log : await this.platformRecord(user);
        const current = !!user && !!log && String(log._id) === appeal.banLogId && log.moderator === appeal.bannedBy &&
            (!room || (String(record.room._id) === appeal.roomId && String(record.ban._id) === appeal.roomBanId));
        let blocked = '';
        if (username === appeal.bannedBy || username === log?.moderator) blocked = conflict;
        else if (!current) blocked = stale;
        else if (appeal.status !== 'pending') blocked = 'Already reviewed.';
        else if (room) {
            const permission = await this.permissions.canUnban(username, appeal.username, record.room);
            if (!permission.allowed || permission.relatedRecordId !== appeal.roomBanId) {
                blocked = permission.reason || stale;
            }
        }
        return { user, record, view: { ...appeal.toObject(), canReview: !blocked, blocked, stale: !current,
            banReason: current ? log.reason : undefined, expiresAt: record?.ban.expiresAt } };
    }

    async getAppeals(username: string, status?: string) {
        if (status !== undefined && !['pending', 'approved', 'rejected'].includes(status)) throw new BadRequestException('Invalid status.');
        const actor = await this.reviewer(username);
        const query = actor.admin ? {} : { banType: 'room' as const, ...(!actor.global && { roomName: { $in: actor.managed } }) };
        const rows = await this.appealModel.find({ ...query, ...(status && { status: status as Appeal['status'] }) }).sort({ createdAt: -1 });
        const result = [];
        for (const row of rows) {
            const assessment = await this.assess(row, actor);
            if (assessment) result.push(assessment.view);
        }
        return result;
    }

    private async authorized(id: string, username: string) {
        const actor = await this.reviewer(username);
        if (!Types.ObjectId.isValid(id)) throw new NotFoundException();
        const appeal = await this.appealModel.findById(id);
        const assessment = appeal && await this.assess(appeal, actor);
        if (!assessment) throw new NotFoundException('Appeal not found.');
        return { ...assessment, appeal };
    }

    async getAppeal(id: string, username: string) {
        return (await this.authorized(id, username)).view;
    }

    async reviewAppeal(id: string, username: string, decision: 'approved' | 'rejected', adminNote?: string) {
        if (!['approved', 'rejected'].includes(decision)) throw new BadRequestException('Invalid decision.');
        const { appeal, user, view } = await this.authorized(id, username);
        if (view.blocked) {
            if (view.blocked === stale || appeal.status !== 'pending') throw new BadRequestException(view.blocked);
            throw new ForbiddenException(view.blocked);
        }
        const reviewed = await this.appealModel.findOneAndUpdate({
            _id: id, status: 'pending', bannedBy: appeal.bannedBy, username: appeal.username,
            banLogId: appeal.banLogId, ...(appeal.banType === 'room'
                ? { banType: 'room' as const, roomName: appeal.roomName, roomBanId: appeal.roomBanId, roomId: appeal.roomId }
                : platformScope),
        }, { $set: { status: decision, reviewedBy: username, reviewedAt: new Date(), adminNote: adminNote?.trim() || '' } },
        { new: true });
        if (!reviewed) throw new BadRequestException('This appeal has already been reviewed.');
        let audit: ModerationLogDocument;
        try {
            if (decision === 'rejected') {
                const latest = appeal.banType === 'room'
                    ? (await this.roomRecord(appeal.username, appeal.roomName))?.log
                    : await this.platformRecord(await this.userModel.findOne({ username: appeal.username }));
                if (!latest || String(latest._id) !== appeal.banLogId) throw new BadRequestException(stale);
            }
            audit = await this.audit(reviewed, 'appeal_' + decision, username);
            if (decision === 'approved') {
                if (appeal.banType === 'room') {
                    const filter = { _id: appeal.roomBanId, roomName: appeal.roomName, username: appeal.username,
                        bannedBy: appeal.bannedBy, targetType: { $ne: 'guest' as const }, isActive: true, ...activePeriod() };
                    if (!await this.bans.exists(filter)) throw new BadRequestException(stale);
                    const room = await this.rooms.updateOne({ _id: appeal.roomId, name: appeal.roomName, isActive: true },
                        { $pull: { bannedUsers: appeal.username } });
                    if (!room.matchedCount || !(await this.bans.updateOne(filter, { $set: { isActive: false } })).modifiedCount) {
                        throw new BadRequestException(stale);
                    }
                } else {
                    const result = await this.userModel.updateOne({
                        _id: user._id, username: appeal.username, isPlatformBanned: true, platformBanRef: user.platformBanRef ?? null,
                    }, { $set: { isPlatformBanned: false }, $unset: { platformBanRef: 1 } });
                    if (!result.modifiedCount) throw new BadRequestException(stale);
                }
            }
            return reviewed;
        } catch (error) {
            await this.appealModel.updateOne({ _id: id, status: decision, reviewedBy: username },
                { $set: { status: 'pending' }, $unset: { reviewedBy: 1, reviewedAt: 1, adminNote: 1 } });
            if (audit) await this.modLogModel.deleteOne({ _id: audit._id });
            throw error;
        }
    }
}
