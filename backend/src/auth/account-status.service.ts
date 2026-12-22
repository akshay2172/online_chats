import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { User, UserDocument } from '../schemas/user.schema';
import { isOwnerUsername } from '../utils/platform-owner';

/**
 * Checks if a logged-in account is currently blocked (banned or suspended).
 * Used by JwtAuthGuard so an access token issued before a ban or a suspension
 * cannot keep calling the API.
 */
@Injectable()
export class AccountStatusService {
    constructor(
        @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    ) {}

    /** Returns the message to show, or null when the account can use the API. */
    async getBlockMessage(username?: string): Promise<string | null> {
        if (!username) return null;
        // Owner is never blocked
        if (isOwnerUsername(username)) return null;

        const user = await this.userModel
            .findOne({ username })
            .select('isPlatformBanned platformSuspendedUntil')
            .lean<{ isPlatformBanned?: boolean; platformSuspendedUntil?: Date } | null>();

        if (!user) return null;
        if (user.isPlatformBanned) {
            return 'Your account has been permanently banned from this platform.';
        }
        if (user.platformSuspendedUntil && new Date(user.platformSuspendedUntil).getTime() > Date.now()) {
            return `Your account is suspended until ${new Date(user.platformSuspendedUntil).toISOString()}.`;
        }
        return null;
    }
}
