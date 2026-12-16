import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';
import { BadgeScope } from './badge.schema';

export type BadgeAuditDocument = BadgeAudit & Document;

@Schema({ timestamps: true, collection: 'badge_audits' })
export class BadgeAudit {
  @Prop({ type: String, required: true, enum: ['award', 'revoke'] })
  action: 'award' | 'revoke';

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  userId: Types.ObjectId;

  @Prop({ required: true, maxlength: 50 })
  username: string;

  @Prop({ required: true, maxlength: 64 })
  badgeCode: string;

  @Prop({ type: String, required: true, enum: ['global', 'room'] })
  scope: BadgeScope;

  @Prop({ type: Types.ObjectId, ref: 'Room', default: null })
  roomId: Types.ObjectId | null;

  @Prop({ type: String, maxlength: 50 })
  roomName?: string;

  @Prop({ type: String, required: true, maxlength: 128 })
  awardedBy: string;

  @Prop({ type: String, maxlength: 50 })
  actorUsername: string;

  @Prop({ type: String, maxlength: 500 })
  reason?: string;
}

export const BadgeAuditSchema = SchemaFactory.createForClass(BadgeAudit);
BadgeAuditSchema.index({ userId: 1, createdAt: -1 });
BadgeAuditSchema.index({ badgeCode: 1, createdAt: -1 });
