// backend/middleware/socket-auth.middleware.ts
import 'dotenv/config';
import { Socket } from 'socket.io';
import * as jwt from 'jsonwebtoken';
import { createClient } from 'redis';
import { checkSessionRevocation } from '../src/auth/session-check';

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


// Rate limiting middleware. It uses Redis when Redis is open and falls back to
// an in-memory map for this single process.
const rateLimits: Map<string, number[]> = new Map();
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
    const ip = socket.handshake.address || '127.0.0.1';
    const now = Date.now();

    if (redisRateClient && redisRateClient.isOpen) {
        try {
            const key = `socket_rate_limit:${ip}`;
            const multi = redisRateClient.multi();
            multi.zRemRangeByScore(key, 0, now - WINDOW_MS);
            multi.zAdd(key, { score: now, value: `${now}:${Math.random()}` });
            multi.zCard(key);
            multi.expire(key, 60);
            const results = await multi.exec();
            const count = results ? (results[2] as number) : 0;
            if (count > MAX_CONNECTIONS) {
                return next(new Error('Rate limit: Too many connection attempts'));
            }
            return next();
        } catch {
            // Fall through to in-memory on redis failure
        }
    }

    const userAttempts = rateLimits.get(ip) || [];
    const recentAttempts = userAttempts.filter(time => now - time < WINDOW_MS);

    if (recentAttempts.length >= MAX_CONNECTIONS) {
        return next(new Error('Rate limit: Too many connection attempts'));
    }

    recentAttempts.push(now);
    rateLimits.set(ip, recentAttempts);

    next();
};

// IP ban middleware
export class IPBanList {
    private static bannedIPs: Set<string> = new Set();
    private static suspiciousIPs: Map<string, number> = new Map();

    static banIP(ip: string, duration?: number): void {
        this.bannedIPs.add(ip);
        console.warn(`🚫 Banned IP: ${ip} - socket-auth.middleware.ts:149`);

        if (duration) {
            setTimeout(() => {
                this.bannedIPs.delete(ip);
                console.log(`✅ Unbanned IP: ${ip} - socket-auth.middleware.ts:154`);
            }, duration);
        }
    }

    static isBanned(ip: string): boolean {
        return this.bannedIPs.has(ip);
    }

    static markSuspicious(ip: string): void {
        const count = (this.suspiciousIPs.get(ip) || 0) + 1;
        this.suspiciousIPs.set(ip, count);

        // Auto-ban after 3 suspicious activities
        if (count >= 3) {
            this.banIP(ip, 60 * 60 * 1000); // Ban for 1 hour
        }
    }

    static middleware(socket: Socket, next: Function): void {
        const ip = socket.handshake.address;

        if (IPBanList.isBanned(ip)) {
            return next(new Error('Your IP has been banned'));
        }

        next();
    }
}
