import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { ActivityEvent, ActivityEventDocument } from '../schemas/activity-event.schema';
import { UserStats, UserStatsDocument } from '../schemas/user-stats.schema';
import { User, UserDocument } from '../schemas/user.schema';
import { FUNNY_EMOJIS } from '../badges/badge-definitions';

export interface MessageActivityInput {
  messageId: string;
  username: string;
  scope: 'room' | 'dm';
  roomId?: string | null;
  roomName?: string | null;
  occurredAt?: Date;
  otherUsers?: string[];
}

@Injectable()
export class UserStatsService {
  private readonly logger = new Logger(UserStatsService.name);

  constructor(
    @InjectModel(ActivityEvent.name) private readonly eventModel: Model<ActivityEventDocument>,
    @InjectModel(UserStats.name) private readonly statsModel: Model<UserStatsDocument>,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
  ) {}

  private async enqueue(
    eventKey: string,
    type: ActivityEvent['type'],
    username: string,
    payload: Record<string, any>,
    occurredAt = new Date(),
  ): Promise<void> {
    if (!username || username.startsWith('Guest_')) return;
    try {
      const user = await this.userModel.findOne({ username }).select('_id').lean();
      if (!user?._id) return;

      let event: ActivityEventDocument | null = null;
      try {
        event = await this.eventModel.create({
          eventKey,
          type,
          userId: user._id,
          username,
          payload,
          occurredAt,
          status: 'pending',
        });
      } catch (error: any) {
        if (error?.code !== 11000) throw error;
        event = await this.eventModel.findOne({ eventKey });
      }
      if (!event) return;
      if (event.status === 'processed') return;
      await this.applyEvent(event);
    } catch (error) {
      this.logger.error(`Failed to record activity ${eventKey}: ${(error as Error).message}`);
    }
  }

  async recordMessage(input: MessageActivityInput): Promise<void> {
    const key = `${input.scope === 'room' ? 'room-message' : 'dm-message'}:${input.messageId}`;
    await this.enqueue(
      key,
      input.scope === 'room' ? 'room_message' : 'dm_message',
      input.username,
      {
        roomId: input.roomId ? String(input.roomId) : null,
        roomName: input.roomName || null,
        otherUsers: (input.otherUsers || []).filter(Boolean),
      },
      input.occurredAt || new Date(),
    );
  }

  async recordReaction(input: {
    messageId: string;
    scope: 'room' | 'dm';
    senderUsername: string;
    reactorUsername: string;
    emoji: string;
    occurredAt?: Date;
  }): Promise<void> {
    if (!input.senderUsername || input.senderUsername === input.reactorUsername) return;
    const key = `reaction:${input.scope}:${input.messageId}:${input.emoji}:${input.reactorUsername}`;
    await this.enqueue(
      key,
      'reaction',
      input.senderUsername,
      { funny: FUNNY_EMOJIS.has(input.emoji), reactor: input.reactorUsername },
      input.occurredAt || new Date(),
    );
  }

  async recordRoomCreated(input: { roomId: string; username: string; occurredAt?: Date }): Promise<void> {
    await this.enqueue(
      `room-created:${input.roomId}`,
      'room_created',
      input.username,
      { roomId: input.roomId },
      input.occurredAt || new Date(),
    );
  }

  async getStatsByUsername(username: string): Promise<UserStats | null> {
    const user = await this.userModel.findOne({ username }).select('_id').lean();
    if (!user?._id) return null;
    return this.statsModel.findOne({ userId: user._id }).lean();
  }

