import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export type ModerationHideDocument = ModerationHide & Document;

@Schema({ timestamps: true })
export class ModerationHide {
  @Prop({ required: true, enum: ['previous_report', 'moderation_log'] })
  itemType: 'previous_report' | 'moderation_log';

  @Prop({ required: true })
  itemId: string;

  @Prop({ required: true, maxlength: 30 })
  moderator: string;
}

export const ModerationHideSchema = SchemaFactory.createForClass(ModerationHide);
ModerationHideSchema.index({ itemType: 1, itemId: 1, moderator: 1 }, { unique: true });
ModerationHideSchema.index({ moderator: 1, itemType: 1, createdAt: -1 });
