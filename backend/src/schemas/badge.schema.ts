import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export type BadgeDocument = Badge & Document;
export type BadgeScope = 'global' | 'room';
export type BadgeCategory = 'personality' | 'chat_activity' | 'social' | 'special' | 'room_achievements';
export type BadgeRarity = 'common' | 'rare' | 'epic' | 'legendary';

export interface BadgeCriteria {
  type: string;
  threshold?: number;
  period?: string;
  statKey?: string;
  cutoff?: string;
  hours?: number[];
  challengeId?: string;
  questions?: Array<{ id: string; prompt: string; options: string[] }>;
  correctAnswers?: number[];
}

@Schema({ timestamps: true, collection: 'badges' })
export class Badge {
  @Prop({ required: true, trim: true, maxlength: 64 })
  code: string;

  @Prop({ required: true, maxlength: 100 })
  name: string;

  @Prop({ required: true, maxlength: 500 })
  description: string;

  @Prop({ required: true, maxlength: 16 })
  icon: string;

  @Prop({ type: String, required: true, enum: ['personality', 'chat_activity', 'social', 'special', 'room_achievements'] })
  category: BadgeCategory;

  @Prop({ type: String, required: true, enum: ['common', 'rare', 'epic', 'legendary'], default: 'common' })
  rarity: BadgeRarity;

  @Prop({ type: String, required: true, enum: ['global', 'room'], default: 'global' })
  scope: BadgeScope;

  @Prop({ type: Object, required: true })
  criteria: BadgeCriteria;

  @Prop({ type: String, maxlength: 300 })
  hint?: string;

  @Prop({ type: Boolean, default: false })
  isSecret: boolean;

  @Prop({ type: Boolean, default: true })
  isActive: boolean;

  @Prop({ type: Number, default: 0 })
  sortOrder: number;
}

export const BadgeSchema = SchemaFactory.createForClass(Badge);
BadgeSchema.index({ code: 1 }, { unique: true });
BadgeSchema.index({ scope: 1, isActive: 1, sortOrder: 1 });
