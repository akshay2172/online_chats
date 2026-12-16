import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type ActivityEventDocument = ActivityEvent & Document;

@Schema({ timestamps: true, collection: 'activity_events' })
export class ActivityEvent {
  @Prop({ required: true, maxlength: 200 })
  eventKey: string;

  @Prop({ type: String, required: true, enum: ['room_message', 'dm_message', 'reaction', 'room_created'] })
  type: 'room_message' | 'dm_message' | 'reaction' | 'room_created';

  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  userId: Types.ObjectId;

  @Prop({ required: true, maxlength: 50 })
  username: string;

  @Prop({ type: Object, default: {} })
  payload: Record<string, any>;

  @Prop({ type: Date, required: true })
  occurredAt: Date;

  @Prop({ type: String, required: true, enum: ['pending', 'processing', 'processed'], default: 'pending' })
  status: 'pending' | 'processing' | 'processed';

  @Prop({ default: 0 })
  attempts: number;
}

export const ActivityEventSchema = SchemaFactory.createForClass(ActivityEvent);
ActivityEventSchema.index({ eventKey: 1 }, { unique: true });
ActivityEventSchema.index({ status: 1, createdAt: 1 });
