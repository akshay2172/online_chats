import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Schema as MongooseSchema, Types } from 'mongoose';
import { User } from './user.schema';

export type ProblemReportDocument = ProblemReport & Document & {
  createdAt: Date;
  updatedAt: Date;
};

export type ProblemReportCategory =
  | 'bug_technical'
  | 'performance'
  | 'ui_design'
  | 'login_auth'
  | 'direct_message'
  | 'room_community'
  | 'messaging'
  | 'notification'
  | 'file_upload'
  | 'security'
  | 'other';

export type ProblemReportStatus =
  | 'pending'
  | 'under_review'
  | 'in_progress'
  | 'resolved'
  | 'rejected'
  | 'duplicate';

export const PROBLEM_REPORT_CATEGORIES: ProblemReportCategory[] = [
  'bug_technical',
  'performance',
  'ui_design',
  'login_auth',
  'direct_message',
  'room_community',
  'messaging',
  'notification',
  'file_upload',
  'security',
  'other',
];

export const PROBLEM_REPORT_STATUSES: ProblemReportStatus[] = [
  'pending',
  'under_review',
  'in_progress',
  'resolved',
  'rejected',
  'duplicate',
];

export interface ProblemReportAttachment {
  fileId: string;
  filename: string;
  storedName: string;
  mimetype: string;
  size: number;
  uploadedAt: Date;
}

export interface ProblemReportDiagnostics {
  browser?: string;
  browserVersion?: string;
  os?: string;
  deviceType?: string;
  appVersion?: string;
  currentPage?: string;
  submittedAt?: Date;
}

export interface ProblemReportInternalNote {
  note: string;
  author: string;
  createdAt: Date;
}

export interface ProblemReportPublicResponse {
  message: string;
  author: string;
  createdAt: Date;
}

export interface ProblemReportHistoryEntry {
  action: string;
  actor: string;
  fromStatus?: ProblemReportStatus;
  toStatus?: ProblemReportStatus;
  note?: string;
  publicResponse?: string;
  duplicateOf?: string;
  assignedTo?: string;
  at: Date;
}

@Schema({ timestamps: true })
export class ProblemReport {
  @Prop({ required: true, unique: true, maxlength: 40 })
  reportId: string;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: User.name, required: true, index: true })
  reporterId: Types.ObjectId;

  @Prop({ required: true, maxlength: 30 })
  reporterUsername: string;

  @Prop({ required: true, enum: PROBLEM_REPORT_CATEGORIES, index: true })
  category: ProblemReportCategory;

  @Prop({ required: true, maxlength: 150 })
  title: string;

  @Prop({ required: true, maxlength: 5000 })
  description: string;

  @Prop({ type: String, maxlength: 5000 })
  stepsToReproduce?: string;

  @Prop({ type: String, maxlength: 3000 })
  expectedBehaviour?: string;

  @Prop({ type: String, maxlength: 3000 })
  actualBehaviour?: string;

  @Prop({
    type: [{
      fileId: { type: String, required: true },
      filename: { type: String, required: true, maxlength: 160 },
      storedName: { type: String, required: true },
      mimetype: { type: String, required: true },
      size: { type: Number, required: true },
      uploadedAt: { type: Date, required: true },
    }],
    default: [],
  })
  attachments: ProblemReportAttachment[];

  @Prop({ type: Object, default: {} })
  diagnostics: ProblemReportDiagnostics;

  @Prop({ required: true, enum: PROBLEM_REPORT_STATUSES, default: 'pending', index: true })
  status: ProblemReportStatus;

  @Prop({ type: String, maxlength: 30 })
  assignedTo?: string;

  @Prop({ type: String, maxlength: 40 })
  duplicateOf?: string;

  @Prop({
    type: [{
      note: { type: String, required: true, maxlength: 2000 },
      author: { type: String, required: true, maxlength: 30 },
      createdAt: { type: Date, required: true },
    }],
    default: [],
  })
  internalNotes: ProblemReportInternalNote[];

  @Prop({
    type: [{
      message: { type: String, required: true, maxlength: 2000 },
      author: { type: String, required: true, maxlength: 30 },
      createdAt: { type: Date, required: true },
    }],
    default: [],
  })
  publicResponses: ProblemReportPublicResponse[];

  @Prop({ type: String, maxlength: 2000 })
  publicResponse?: string;

  @Prop({
    type: [{
      action: { type: String, required: true },
      actor: { type: String, required: true, maxlength: 30 },
      fromStatus: { type: String },
      toStatus: { type: String },
      note: { type: String, maxlength: 2000 },
      publicResponse: { type: String, maxlength: 2000 },
      duplicateOf: { type: String, maxlength: 40 },
      assignedTo: { type: String, maxlength: 30 },
      at: { type: Date, required: true },
    }],
    default: [],
  })
  history: ProblemReportHistoryEntry[];

  @Prop({ type: Date })
  resolvedAt?: Date;
}

export const ProblemReportSchema = SchemaFactory.createForClass(ProblemReport);

ProblemReportSchema.index({ reporterId: 1, createdAt: -1 });
ProblemReportSchema.index({ status: 1, createdAt: -1 });
ProblemReportSchema.index({ category: 1, createdAt: -1 });
ProblemReportSchema.index({ createdAt: -1 });
