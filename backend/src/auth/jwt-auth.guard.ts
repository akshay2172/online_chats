// backend/src/auth/jwt-auth.guard.ts
import {
    CanActivate,
    ExecutionContext,
    ForbiddenException,
    Injectable,
    ServiceUnavailableException,
    UnauthorizedException,
} from '@nestjs/common';
import * as jwt from 'jsonwebtoken';
import { AccountStatusService } from './account-status.service';
import { RedisService } from '../redis/redis.service';
import { checkSessionRevocation } from './session-check';

// Routes a blocked account must still be able to use
const SKIP_STATUS_CHECK = [
    '/api/auth/logout',
    '/api/auth/refresh',
    '/api/auth/refresh-token',
];

@Injectable()
export class JwtAuthGuard implements CanActivate {
    constructor(
        private readonly accountStatus: AccountStatusService,
        private readonly redisService: RedisService,
    ) {}

    async canActivate(context: ExecutionContext): Promise<boolean> {
        const request = context.switchToHttp().getRequest();
        let token: string | undefined = request.cookies?.accessToken;

        if (!token) {
            const authHeader: string | undefined = request.headers['authorization'];
            if (authHeader && authHeader.startsWith('Bearer ')) {
                token = authHeader.slice(7);
            }
        }

        if (!token) {
            throw new UnauthorizedException('Missing or invalid authentication token.');
        }

        const secret = process.env.JWT_SECRET;

        if (!secret) {
            throw new UnauthorizedException('Server misconfiguration: JWT_SECRET not set.');
        }

        let payload: any;
        try {
            payload = jwt.verify(token, secret, { algorithms: ['HS256'] });
        } catch {
            throw new UnauthorizedException('Invalid or expired token.');
        }

        if (!payload?.userId || payload.type !== 'access') {
            throw new UnauthorizedException('Invalid or expired token.');
        }

        // Attach the decoded payload as req.user so controllers can read it
        request.user = {
            userId: payload.userId,
            username: payload.username,
            isOwner: !!payload.isOwner,
            sessionId: payload.sid,
        };

        // Fail closed if revocation state cannot be checked.
        let redis: any;
        try {
            redis = this.redisService.getClient();
        } catch {
            redis = null;
        }
        const revocation = await checkSessionRevocation(redis, payload);
        if (!revocation.ok) {
            if (revocation.reason === 'unavailable') {
                throw new ServiceUnavailableException(
                    'Authentication is temporarily unavailable. Please try again.',
                );
            }
            throw new UnauthorizedException('Session has been revoked. Please log in again.');
        }

        // A token issued before a ban or a suspension must not keep working
        const path: string = (request.originalUrl || request.url || '').split('?')[0];
        // Banned users must reach the appeal routes. Suspended users also reach
        // them, but the appeal service rejects anyone who is not platform-banned;
        // only permanent platform bans are appealable. Suspensions expire
        // automatically, and staff can lift one early.
        const appealRoute = path === '/appeals' || path.startsWith('/appeals/');
        if (!request.user.isOwner && !appealRoute && !SKIP_STATUS_CHECK.includes(path)) {
            const blockMessage = await this.accountStatus.getBlockMessage(request.user.username);
            if (blockMessage) {
                throw new ForbiddenException(blockMessage);
            }
        }

        return true;
    }
}
