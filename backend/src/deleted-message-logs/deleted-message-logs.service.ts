import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  DeletedMessageLog,
  DeletedMessageLogDocument,
  DeletedMessageDeletionType,
} from '../schemas/deleted-message-log.schema';
import { User, UserDocument } from '../schemas/user.schema';
import { Room, RoomDocument } from '../schemas/room.schema';

const DELETION_TYPES: DeletedMessageDeletionType[] = [
  'self_deleted',
  'moderator_deleted',
  'admin_deleted',
  'owner_deleted',
];
const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 100;

export interface DeletedMessageLogsQuery {
  page?: unknown;
  limit?: unknown;
  search?: unknown;
  roomId?: unknown;
  senderId?: unknown;
  deleterId?: unknown;
  deletionType?: unknown;
  startDate?: unknown;
  endDate?: unknown;
  sort?: unknown;
}

@Injectable()
export class DeletedMessageLogsService {
  constructor(
    @InjectModel(DeletedMessageLog.name)
    private readonly deletedMessageLogModel: Model<DeletedMessageLogDocument>,
    @InjectModel(User.name)
    private readonly userModel: Model<UserDocument>,
    @InjectModel(Room.name)
    private readonly roomModel: Model<RoomDocument>,
  ) {}

  /**
   * Capture an immutable audit snapshot before the message is modified.
   * The unique originalMessageId index keeps retries and concurrent deletions
   * from creating duplicate audit records.
   */
  async recordDeletion(
    message: any,
    actorUsername: string,
  ): Promise<{ log: any; created: boolean }> {
    if (!message || !message._id) {
      throw new Error('Original message is required to create a deletion log.');
    }
    const originalMessageId = String(message._id);
    const existing = await this.deletedMessageLogModel
      .findOne({ originalMessageId })
      .lean();
    if (existing) return { log: existing, created: false };

    const [actor, sender, room] = await Promise.all([
      this.userModel
        .findOne({ username: actorUsername })
        .select('_id username displayName globalRole')
        .lean(),
      this.userModel
        .findOne({ username: message.sender })
        .select('_id username displayName')
        .lean(),
      this.roomModel
        .findOne({ name: message.room })
        .select('_id name displayName createdBy moderators')
        .lean(),
    ]);

    const ownerId = process.env.OWNER_ID;
    const actorIsOwner = !!ownerId && actorUsername === ownerId;
    const roomDoc = room as any;
    let deleterRole = 'member';
    if (actorIsOwner) deleterRole = 'owner';
    else if ((actor as any)?.globalRole === 'admin') deleterRole = 'admin';
    else if ((actor as any)?.globalRole === 'global_mod') deleterRole = 'global_mod';
    else if (roomDoc?.createdBy === actorUsername) deleterRole = 'room_admin';
    else if (Array.isArray(roomDoc?.moderators) && roomDoc.moderators.includes(actorUsername)) {
      deleterRole = 'room_moderator';
    }

    const isSelf = message.sender === actorUsername;
    if (!isSelf && deleterRole === 'member') {
      throw new ForbiddenException('You do not have permission to delete this message.');
    }

    let deletionType: DeletedMessageDeletionType;
    if (isSelf) deletionType = 'self_deleted';
    else if (deleterRole === 'owner') deletionType = 'owner_deleted';
    else if (deleterRole === 'admin' || deleterRole === 'room_admin') deletionType = 'admin_deleted';
    else deletionType = 'moderator_deleted';

    const fileData = message.fileData;
    const attachmentMetadata = fileData
      ? {
          ...(typeof fileData.filename === 'string' ? { filename: fileData.filename } : {}),
          ...(typeof fileData.originalName === 'string' ? { originalName: fileData.originalName } : {}),
          ...(typeof fileData.mimetype === 'string' ? { mimetype: fileData.mimetype } : {}),
          ...(typeof fileData.size === 'number' ? { size: fileData.size } : {}),
        }
      : undefined;

    const originalCreatedAt = message.createdAt ? new Date(message.createdAt) : new Date();
    const document = {
      originalMessageId,
      originalContent: typeof message.message === 'string' ? message.message : '',
      messageType: typeof message.messageType === 'string' && message.messageType ? message.messageType : 'text',
      ...(typeof message.caption === 'string' && message.caption ? { caption: message.caption } : {}),
      senderId: sender?._id ? String(sender._id) : message.sender,
      senderUsername: message.sender,
      senderName: (sender as any)?.displayName || (sender as any)?.username || message.sender,
      deleterId: actor?._id ? String(actor._id) : actorUsername,
      deleterUsername: actorUsername,
      deleterName: (actor as any)?.displayName || (actor as any)?.username || actorUsername,
      deleterRole,
      roomId: roomDoc?._id ? String(roomDoc._id) : message.room,
      roomName: roomDoc?.displayName || roomDoc?.name || message.room,
      originalCreatedAt,
      deletedAt: new Date(),
      deletionType,
      ...(attachmentMetadata ? { attachmentMetadata } : {}),
    };

    try {
      const inserted = await this.deletedMessageLogModel
        .findOneAndUpdate(
          { originalMessageId },
          { $setOnInsert: document },
          { upsert: true, new: true, setDefaultsOnInsert: true },
        )
        .lean();
      return { log: inserted, created: true };
    } catch (error: any) {
      if (error?.code === 11000) {
        const existingLog = await this.deletedMessageLogModel
          .findOne({ originalMessageId })
          .lean();
        return { log: existingLog, created: false };
      }
      throw error;
    }
  }

