// backend/schemas/moderation-log.schema.ts
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export type ModerationLogDocument = ModerationLog & Document;

@Schema({ timestamps: true })
export class ModerationLog {
  @Prop({ required: true })
  action: string;

  @Prop({ required: true })
  moderator: string;

  @Prop({ required: true })
  targetUser: string;

  // Explicit target identity so guest records survive guest disconnection.
  @Prop({ type: String, enum: ['user', 'guest'], default: 'user' })
  targetType: 'user' | 'guest';

  @Prop({ type: String })
  targetId?: string;

  @Prop({ type: String })
  targetUsername?: string;

  @Prop({ type: String })
  roomName?: string;

  @Prop({ type: String })
  roomId?: string;

  @Prop({ type: String })
  reason?: string;

  @Prop({ type: String })
  relatedRecordId?: string;

  @Prop({ type: String })
  relatedReportId?: string;

  @Prop({ type: String })
  actorRole?: string;

  @Prop({ type: Date })
  expiresAt?: Date;

  @Prop({ type: String, enum: ['room', 'platform', 'report'] })
  scope?: 'room' | 'platform' | 'report';
}

export const ModerationLogSchema = SchemaFactory.createForClass(ModerationLog);

// Add indexes for efficient querying
ModerationLogSchema.index({ roomName: 1, createdAt: -1 });
ModerationLogSchema.index({ targetUser: 1 });
ModerationLogSchema.index({ targetId: 1 });
ModerationLogSchema.index({ moderator: 1 });
ModerationLogSchema.index({ relatedReportId: 1 }, { unique: true, sparse: true });
