// frontend/utils/socket.ts - HTTP-ONLY COOKIE AUTH
import { io, Socket } from 'socket.io-client';

const SOCKET_URL = process.env.NEXT_PUBLIC_SOCKET_URL || process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001';

const socket: Socket = io(SOCKET_URL, {
  autoConnect: false,
  withCredentials: true,
  reconnection: true,
  reconnectionAttempts: Infinity,
  reconnectionDelay: 1000,
  reconnectionDelayMax: 30000,
  randomizationFactor: 0.5,
  transports: ['websocket', 'polling'],
  auth: (callback) => callback({ registered: isRegisteredClient() }),
});

const isRegisteredClient = (): boolean => typeof window !== 'undefined' && (
  localStorage.getItem('registeredSession') === 'true' || !!localStorage.getItem('username')
);

const persistRestoredIdentity = (data: any) => {
  if (typeof window === 'undefined' || !data?.username) return;
  localStorage.setItem('registeredSession', 'true');
  localStorage.setItem('username', data.username);
  localStorage.setItem('gender', data.gender || 'other');
  localStorage.setItem('country', data.country || 'Unknown');
  if (data.avatar) localStorage.setItem('avatar', data.avatar);
  else localStorage.removeItem('avatar');
  localStorage.setItem('bio', data.bio || '');
  localStorage.setItem('displayName', data.displayName || data.username);
  if (data.isVerified !== undefined) localStorage.setItem('isVerified', String(data.isVerified));
};

export const connectSocket = async (): Promise<boolean> => {
  console.log('🔗 Connecting socket with cookies...');
  if (socket.connected) {
    socket.disconnect();
  }
  startTokenRefreshInterval();
  if (isRegisteredClient()) {
    const result = await refreshAccessToken();
    if (result === 'expired') {
      // The session is gone. Do not connect as a guest for a signed-in user.
      notifySessionExpired();
      return false;
    }
    socket.connect();
    return true;
  }
  socket.connect();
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

// Auth travels in httpOnly cookies. There is no client-side token to set, so
// this only reconnects the socket with the current cookie session.
export const setSocketToken = () => {
  startTokenRefreshInterval();
  if (socket.connected) {
    socket.disconnect();
    socket.connect();
  } else {
    socket.connect();
  }
};

let isRefreshing = false;
type RefreshStatus = 'ok' | 'expired' | 'error';
let pendingRefresh: Promise<RefreshStatus> | null = null;
let visibilityHooked = false;
let immediateAuthRetryUsed = false;

const apiUrl = () => (process.env.NEXT_PUBLIC_API_URL || process.env.NEXT_PUBLIC_SOCKET_URL || 'http://localhost:3001').replace(/\/+$/, '');

/** Rotate the httpOnly refresh cookie. Returns true when a new session exists. */
const refreshAccessToken = async (): Promise<RefreshStatus> => {
  try {
    const response = await fetch(`${apiUrl()}/api/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
    });
    if (response.ok) {
      const data = await response.json().catch(() => null);
      persistRestoredIdentity(data);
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

/** Restore the registered identity from the HttpOnly refresh cookie. */
export const restoreAuthenticatedSession = async (): Promise<RefreshStatus> => {
  const status = await refreshAccessToken();
  if (status === 'ok') startTokenRefreshInterval();
  return status;
};

const notifySessionExpired = (message = 'Your session has expired. Please log in again.') => {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('sessionExpired', { detail: { message } }));
  }
};

export const handleAuthExpiry = async () => {
  // A guest has no session to refresh. A refused registered-only request must
  // not end the guest session or show the session-expired screen.
  if (!isRegisteredClient()) {
    return false;
  }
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

  if (message === 'auth_account_deleted') {
    socket.disconnect();
    notifySessionExpired('Authentication failed. Please log in again.');
    return;
  }

  if (immediateAuthRetryUsed) return;
  immediateAuthRetryUsed = true;

  const refreshed = await handleAuthExpiry();
  if (refreshed) {
    // Give the cookie a moment to settle before the next handshake.
    setTimeout(() => {
      immediateAuthRetryUsed = false;
      if (!socket.connected) socket.connect();
    }, 250);
  } else {
    // A network/server error is temporary. Let Socket.IO retry and allow the
    // next auth failure to attempt refresh again.
    immediateAuthRetryUsed = false;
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
      if (!socket.connected && isRegisteredClient()) socket.connect();
    } else if (result === 'expired' && isRegisteredClient()) {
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
      if (!isRegisteredClient()) return;
      const result = await refreshAccessToken();
      if (result === 'ok' && !socket.connected) socket.connect();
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