  async removeRecord(logId: string): Promise<void> {
    await this.deletedMessageLogModel.deleteOne({ _id: logId });
  }

  async listLogs(actorUsername: string, query: DeletedMessageLogsQuery = {}) {
    if (typeof actorUsername !== 'string' || !actorUsername) {
      throw new UnauthorizedException('Authenticated user was not found.');
    }
    const actor = await this.userModel
      .findOne({ username: actorUsername })
      .select('_id username globalRole')
      .lean();
    if (!actor) throw new UnauthorizedException('Authenticated user was not found.');

    const ownerId = process.env.OWNER_ID;
    const actorIsOwner = !!ownerId && actorUsername === ownerId;
    const globalRole = actorIsOwner ? 'owner' : ((actor as any).globalRole || 'user');
    const isPlatformStaff =
      globalRole === 'owner' || globalRole === 'admin' || globalRole === 'global_mod';

    let authorizedRooms: any[];
    if (isPlatformStaff) {
      authorizedRooms = await this.roomModel
        .find({})
        .select('_id name displayName')
        .lean();
    } else {
      authorizedRooms = await this.roomModel
        .find({ createdBy: actorUsername })
        .select('_id name displayName')
        .lean();
      if (!authorizedRooms || authorizedRooms.length === 0) {
        throw new ForbiddenException('You do not have permission to view deleted message logs.');
      }
    }

    const page = this.parseNonNegativeInteger(query.page, 'page', 0);
    const requestedLimit = this.parseNonNegativeInteger(query.limit, 'limit', DEFAULT_PAGE_SIZE);
    const pageSize = requestedLimit < 1
      ? DEFAULT_PAGE_SIZE
      : Math.min(requestedLimit, MAX_PAGE_SIZE);
    const search = this.parseText(query.search, 'search', 100);
    const roomId = this.parseText(query.roomId, 'roomId', 100);
    const senderId = this.parseText(query.senderId, 'senderId', 100);
    const deleterId = this.parseText(query.deleterId, 'deleterId', 100);
    const deletionType = this.parseText(query.deletionType, 'deletionType', 40);
    const sort = this.parseText(query.sort, 'sort', 20) || 'newest';
    if (sort !== 'newest' && sort !== 'oldest') {
      throw new BadRequestException('Invalid sort option.');
    }
    if (deletionType && !DELETION_TYPES.includes(deletionType as DeletedMessageDeletionType)) {
      throw new BadRequestException('Invalid deletion type.');
    }
    const startDate = this.parseDate(query.startDate, 'startDate', false);
    const endDate = this.parseDate(query.endDate, 'endDate', true);
    if (startDate && endDate && startDate.getTime() > endDate.getTime()) {
      throw new BadRequestException('Start date must be before the end date.');
    }

    const authorizedRoomIds = new Set(authorizedRooms.map((room: any) => String(room._id)));
    const filter: Record<string, any> = {};
    if (!isPlatformStaff) {
      filter.roomId = { $in: [...authorizedRoomIds] };
    }
    if (roomId) {
      if (!authorizedRoomIds.has(roomId)) {
        throw new ForbiddenException('You are not authorized to view logs for this room.');
      }
      filter.roomId = roomId;
    }

    const andConditions: Record<string, any>[] = [];
    if (search) {
      const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const expression = { $regex: escaped, $options: 'i' };
      andConditions.push({
        $or: [
          { originalContent: expression },
          { senderName: expression },
          { senderUsername: expression },
          { deleterName: expression },
          { deleterUsername: expression },
          { roomName: expression },
        ],
      });
    }
    if (senderId) {
      andConditions.push({ $or: [{ senderId }, { senderUsername: senderId }] });
    }
    if (deleterId) {
      andConditions.push({ $or: [{ deleterId }, { deleterUsername: deleterId }] });
    }
    if (andConditions.length) filter.$and = andConditions;
    if (deletionType) filter.deletionType = deletionType;
    if (startDate || endDate) {
      filter.deletedAt = {
        ...(startDate ? { $gte: startDate } : {}),
        ...(endDate ? { $lte: endDate } : {}),
      };
    }

    const sortSpec: Record<string, 1 | -1> =
      sort === 'oldest' ? { deletedAt: 1, _id: 1 } : { deletedAt: -1, _id: -1 };

    const [logs, total] = await Promise.all([
      this.deletedMessageLogModel
        .find(filter)
        .sort(sortSpec)
        .skip(page * pageSize)
        .limit(pageSize)
        .select('-__v')
        .lean(),
      this.deletedMessageLogModel.countDocuments(filter),
    ]);

    return {
      logs,
      page,
      pageSize,
      total,
      totalPages: Math.ceil(total / pageSize),
      sort,
      scope: isPlatformStaff ? 'all' : 'owned_rooms',
      rooms: authorizedRooms.map((room: any) => ({
        id: String(room._id),
        name: room.displayName || room.name,
      })),
    };
  }

