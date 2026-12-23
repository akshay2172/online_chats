// backend/schemas/room-ban.schema.ts
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export type RoomBanDocument = RoomBan & Document;

@Schema({ timestamps: true })
export class RoomBan {
    @Prop({ required: true })
    roomName: string;

    @Prop({ required: true })
    username: string;

    // Unified target identity. Registered users have targetType "user", guests
    // have targetType "guest" and targetId set to the server-issued guest ID.
    @Prop({ type: String, enum: ['user', 'guest'], default: 'user' })
    targetType: 'user' | 'guest';

    @Prop({ type: String })
    targetId?: string;

    // Username snapshot at the time of the moderation action.
    @Prop({ type: String })
    targetUsername?: string;

    @Prop({ required: true })
    bannedBy: string;

    @Prop({ type: Number })
    bannedByWeight?: number;

    @Prop()
    reason?: string;

    @Prop({ type: String, enum: ['temporary', 'permanent'], default: 'permanent' })
    banType: 'temporary' | 'permanent';

    @Prop()
    expiresAt?: Date;

    @Prop({ default: true })
    isActive: boolean;

    // Hashed abuse-prevention signals for guest platform bans. Raw IP addresses
    // and session tokens are never stored.
    @Prop({ type: String })
    ipHash?: string;

    @Prop({ type: String })
    fingerprint?: string;
}

export const RoomBanSchema = SchemaFactory.createForClass(RoomBan);

RoomBanSchema.index({ roomName: 1, username: 1 });
RoomBanSchema.index({ targetId: 1, roomName: 1 });
RoomBanSchema.index({ fingerprint: 1, roomName: 1 });
RoomBanSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
RoomBanSchema.index({ isActive: 1 });