  private timeZoneFor(user: any): string {
    const region = user?.preferences?.languageRegion;
    const tz = region?.timeZoneMode === 'manual' ? region?.manualTimeZone : null;
    if (typeof tz === 'string' && tz) {
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: tz }).format(new Date());
        return tz;
      } catch {
        // Fall through to UTC when the stored time zone is invalid.
      }
    }
    return 'UTC';
  }

  private localParts(date: Date, timeZone: string): { dateKey: string; hour: number } {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(date);
    const get = (type: string) => parts.find(p => p.type === type)?.value || '';
    return {
      dateKey: `${get('year')}-${get('month')}-${get('day')}`,
      hour: Number.parseInt(get('hour') || '0', 10),
    };
  }

  private async applyEvent(event: ActivityEventDocument): Promise<void> {
    const eventKey = String(event.eventKey);
    const userId = new Types.ObjectId(String(event.userId));
    await this.statsModel.updateOne(
      { userId },
      {
        $setOnInsert: {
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
          processedEventIds: [],
        },
      },
      { upsert: true },
    ).exec();

    const user = await this.userModel.findById(userId).select('preferences').lean();
    const { dateKey, hour } = this.localParts(event.occurredAt || new Date(), this.timeZoneFor(user));
    const payload = event.payload || {};
    const set: Record<string, any> = {};
    const inc = (field: string, amount = 1) => {
      set[field] = { $add: [{ $ifNull: [`$${field}`, 0] }, amount] };
    };
    const addUnique = (field: string, values: string[]) => {
      const filtered = Array.from(new Set(values.filter(v => typeof v === 'string' && v.length > 0)));
      if (!filtered.length) return;
      set[field] = { $setUnion: [{ $ifNull: [`$${field}`, []] }, filtered] };
    };

    // Active-date tracking is based on server-recorded event timestamps, not
    // any client-supplied timestamp.
    addUnique('activeDates', [dateKey]);

    if (event.type === 'room_message' || event.type === 'dm_message') {
      inc('totalMessagesSent');
      if (event.type === 'room_message') inc('roomMessagesSent');
      else inc('directMessagesSent');

      if (event.type === 'room_message' && payload.roomId) {
        const roomId = String(payload.roomId).replace(/[^a-fA-F0-9_-]/g, '');
        if (roomId) {
          const currentRoomCount = { $ifNull: [`$roomMessageCounts.${roomId}`, 0] };
          set.roomMessageCounts = {
            $mergeObjects: [
              { $ifNull: ['$roomMessageCounts', {}] },
              { [roomId]: { $add: [currentRoomCount, 1] } },
            ],
          };
        }
      }

      const lateNight = hour >= 0 && hour < 5;
      if (lateNight) addUnique('lateNightDates', [dateKey]);

      const others = Array.isArray(payload.otherUsers) ? payload.otherUsers : [];
      addUnique('interactedUsers', others.filter((name: string) => name !== event.username));

      set.currentDate = dateKey;
      set.dailyMessageCount = {
        $cond: [{ $eq: ['$currentDate', dateKey] }, { $add: [{ $ifNull: ['$dailyMessageCount', 0] }, 1] }, 1],
      };
    } else if (event.type === 'reaction') {
      inc('totalReactionsReceived');
      if (payload.funny) inc('funnyReactionsReceived');
    } else if (event.type === 'room_created') {
      inc('totalRoomsCreated');
    }

    const pipeline: any[] = [{ $set: set }];
    pipeline.push({
      $set: {
        maxDailyMessages: {
          $max: [{ $ifNull: ['$maxDailyMessages', 0] }, { $ifNull: ['$dailyMessageCount', 0] }],
        },
        processedEventIds: {
          $slice: [
            { $concatArrays: [{ $ifNull: ['$processedEventIds', []] }, [eventKey]] },
            -500,
          ],
        },
      },
    });

    // Single-document conditional update: one event can only change the
    // counters once, even if it is retried after a timeout/crash.
    await this.statsModel.updateOne(
      { userId, processedEventIds: { $ne: eventKey } },
      pipeline,
      { updatePipeline: true },
    ).exec();

    await this.eventModel.updateOne(
      { _id: event._id },
      { $set: { status: 'processed' }, $inc: { attempts: 1 } },
    ).exec();
  }
}
