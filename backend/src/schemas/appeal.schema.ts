// backend/src/schemas/appeal.schema.ts
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export type AppealDocument = Appeal & Document;

export type AppealStatus = 'pending' | 'approved' | 'rejected';

@Schema({ timestamps: true })
export class Appeal {
    /** Username of the banned user submitting the appeal */
    @Prop({ required: true, index: true })
    username: string;

    // Legacy rows are platform appeals. Keep the existing string log IDs.
    @Prop({ type: String, enum: ['platform', 'room'], default: 'platform' })
    banType: 'platform' | 'room';

    @Prop({ type: String, required: function (this: Appeal) { return this.banType === 'room'; } })
    roomName?: string;

    @Prop({ type: String })
    roomId?: string;

    @Prop({ type: String })
    roomBanId?: string;

    /** The user's explanation of why they should be unbanned */
    @Prop({ required: true })
    reason: string;

    /** Current status of the appeal */
    @Prop({ type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending' })
    status: AppealStatus;

    @Prop({ type: String })
    banLogId?: string;

    /** Who originally issued the ban (from moderation log) */
    @Prop({ type: String })
    bannedBy?: string;

    /** Admin who reviewed and made a decision */
    @Prop({ type: String })
    reviewedBy?: string;

    /** When the review decision was made */
    @Prop({ type: Date })
    reviewedAt?: Date;

    /** Admin's note / reason for approving or rejecting */
    @Prop({ type: String })
    adminNote?: string;
}

export const AppealSchema = SchemaFactory.createForClass(Appeal);

AppealSchema.index({ username: 1, banLogId: 1 }, {
    unique: true, partialFilterExpression: { status: 'pending' }, name: 'one_pending_appeal_per_ban',
});
AppealSchema.index({ status: 1 });
AppealSchema.index({ createdAt: -1 });