  private parseText(value: unknown, name: string, maxLength: number): string | undefined {
    if (value === undefined || value === null) return undefined;
    if (typeof value !== 'string') {
      throw new BadRequestException(`${name} must be text.`);
    }
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    if (trimmed.length > maxLength || trimmed.includes('\0')) {
      throw new BadRequestException(`Invalid ${name}.`);
    }
    return trimmed;
  }

  private parseNonNegativeInteger(value: unknown, name: string, fallback: number): number {
    if (value === undefined || value === null || value === '') return fallback;
    if (typeof value !== 'string' || !/^\d+$/.test(value.trim())) {
      throw new BadRequestException(`Invalid ${name}.`);
    }
    const parsed = Number(value.trim());
    if (!Number.isSafeInteger(parsed)) {
      throw new BadRequestException(`Invalid ${name}.`);
    }
    return parsed;
  }

  private parseDate(value: unknown, name: string, endOfDay: boolean): Date | undefined {
    const parsed = this.parseText(value, name, 40);
    if (!parsed) return undefined;
    const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(parsed);
    const iso = dateOnly
      ? `${parsed}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}Z`
      : parsed;
    const date = new Date(iso);
    if (dateOnly && Number.isNaN(date.getTime())) {
      throw new BadRequestException(`Invalid ${name}.`);
    }
    if (!dateOnly && !/^\d{4}-\d{2}-\d{2}T/.test(parsed)) {
      throw new BadRequestException(`Invalid ${name}.`);
    }
    if (Number.isNaN(date.getTime())) {
      throw new BadRequestException(`Invalid ${name}.`);
    }
    return date;
  }
}
