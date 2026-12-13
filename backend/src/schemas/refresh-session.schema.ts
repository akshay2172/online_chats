import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export type RefreshSessionDocument = RefreshSession & Document;

@Schema({ timestamps: true })
export class RefreshSession {
  @Prop({ required: true, index: true })
  userId: string;

  @Prop({ required: true, unique: true, index: true })
  sessionId: string;

  // Refresh JWTs have high entropy, so a one-way SHA-256 digest is suitable
  // for indexed server-side verification and never stores the bearer token.
  @Prop({ required: true, select: false })
  tokenHash: string;

  @Prop({ select: false })
  previousTokenHash?: string;

  @Prop()
  previousTokenValidUntil?: Date;

  @Prop({ required: true })
  expiresAt: Date;

  @Prop({ default: Date.now })
  lastUsedAt: Date;

  @Prop()
  revokedAt?: Date;
}

export const RefreshSessionSchema = SchemaFactory.createForClass(RefreshSession);
RefreshSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
RefreshSessionSchema.index({ userId: 1, sessionId: 1 });
