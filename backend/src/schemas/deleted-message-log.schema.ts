import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export type DeletedMessageLogDocument = DeletedMessageLog & Document;

export type DeletedMessageDeletionType =
  | 'self_deleted'
  | 'moderator_deleted'
  | 'admin_deleted'
  | 'owner_deleted';

export interface DeletedMessageAttachmentMetadata {
  filename?: string;
  originalName?: string;
  mimetype?: string;
  size?: number;
}

@Schema({ timestamps: true })
export class DeletedMessageLog {
  @Prop({ type: String, required: true })
  originalMessageId: string;

  @Prop({ type: String, default: '' })
  originalContent: string;

  @Prop({ type: String, default: 'text' })
  messageType: string;

  @Prop({ type: String })
  caption?: string;

  @Prop({ type: String, required: true })
  senderId: string;

  @Prop({ type: String })
  senderUsername?: string;

  @Prop({ type: String, required: true })
  senderName: string;

  @Prop({ type: String, required: true })
  deleterId: string;

  @Prop({ type: String })
  deleterUsername?: string;

  @Prop({ type: String, required: true })
  deleterName: string;

  @Prop({ type: String, required: true })
  deleterRole: string;

  @Prop({ type: String, required: true })
  roomId: string;

  @Prop({ type: String, required: true })
  roomName: string;

  @Prop({ type: Date, required: true })
  originalCreatedAt: Date;

  @Prop({ type: Date, required: true, default: Date.now })
  deletedAt: Date;

  @Prop({
    type: String,
    required: true,
    enum: ['self_deleted', 'moderator_deleted', 'admin_deleted', 'owner_deleted'],
  })
  deletionType: DeletedMessageDeletionType;

  @Prop({ type: Object })
  attachmentMetadata?: DeletedMessageAttachmentMetadata;
}

export const DeletedMessageLogSchema = SchemaFactory.createForClass(DeletedMessageLog);

DeletedMessageLogSchema.index({ originalMessageId: 1 }, { unique: true });
DeletedMessageLogSchema.index({ deletedAt: -1 });
DeletedMessageLogSchema.index({ roomId: 1 });
DeletedMessageLogSchema.index({ senderId: 1 });
DeletedMessageLogSchema.index({ deleterId: 1 });
DeletedMessageLogSchema.index({ roomId: 1, deletedAt: -1 });
