import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';
import { BadgeScope } from './badge.schema';

export type UserBadgeDocument = UserBadge & Document;

@Schema({ timestamps: true, collection: 'user_badges' })
export class UserBadge {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  userId: Types.ObjectId;

  @Prop({ required: true, maxlength: 64 })
  badgeCode: string;

  @Prop({ type: String, required: true, enum: ['global', 'room'], default: 'global' })
  scope: BadgeScope;

  @Prop({ type: Types.ObjectId, ref: 'Room', default: null })
  roomId: Types.ObjectId | null;

  @Prop({ type: String, maxlength: 50 })
  roomName?: string;

  @Prop({ type: Date, default: Date.now })
  earnedAt: Date;

  @Prop({ type: String, default: 'system', maxlength: 128 })
  awardedBy: string;

  @Prop({ type: String, maxlength: 50 })
  awardedByUsername?: string;

  @Prop({ type: String, maxlength: 500 })
  reason?: string;

  @Prop({ type: Boolean, default: false })
  isDisplayed: boolean;
}

export const UserBadgeSchema = SchemaFactory.createForClass(UserBadge);
// The unique index prevents duplicate global awards (roomId is stored as null)
// and duplicate room awards for the same user, badge and room.
UserBadgeSchema.index({ userId: 1, badgeCode: 1, scope: 1, roomId: 1 }, { unique: true });
UserBadgeSchema.index({ userId: 1, scope: 1, earnedAt: -1 });
UserBadgeSchema.index({ roomId: 1, scope: 1 });
