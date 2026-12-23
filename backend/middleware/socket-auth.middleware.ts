// backend/middleware/socket-auth.middleware.ts
import 'dotenv/config';
import { Socket } from 'socket.io';
import * as jwt from 'jsonwebtoken';
import { createClient } from 'redis';
import { checkSessionRevocation } from '../src/auth/session-check';
import { consumeChatQuota } from '../src/utils/chat-policy';

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
    throw new Error('JWT_SECRET environment variable is required');
}

export interface AuthenticatedSocket extends Socket {
    data: {
        user?: {
            userId: string;
            username: string | null;
            type: 'access' | 'guest';
            guestId?: string;
            sid?: string;
            iat?: number;
        };
        authError?: string; // Optional: lets the gateway know auth failed
    };
}

function parseCookies(cookieHeader?: string): Record<string, string> {
    if (!cookieHeader) return {};
    return cookieHeader.split(';').reduce((cookies, item) => {
        const [name, ...val] = item.trim().split('=');
        if (name && val) {
            cookies[name] = decodeURIComponent(val.join('='));
        }
        return cookies;
    }, {} as Record<string, string>);
}

export function extractSocketToken(handshake: any): string | null {
    const cookies = parseCookies(handshake?.headers?.cookie);
    const authorization = handshake?.headers?.authorization;
    let token =
        cookies.accessToken ||
        handshake?.auth?.token ||
        (typeof authorization === 'string' ? authorization.split(' ')[1] : undefined) ||
        null;
    // Catch stringified nulls/undefined often sent by frontend local storage.
    // Query-string tokens are intentionally not accepted: URLs leak into logs.
    if (token === 'null' || token === 'undefined' || token === '') {
        token = null;
    }
    return typeof token === 'string' ? token : null;
}

export const socketAuthMiddleware = async (socket: AuthenticatedSocket, next: Function) => {
    try {
        const cookies = parseCookies(socket.handshake.headers.cookie);
        const token = extractSocketToken(socket.handshake);
        const refreshCookie = cookies.refreshToken;
        const registeredClient = socket.handshake.auth?.registered === true;

        if (!token) {
            if (refreshCookie || registeredClient) {
                socket.data.authError = 'Access token refresh required';
                return next(new Error('auth_expired'));
            }
            console.log(`👤 Guest user connecting without token (${socket.id}) - socket-auth.middleware.ts:50`);
            socket.data.user = { userId: '', username: null, type: 'guest' };
            return next(); // ✅ Allow connection
        }
        // Verify token
        const decoded = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] }) as any;

        // A socket that presents a token must authenticate with it. A bad token
        // is refused, never silently turned into a guest identity: the client
        // refreshes the access token and reconnects as the same registered user.
        if (decoded.type !== 'access') {
            console.warn(`⚠️ Invalid token type for ${socket.id}. Refusing connection.`);
            socket.data.authError = 'Invalid token type';
            return next(new Error('auth_invalid_token'));
        }

        const revocation = await checkSessionRevocation(redisRateClient, decoded);
        if (!revocation.ok) {
            if (revocation.reason === 'unavailable') {
                socket.data.authError = 'Authentication temporarily unavailable';
                return next(new Error('auth_unavailable'));
            }
            if (revocation.reason === 'deleted') {
                socket.data.authError = 'Account has been deleted';
                return next(new Error('auth_account_deleted'));
            }
            socket.data.authError = revocation.reason === 'revoked' ? 'Session revoked' : 'Session invalidated';
            return next(new Error('auth_expired'));
        }

        // Attach user info to socket
        socket.data.user = {
            userId: decoded.userId,
            username: decoded.username,
            type: 'access',
            sid: decoded.sid,
            iat: decoded.iat,
        };

        console.log(`✅ User authenticated: ${decoded.username} (${socket.id}) - socket-auth.middleware.ts:72`);
        next();
    } catch (error: any) {
        if (error.name === 'JsonWebTokenError' || error.name === 'TokenExpiredError') {
            console.log(`⚠️ Token verification failed (${error.message}). Refusing socket ${socket.id}.`);
            socket.data.authError = error.name === 'TokenExpiredError' ? 'Token expired' : 'Invalid token';
            const reason = error.name === 'TokenExpiredError' ? 'auth_expired' : 'auth_invalid_token';
            return next(new Error(reason));
        }

        console.error('Auth middleware critical error: - socket-auth.middleware.ts:85', error);
        next(new Error('Authentication error'));
    }
};


// Shared, bounded connection quota.
const WINDOW_MS = 60000; // 1 minute

// Keep the production connection limit strict. CI runs several live suites
// against one backend and all test sockets share the runner's IP address.
const configuredConnectionLimit = Number.parseInt(
    process.env.SOCKET_RATE_LIMIT_MAX || '',
    10,
);
const MAX_CONNECTIONS =
    Number.isInteger(configuredConnectionLimit) && configuredConnectionLimit > 0
        ? configuredConnectionLimit
        : process.env.GITHUB_ACTIONS === 'true'
            ? 300
            : 20;

let redisRateClient: any = null;
try {
    const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379';
    redisRateClient = createClient({ url: redisUrl });
    redisRateClient.on('error', () => {}); // Silent catch for optional redis
    redisRateClient.connect().catch(() => {});
} catch {
    // Redis connection is optional
}

export const socketRateLimitMiddleware = async (socket: Socket, next: Function) => {
    const ip = socket.handshake.address || 'unknown';
    try {
        const allowed = await consumeChatQuota(redisRateClient, `socket_rate_limit:${ip}`, WINDOW_MS, MAX_CONNECTIONS);
        if (!allowed) return next(new Error('Rate limit: Too many connection attempts'));
        next();
    } catch {
        next(new Error('Chat temporarily unavailable'));
    }
};

// Keep automatic IP restrictions in the same shared storage as the connection quota.
export class IPBanList {
    static async banIP(ip: string, duration?: number): Promise<void> {
        if (!redisRateClient?.isReady) throw new Error('Chat policy storage unavailable');
        const key = `chat:ip-ban:${ip}`;
        if (duration) await redisRateClient.set(key, '1', { PX: duration });
        else await redisRateClient.set(key, '1');
    }

    static async isBanned(ip: string): Promise<boolean> {
        if (!redisRateClient?.isReady) throw new Error('Chat policy storage unavailable');
        return !!await redisRateClient.get(`chat:ip-ban:${ip}`);
    }

    static async markSuspicious(ip: string): Promise<void> {
        const allowed = await consumeChatQuota(redisRateClient, `chat:ip-suspicion:${ip}`, 60 * 60 * 1000, 2);
        if (!allowed) await this.banIP(ip, 60 * 60 * 1000);
    }

    static async middleware(socket: Socket, next: Function): Promise<void> {
        try {
            if (await IPBanList.isBanned(socket.handshake.address || 'unknown')) {
                return next(new Error('Your IP has been banned'));
            }
            next();
        } catch {
            next(new Error('Chat temporarily unavailable'));
        }
    }
}
