import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Schema as MongooseSchema, Types } from 'mongoose';
import { User } from './user.schema';

export type ProfileReportDocument = ProfileReport & Document;

export type ProfileReportReason =
  | 'impersonation'
  | 'offensive_content'
  | 'harassment'
  | 'hate_speech'
  | 'threats'
  | 'sexual_content'
  | 'scam'
  | 'spam'
  | 'inappropriate_profile'
  | 'other';

export type ProfileReportStatus =
  | 'pending'
  | 'under_review'
  | 'resolved'
  | 'dismissed'
  | 'withdrawn';

export type ProfileReportAction = 'warn' | 'suspend' | 'ban' | 'dismiss';

export interface ProfileReportEvidence {
  reason: ProfileReportReason;
  details?: string;
  submittedAt: Date;
}

@Schema({ timestamps: true })
export class ProfileReport {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: User.name, required: true, index: true })
  reportedUserId: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: User.name, required: true })
  reporterUserId: Types.ObjectId;

  @Prop({ required: true, maxlength: 30 })
  reportedUsername: string;

  @Prop({ required: true, maxlength: 30 })
  reporterUsername: string;

  @Prop({
    required: true,
    enum: [
      'impersonation',
      'offensive_content',
      'harassment',
      'hate_speech',
      'threats',
      'sexual_content',
      'scam',
      'spam',
      'inappropriate_profile',
      'other',
    ],
  })
  reason: ProfileReportReason;

  // A complaint can be about a profile or a single chat message. Both use the
  // same moderation queue and the same "My Complaints" history.
  @Prop({ type: String, enum: ['profile', 'message'], default: 'profile', index: true })
  reportKind: 'profile' | 'message';

  @Prop({ type: String, maxlength: 128 })
  messageId?: string;

  @Prop({ type: String, enum: ['room', 'dm'] })
  conversationType?: 'room' | 'dm';

  @Prop({ type: String, maxlength: 128 })
  conversationId?: string;

  @Prop({ type: String, maxlength: 50 })
  roomName?: string;

  @Prop({ type: String, maxlength: 500 })
  messagePreview?: string;

  @Prop({ type: String, maxlength: 30 })
  messageType?: string;

  @Prop({ type: Date })
  messageCreatedAt?: Date;

  // One open message complaint per reporter and message.
  @Prop({ type: String, unique: true, sparse: true })
  openReporterMessageKey?: string;

  @Prop({ type: String, maxlength: 2000 })
  details?: string;

  @Prop({
    type: [{
      reason: { type: String, required: true },
      details: { type: String, maxlength: 2000 },
      submittedAt: { type: Date, required: true },
    }],
    default: [],
  })
  additionalEvidence: ProfileReportEvidence[];

  @Prop({ type: Number, default: 0 })
  duplicateSubmissions: number;

  @Prop({ type: String, unique: true, sparse: true })
  openReporterTargetKey?: string;

  @Prop({ type: String })
  processingToken?: string;

  @Prop({ type: Date })
  processingStartedAt?: Date;

  @Prop({ type: String, enum: ['warn', 'suspend', 'ban', 'dismiss'] })
  processingAction?: ProfileReportAction;

  @Prop({ type: String, maxlength: 30 })
  processingModerator?: string;

  @Prop({ type: Number })
  processingDurationDays?: number;

  @Prop({ type: String, maxlength: 1000 })
  processingNote?: string;

  @Prop({ type: Boolean })
  processingNotifyReporter?: boolean;

  @Prop({
    type: String,
    enum: ['pending', 'under_review', 'resolved', 'dismissed', 'withdrawn'],
    default: 'pending',
    index: true,
  })
  status: ProfileReportStatus;

  @Prop({ type: Date })
  withdrawnAt?: Date;

  @Prop({ type: Boolean, default: false })
  hiddenFromReporter: boolean;

  @Prop({ type: Date })
  hiddenAt?: Date;

  @Prop({ type: String, maxlength: 30 })
  assignedModerator?: string;

  @Prop({ type: String, enum: ['warn', 'suspend', 'ban', 'dismiss'] })
  resolutionAction?: ProfileReportAction;

  @Prop({ type: String, maxlength: 1000 })
  resolutionNote?: string;

  @Prop({ type: String, maxlength: 30 })
  resolvedBy?: string;

  @Prop({ type: Date })
  resolvedAt?: Date;

  @Prop({ type: Date })
  suspensionExpiresAt?: Date;

  @Prop({ type: Boolean, default: true })
  notifyReporter: boolean;
}

export const ProfileReportSchema = SchemaFactory.createForClass(ProfileReport);

ProfileReportSchema.index({ status: 1, createdAt: -1 });
ProfileReportSchema.index({ reportedUserId: 1, createdAt: -1 });
