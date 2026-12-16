import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type UserStatsDocument = UserStats & Document;

@Schema({ timestamps: true, collection: 'user_stats' })
export class UserStats {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  userId: Types.ObjectId;

  @Prop({ default: 0 })
  totalMessagesSent: number;

  @Prop({ default: 0 })
  roomMessagesSent: number;

  @Prop({ default: 0 })
  directMessagesSent: number;

  @Prop({ default: 0 })
  totalReactionsReceived: number;

  @Prop({ default: 0 })
  funnyReactionsReceived: number;

  @Prop({ default: 0 })
  totalRoomsCreated: number;

  @Prop({ type: [String], default: [] })
  activeDates: string[];

  @Prop({ type: [String], default: [] })
  lateNightDates: string[];

  @Prop({ type: [String], default: [] })
  interactedUsers: string[];

  @Prop({ type: Object, default: {} })
  roomMessageCounts: Record<string, number>;

  @Prop({ type: String, default: '' })
  currentDate: string;

  @Prop({ default: 0 })
  dailyMessageCount: number;

  @Prop({ default: 0 })
  maxDailyMessages: number;

  // Last 500 applied activity-event ids make counter updates atomic and
  // idempotent on a standalone MongoDB deployment without transactions.
  @Prop({ type: [String], default: [] })
  processedEventIds: string[];
}

export const UserStatsSchema = SchemaFactory.createForClass(UserStats);
UserStatsSchema.index({ userId: 1 }, { unique: true });
