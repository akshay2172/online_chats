// frontend/utils/socket.ts - HTTP-ONLY COOKIE AUTH
import { io, Socket } from 'socket.io-client';

const SOCKET_URL = process.env.NEXT_PUBLIC_SOCKET_URL || 'http://localhost:3001';

const socket: Socket = io(SOCKET_URL, {
  autoConnect: false,
  withCredentials: true,
  reconnection: true,
  reconnectionAttempts: 10,
  reconnectionDelay: 1000,
  reconnectionDelayMax: 5000,
  randomizationFactor: 0.5,
  transports: ['websocket', 'polling'],
});

export const connectSocket = () => {
  console.log('🔗 Connecting socket with cookies...');
  if (socket.connected) {
    socket.disconnect();
  }
  socket.connect();
  startTokenRefreshInterval();
  return true;
};

export const isAuthenticated = (): boolean => {
  // Username stored for UI; real auth is verified via httpOnly cookie on server
  return !!localStorage.getItem('username');
};

export const getStoredUsername = (): string | null => {
  return localStorage.getItem('username');
};

export const disconnectSocket = () => {
  stopTokenRefreshInterval();
  socket.disconnect();
};

export const setSocketToken = (token?: string) => {
  startTokenRefreshInterval();
  if (socket.connected) {
    socket.disconnect();
    socket.connect();
  } else {
    socket.connect();
  }
};

let isRefreshing = false;
let pendingRefresh: Promise<'ok' | 'expired' | 'error'> | null = null;
let visibilityHooked = false;
let immediateAuthRetryUsed = false;

const apiUrl = () => process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001';

/** Rotate the httpOnly refresh cookie. Returns true when a new session exists. */
const refreshAccessToken = async (): Promise<'ok' | 'expired' | 'error'> => {
  try {
    const response = await fetch(`${apiUrl()}/api/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
    });
    if (response.ok) {
      console.log('✅ Token refreshed successfully via cookie');
      return 'ok';
    }
    if (response.status === 401 || response.status === 403) return 'expired';
    const errorData = await response.json().catch(() => ({}));
    console.error('❌ Token refresh endpoint returned error:', response.status, errorData);
    return 'error';
  } catch (err) {
    console.error('❌ Token refresh fetch failed:', err);
    return 'error';
  }
};

const notifySessionExpired = (message = 'Your session has expired. Please log in again.') => {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('sessionExpired', { detail: { message } }));
  }
};

export const handleAuthExpiry = async () => {
  if (isRefreshing && pendingRefresh) {
    console.log('🔄 Token refresh already in progress, waiting for it');
    return (await pendingRefresh) === 'ok';
  }

  isRefreshing = true;
  console.log('🔄 Attempting to refresh access token via httpOnly cookie...');
  pendingRefresh = refreshAccessToken();
  const result = await pendingRefresh;
  isRefreshing = false;
  pendingRefresh = null;

  if (result === 'ok') {
    // Reconnect socket with the refreshed cookie.
    socket.disconnect();
    socket.connect();
    return true;
  }

  if (result === 'expired') {
    // Refresh token is expired or revoked. Do not fall back to a guest identity;
    // stop the socket and let the UI ask the user to log in.
    socket.disconnect();
    notifySessionExpired();
  }
  return false;
};

// A socket that presents an expired token is refused by the server. Refresh the
// session and reconnect as the same user instead of becoming a guest.
socket.on('connect_error', async (error: Error) => {
  const message = error?.message || '';
  const authFailure = message.startsWith('auth_');
  if (!authFailure) return;

  if (message === 'auth_account_deleted' || message === 'auth_invalid_token') {
    socket.disconnect();
    notifySessionExpired('Authentication failed. Please log in again.');
    return;
  }

  if (immediateAuthRetryUsed) {
    socket.disconnect();
    notifySessionExpired();
    return;
  }
  immediateAuthRetryUsed = true;

  const refreshed = await handleAuthExpiry();
  if (refreshed) {
    // Give the cookie a moment to settle before the next handshake.
    setTimeout(() => {
      immediateAuthRetryUsed = false;
      if (!socket.connected) socket.connect();
    }, 250);
  }
});

socket.on('connect', () => {
  immediateAuthRetryUsed = false;
});

let tokenRefreshInterval: ReturnType<typeof setInterval> | null = null;

export const startTokenRefreshInterval = () => {
  stopTokenRefreshInterval();

  // Refresh every 12 minutes (token expires in 15m, so refresh 3 min early)
  tokenRefreshInterval = setInterval(async () => {
    const result = await refreshAccessToken();
    if (result === 'ok') {
      console.log('🔄 Token proactively refreshed via httpOnly cookie');
    } else if (result === 'expired' && localStorage.getItem('username')) {
      // A signed-in user must not quietly continue as a guest.
      socket.disconnect();
      notifySessionExpired();
    }
  }, 12 * 60 * 1000); // 12 minutes

  // Browser timers are throttled in background tabs. Refresh when the tab is
  // active again so a long-lived connection does not wake up with a stale token.
  if (!visibilityHooked && typeof document !== 'undefined' && typeof window !== 'undefined') {
    visibilityHooked = true;
    const onVisible = async () => {
      if (document.visibilityState !== 'visible') return;
      if (!localStorage.getItem('username')) return;
      if (socket.connected) return;
      const result = await refreshAccessToken();
      if (result === 'ok') socket.connect();
      else if (result === 'expired') notifySessionExpired();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onVisible);
  }
};

export const stopTokenRefreshInterval = () => {
  if (tokenRefreshInterval) {
    clearInterval(tokenRefreshInterval);
    tokenRefreshInterval = null;
  }
};

export default socket;