import { useOverlay } from '../../utils/useOverlay';
import RoomAppeals from '../../components/RoomAppeals';
// frontend/pages/room/[id].tsx
import { useEffect, useState, useCallback, useRef } from 'react';
import { useRouter } from 'next/router';
import socket, { connectSocket, handleAuthExpiry, restoreAuthenticatedSession } from '../../utils/socket';
import { useChatAppearance } from '../../utils/useChatAppearance';
import AppearancePicker from '../../components/AppearancePicker';
import ChatWindow from '../../components/ChatWindow';
import MessageInput from '../../components/MessageInput';
import UserList from '../../components/UserList';
import UserToast from '../../components/UserToast';
import TypingIndicator from '../../components/TypingIndicator';
import SearchPanel from '../../components/SearchPanel';
import { Search, X, Users, Menu, MessageCircle, Filter } from 'lucide-react';

import SidebarMenu from '../../components/SidebarMenu';
import type { MessageNotificationMode } from '../../components/NotificationSettings';
import { useLanguageRegion } from '../_app';
import DMFloatingCard from '../../components/DMFloatingCard';
import { SearchMessage, SearchFilters, SearchScope } from '../../components/SearchPanel';
import { getInviteLink, isLocalInviteLink } from '../../utils/invite-link';
import { resolveMediaUrl } from '../../utils/media-url';
import { useBadgeProfiles } from '../../utils/badge-api';
import { getSearchFilterUsers } from '../../utils/dm-search-users';

const API_BASE_URL = (
    process.env.NEXT_PUBLIC_API_URL ||
    process.env.NEXT_PUBLIC_SOCKET_URL ||
    'http://localhost:3001'
).replace(/\/+$/, '');

const showBrowserNotification = (title: string, body: string, path: string) => {
    if (typeof window === 'undefined' || !document.hidden || !('Notification' in window)) return;
    if (window.Notification.permission !== 'granted') return;

    const notification = new window.Notification(title, { body: body.slice(0, 180) });
    notification.onclick = () => {
        window.focus();
        window.location.assign(path);
        notification.close();
    };
};

interface SearchTarget {
    type: 'room' | 'dm';
    id: string;
    label?: string;
    otherUser?: { username: string; displayName?: string; avatar?: string };
}

interface SavedSearchSession {
    open: boolean;
    query: string;
    filters: SearchFilters;
    scope: SearchScope;
    results: SearchMessage[];
    hasMore: boolean;
    scrollTop: number;
    target: SearchTarget | null;
}

const searchSessionKey = (username: string) => `chat-search-state:${username || 'guest'}`;

const readSearchSession = (username: string): SavedSearchSession | null => {
    if (typeof window === 'undefined') return null;
    try {
        const raw = window.sessionStorage.getItem(searchSessionKey(username));
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return null;
        return parsed as SavedSearchSession;
    } catch {
        return null;
    }
};

const writeSearchSession = (username: string, session: SavedSearchSession) => {
    if (typeof window === 'undefined') return;
    try {
        window.sessionStorage.setItem(searchSessionKey(username), JSON.stringify(session));
    } catch {
        // Session storage can be unavailable in private mode; search still works.
    }
};

const GUEST_SESSION_KEY = 'guestSession';

const readGuestSession = (): { guestId: string; guestToken: string } | null => {
    if (typeof window === 'undefined') return null;
    if (localStorage.getItem('registeredSession') === 'true' || localStorage.getItem('username')) return null;
    try {
        const raw = window.sessionStorage.getItem(GUEST_SESSION_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed.guestId !== 'string' || typeof parsed.guestToken !== 'string') return null;
        return { guestId: parsed.guestId, guestToken: parsed.guestToken };
    } catch {
        return null;
    }
};

const saveGuestSession = (data: { guestId?: string; guestToken?: string }) => {
    if (typeof window === 'undefined') return;
    if (!data?.guestId || !data?.guestToken) return;
    try {
        window.sessionStorage.setItem(GUEST_SESSION_KEY, JSON.stringify({
            guestId: data.guestId,
            guestToken: data.guestToken,
        }));
    } catch {
        // Session storage can be unavailable; the server still issues a fresh session.
    }
};

const clearGuestSession = () => {
    if (typeof window === 'undefined') return;
    try { window.sessionStorage.removeItem(GUEST_SESSION_KEY); } catch { /* ignore */ }
};

const guestJoinAuth = () => {
    const session = readGuestSession();
    return session ? { guestId: session.guestId, guestToken: session.guestToken } : {};
};

const clearSearchSession = (username: string) => {
    if (typeof window === 'undefined') return;
    try {
        window.sessionStorage.removeItem(searchSessionKey(username));
    } catch {
        // ignore
    }
};

interface User {
    name: string;
    displayName?: string;
    gender: 'male' | 'female' | 'other';
    country: string;
    isActive?: boolean;
    avatar?: string;
    status?: 'online' | 'away' | 'busy' | 'offline';
    role?: 'owner' | 'moderator' | 'member';
    globalRole?: 'admin' | 'global_mod' | 'user';
    bio?: string;
}

interface Message {
    _id?: string;
    id?: string | number;
    sender: string;
    senderDisplayName?: string;
    message: string;
    reactions?: Array<{ emoji: string; users: string[] }>;
    replyTo?: string | null;
    isReported?: boolean;
    isRead?: boolean;
    readBy?: string[];
    isEdited?: boolean;
    editedAt?: string;
    isPinned?: boolean;
    messageType?: 'text' | 'file' | 'image' | 'voice' | 'gif' | 'sticker';
    fileData?: any;
    gifData?: any;
    mentions?: string[];
}

export default function Room() {
    const router = useRouter();
    const { formatDate, t } = useLanguageRegion();
    const rawRoomId = router.query.id;
    const id = typeof rawRoomId === 'string' ? rawRoomId.trim() : '';
    const [activeUsername, setActiveUsername] = useState<string>('');
    const activeUsernameRef = useRef(activeUsername);
    const notificationModeRef = useRef<MessageNotificationMode>('all');

    const [clearableRoom, setClearableRoom] = useState('');
    const [messages, setMessages] = useState<Message[]>([]);
    const roomHistoryOffsetRef = useRef(0);
    const [hasMoreRoomMessages, setHasMoreRoomMessages] = useState(false);
    const [users, setUsers] = useState<User[]>([]);
    const [rooms, setRooms] = useState<any[]>([]);
    const [toasts, setToasts] = useState<{ id: number; text: string }[]>([]);
    const [replyingTo, setReplyingTo] = useState<Message | null>(null);
    const [typingUsers, setTypingUsers] = useState<string[]>([]);
    const typingTimeoutsRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
    const [isConnected, setIsConnected] = useState(false);
    const [pinnedMessages, setPinnedMessages] = useState<Message[]>([]);
    const [isInitializing, setIsInitializing] = useState(true);
    const [unreadCount, setUnreadCount] = useState(0);
    const [notificationUnreadCount, setNotificationUnreadCount] = useState(0);
    const [searchResults, setSearchResults] = useState<SearchMessage[]>([]);
    const [searchHasMore, setSearchHasMore] = useState(false);
    const [showSearch, setShowSearch] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [isSearching, setIsSearching] = useState(false);
    const [searchQueryText, setSearchQueryText] = useState('');
    const [searchFilters, setSearchFilters] = useState<SearchFilters>({});
    const [searchScope, setSearchScope] = useState<SearchScope>('conversation');
    const [searchScrollTop, setSearchScrollTop] = useState(0);
    const [searchTarget, setSearchTarget] = useState<SearchTarget | null>(null);
    const searchOpenSavedRef = useRef(false);
    const skipSearchRestoreRef = useRef(false);
    const pendingRoomJumpRef = useRef<string | null>(null);
    const pendingDMJumpRef = useRef<{ conversationId: string; messageId: string } | null>(null);
    const dmJumpLockRef = useRef<{ conversationId: string; until: number } | null>(null);
    const lastRequestedJumpRef = useRef<string>('');
    const lastRequestedDMJumpRef = useRef<string>('');
    const [dmJumpTarget, setDmJumpTarget] = useState<{ conversationId: string; messageId: string; nonce: number } | null>(null);
    const [deniedRoom, setDeniedRoom] = useState('');
    useEffect(() => { setDeniedRoom(''); }, [id]);
    const [joinedRoom, setJoinedRoom] = useState<string | null>(null);
    const [dmConversationsLoaded, setDmConversationsLoaded] = useState(false);
    const [unreadMessageId, setUnreadMessageId] = useState<string | null>(null);
    const [showUserList, setShowUserList] = useState(false);
    const [desktop, setDesktop] = useState(false);
    const usersPanel = useOverlay<HTMLDivElement>(showUserList && !desktop, () => setShowUserList(false));
    const [isSidebarOpen, setIsSidebarOpen] = useState(false);
    const lastNotificationJumpRef = useRef<string | null>(null);
    const notificationCountRequestVersionRef = useRef(0);
    const chatIsAtBottomRef = useRef(false);
    const roomReadPendingRef = useRef(false);
    const roomReadPendingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const roomAppearance = useChatAppearance('room', joinedRoom === id ? id : '', activeUsername);
    const [pickerRoom, setPickerRoom] = useState('');
    const [isGuest, setIsGuest] = useState(true);
    const [sessionExpired, setSessionExpired] = useState(false);
    const [roomCountInfo, setRoomCountInfo] = useState<{ created: number; limit: number } | undefined>(undefined);
    const [roomBans, setRoomBans] = useState<any[]>([]);
    const [roomMutes, setRoomMutes] = useState<any[]>([]);
    const [currentRoomInfo, setCurrentRoomInfo] = useState<{ name?: string; displayName?: string; description?: string; type?: string; avatar?: string } | null>(null);

    const [siteUsers, setSiteUsers] = useState<any[]>([]);
    
    const [localQuery, setLocalQuery] = useState<{ username: string; gender: string; country: string; avatar?: string; bio?: string; displayName?: string; status?: string; age?: number } | null>(null);

    // DM State
    const [dmConversations, setDmConversations] = useState<any[]>([]);
    const [activeDMConversation, setActiveDMConversation] = useState<any>(null);
    const activeDMConversationRef = useRef<any>(null);
    const [dmMessages, setDmMessages] = useState<any[]>([]);
    const badgeProfiles = useBadgeProfiles([
        activeUsername,
        ...users.map((user: any) => user?.name).filter(Boolean),
        ...messages.map((msg: any) => msg?.sender).filter(Boolean),
        ...dmMessages.map((msg: any) => msg?.sender).filter(Boolean),
        ...dmConversations.map((conv: any) => conv?.otherUser?.username).filter(Boolean),
    ], id);

    const [inviteModalTargetUsername, setInviteModalTargetUsername] = useState<string | null>(null);
    const [dmUnreadTotal, setDmUnreadTotal] = useState(0);
    const [showDMCard, setShowDMCard] = useState(false);
    const [dmBlockedInfo, setDmBlockedInfo] = useState<{
        targetUsername: string;
        direction: 'blockedByTarget' | 'blockedByYou' | 'privacy';
        message: string;
        targetUser?: { username: string; avatar?: string; displayName?: string; status?: string };
    } | null>(null);

    // Friends State
    const [friends, setFriends] = useState<any[] | null>(null);
    const [friendRequests, setFriendRequests] = useState<any[]>([]);
    const [blockedUsers, setBlockedUsers] = useState<string[]>([]);


    const currentUserData = users.find(u => u.name === activeUsername);
    const currentUserRole = currentUserData?.role || 'member';

    // Keep ref updated to avoid stale closures in window event listeners
    useEffect(() => {
        activeUsernameRef.current = activeUsername;
    }, [activeUsername]);

    useEffect(() => {
        activeDMConversationRef.current = activeDMConversation;
    }, [activeDMConversation]);

    useEffect(() => {
        if (!activeUsername || isGuest) return;

        let active = true;
        const token = localStorage.getItem('accessToken');
        fetch(`${API_BASE_URL}/api/auth/notification-settings`, {
            credentials: 'include',
            headers: token ? { Authorization: `Bearer ${token}` } : {},
            cache: 'no-store',
        })
            .then(async response => {
                const data = await response.json();
                if (!response.ok) throw new Error(data.message || 'Could not load notification settings.');
                if (
                    active &&
                    (data.notificationMode === 'all' || data.notificationMode === 'mentions_and_dms' || data.notificationMode === 'nothing')
                ) {
                    notificationModeRef.current = data.notificationMode;
                }
            })
            .catch(error => {
                console.error('Could not load notification settings:', error);
            });

        return () => {
            active = false;
        };
    }, [activeUsername, isGuest]);

    const handleNotificationModeChange = useCallback((mode: MessageNotificationMode) => {
        notificationModeRef.current = mode;
    }, []);

    useEffect(() => {
        if (!activeUsername) {
            notificationCountRequestVersionRef.current += 1;
            setNotificationUnreadCount(0);
            return;
        }

        let isActive = true;
        const fetchNotificationUnreadCount = async () => {
            const requestVersion = notificationCountRequestVersionRef.current;
            try {
                const apiUrl = (
                    process.env.NEXT_PUBLIC_API_URL ||
                    process.env.NEXT_PUBLIC_SOCKET_URL ||
                    'http://localhost:3001'
                ).replace(/\/+$/, '');
                const response = await fetch(`${apiUrl}/api/notifications/${encodeURIComponent(activeUsername)}`, {
                    credentials: 'include',
                    cache: 'no-store',
                });
                if (!response.ok) return;

                const data = await response.json();
                if (isActive && requestVersion === notificationCountRequestVersionRef.current) {
                    setNotificationUnreadCount(Math.max(0, Number(data.unreadCount) || 0));
                }
            } catch (error) {
                console.error('Failed to fetch notification unread count:', error);
            }
        };

        fetchNotificationUnreadCount();
        const interval = setInterval(fetchNotificationUnreadCount, 30000);

        return () => {
            isActive = false;
            clearInterval(interval);
        };
    }, [activeUsername]);

    // Identity comes from the authenticated backend session (or tab-scoped guest
    // storage). URL query parameters are never trusted for identity or profile.
    useEffect(() => {
        if (!router.isReady) return;
        let active = true;

        const applyProfile = (username: string) => {
            if (!active || !username) return;
            const ageValue = localStorage.getItem('age');
            setLocalQuery({
                username,
                gender: localStorage.getItem('gender') || 'other',
                country: localStorage.getItem('country') || 'Unknown',
                avatar: localStorage.getItem('avatar') || undefined,
                bio: localStorage.getItem('bio') || undefined,
                displayName: localStorage.getItem('displayName') || undefined,
                status: localStorage.getItem('status') || undefined,
                age: ageValue ? Number(ageValue) : undefined,
            });
            if (!activeUsernameRef.current) setActiveUsername(username);
        };

        const readGuestIdentity = (): { username: string; gender: string; country: string } | null => {
            try {
                const raw = window.sessionStorage.getItem('guestIdentity');
                if (!raw) return null;
                const parsed = JSON.parse(raw);
                if (!parsed || typeof parsed.username !== 'string' || !parsed.username.trim()) return null;
                const gender = parsed.gender === 'male' || parsed.gender === 'female' || parsed.gender === 'other'
                    ? parsed.gender
                    : 'other';
                return {
                    username: parsed.username.trim(),
                    gender,
                    country: typeof parsed.country === 'string' && parsed.country ? parsed.country : 'Unknown',
                };
            } catch {
                return null;
            }
        };

        const hasRegisteredHint = localStorage.getItem('registeredSession') === 'true' ||
            !!localStorage.getItem('accessToken') ||
            !!localStorage.getItem('username');

        const applyGuest = (): boolean => {
            const guest = readGuestIdentity();
            if (!guest) return false;
            if (!active) return true;
            setLocalQuery({ ...guest, username: guest.username });
            if (!activeUsernameRef.current) setActiveUsername(guest.username);
            return true;
        };

        const resolveIdentity = async () => {
            // A guest tab has no registered hint and carries its tab-scoped guest identity.
            if (!hasRegisteredHint && readGuestIdentity()) {
                applyGuest();
                return;
            }
            // Always verify with the backend. The httpOnly refresh cookie is the
            // authoritative source for a returning registered user.
            const status = await restoreAuthenticatedSession();
            if (!active) return;
            const restoredUsername = localStorage.getItem('username') || '';
            if (status === 'ok' && restoredUsername) {
                applyProfile(restoredUsername);
                return;
            }
            if (status === 'expired') {
                localStorage.removeItem('registeredSession');
                localStorage.removeItem('username');
                localStorage.removeItem('gender');
                localStorage.removeItem('country');
                localStorage.removeItem('avatar');
                localStorage.removeItem('bio');
                localStorage.removeItem('displayName');
            }
            if (applyGuest()) return;
            // A network failure with a cached registered username may still use the cache,
            // but the socket join itself is authorised by the server session.
            if (status === 'error' && hasRegisteredHint && restoredUsername) {
                applyProfile(restoredUsername);
                return;
            }
            if (active) router.push('/');
        };

        void resolveIdentity();
        return () => { active = false; };
    }, [router.isReady]);

    // Track if we've already sent a join request to prevent duplicates
    const hasJoinedRef = useRef(false);
    const searchTimeoutRef = useRef<any>(null);

    // Reset join tracking when room ID changes
    useEffect(() => {
        hasJoinedRef.current = false;
        setJoinedRoom(null);
        setPickerRoom('');
        pendingRoomJumpRef.current = null;
        lastRequestedJumpRef.current = '';
        setTypingUsers([]);
        setRoomBans([]);
        setRoomMutes([]);
    }, [id]);

    useEffect(() => {
        const desktopQuery = window.matchMedia('(min-width: 1024px)');
        const syncUserListVisibility = () => {
            setDesktop(desktopQuery.matches);
            setShowUserList(desktopQuery.matches);
        };

        syncUserListVisibility();
        desktopQuery.addEventListener('change', syncUserListVisibility);
        return () => desktopQuery.removeEventListener('change', syncUserListVisibility);
    }, []);

    const addToast = useCallback((text: string) => {
        if (!text) return;
        // Do not stack the same toast twice when two events report one result.
        setToasts((prev: any) => prev.some(t => t.text === text)
            ? prev
            : [...prev, { id: Date.now() + Math.random(), text }]);
    }, []);

    const handleChatAtBottomChange = useCallback((isAtBottom: boolean) => {
        chatIsAtBottomRef.current = isAtBottom;
        if (!isAtBottom || document.visibilityState !== 'visible' || !id || roomReadPendingRef.current) return;

        const username = activeUsernameRef.current;
        const hasUnreadMessages = messages.some(message =>
            message.sender !== username && !message.readBy?.includes(username)
        );
        if (!hasUnreadMessages) return;

        roomReadPendingRef.current = true;
        socket.emit('markRoomAsRead', { room: id });
        if (roomReadPendingTimeoutRef.current) clearTimeout(roomReadPendingTimeoutRef.current);
        roomReadPendingTimeoutRef.current = setTimeout(() => {
            roomReadPendingRef.current = false;
            roomReadPendingTimeoutRef.current = null;
        }, 5000);
    }, [id, messages]);

    useEffect(() => {
        const handleVisibilityChange = () => {
            if (document.visibilityState === 'visible' && chatIsAtBottomRef.current) {
                handleChatAtBottomChange(true);
            }
        };
        document.addEventListener('visibilitychange', handleVisibilityChange);
        return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
    }, [handleChatAtBottomChange]);

    useEffect(() => {
        chatIsAtBottomRef.current = false;
        roomReadPendingRef.current = false;
        return () => {
            if (roomReadPendingTimeoutRef.current) {
                clearTimeout(roomReadPendingTimeoutRef.current);
                roomReadPendingTimeoutRef.current = null;
            }
        };
    }, [id]);

    useEffect(() => {
        const expiries = [...roomBans, ...roomMutes]
            .map(item => item.expiresAt ? new Date(item.expiresAt).getTime() : Number.POSITIVE_INFINITY)
            .filter(expiry => Number.isFinite(expiry) && expiry > Date.now());
        if (expiries.length === 0) return;

        const timeout = setTimeout(() => {
            const now = Date.now();
            setRoomBans(prev => prev.filter(item => !item.expiresAt || new Date(item.expiresAt).getTime() > now));
            setRoomMutes(prev => prev.filter(item => !item.expiresAt || new Date(item.expiresAt).getTime() > now));
        }, Math.max(0, Math.min(...expiries) - Date.now()));

        return () => clearTimeout(timeout);
    }, [roomBans, roomMutes]);

    const handleNotificationUnreadCountChange = useCallback((count: number) => {
        notificationCountRequestVersionRef.current += 1;
        setNotificationUnreadCount(Math.max(0, Math.trunc(count)));
    }, []);

    // A revoked or expired refresh token ends the session; never continue as a guest.
    useEffect(() => {
        const onSessionExpired = (event: Event) => {
            const detail = (event as CustomEvent).detail;
            setSessionExpired(true);
            if (detail?.message) addToast(detail.message);
        };
        window.addEventListener('sessionExpired', onSessionExpired);
        return () => window.removeEventListener('sessionExpired', onSessionExpired);
    }, [addToast]);

    // Connect socket and set up event listeners
    useEffect(() => {
        if (!id || !localQuery?.username) return;

            // Reset join flag when navigating to a different room so we attempt to join it.
            hasJoinedRef.current = false;

            if (!socket.connected) {
                connectSocket();
            }

            const onConnect = () => {
                setIsConnected(true);
                setIsInitializing(false);

                if (!hasJoinedRef.current) {
                    // We join using localQuery.username. Server will confirm actual name.
                    socket.emit('joinRoom', {
                        room: id,
                        username: localQuery.username,
                        gender: localQuery.gender,
                        country: localQuery.country,
                        avatar: localQuery.avatar,
                        ...guestJoinAuth()
                    });
                    hasJoinedRef.current = true;
                    socket.emit('getRooms');
                    socket.emit('getSiteUsers');
                    // Load DM conversations on connect
                    if (localStorage.getItem('accessToken')) {
                        socket.emit('getDMConversations');
                        socket.emit('getBlockedUsers');
                    }
                }

            };

        const onDisconnect = () => setIsConnected(false);
        const onConnectError = () => setIsConnected(false);
        const onReconnect = () => {
            setIsConnected(true);
            if (activeUsernameRef.current) {
                socket.emit('joinRoom', {
                    room: id,
                    username: activeUsernameRef.current,
                    gender: localQuery.gender,
                    country: localQuery.country,
                    avatar: localQuery.avatar,
                    ...guestJoinAuth()
                });
                if (localStorage.getItem('accessToken')) {
                    socket.emit('getDMConversations');
                    socket.emit('getBlockedUsers');
                }
            }
        };

        socket.on('connect', onConnect);
        socket.on('disconnect', onDisconnect);
        socket.on('connect_error', onConnectError);
        socket.io.on('reconnect', onReconnect);

        if (socket.connected) onConnect();

        return () => {
            socket.off('connect', onConnect);
            socket.off('disconnect', onDisconnect);
            socket.off('connect_error', onConnectError);
            socket.io.off('reconnect', onReconnect);
            socket.disconnect();
        };
    }, [id, localQuery?.username]);

    // Set up message and user event listeners
    useEffect(() => {
        if (!id) return;

        // ✅ NEW: Identity Synchronization
        const onGuestSession = (data: { guestId?: string; guestToken?: string; username?: string }) => {
            saveGuestSession(data);
        };
        const onRoomJoined = (data: { room: string, username: string, isGuest?: boolean; guestId?: string }) => {
            if (typeof data.isGuest === 'boolean') {
                setIsGuest(data.isGuest);
            }
            setActiveUsername(data.username);
            setJoinedRoom(data.room);
            setDeniedRoom('');
            // Keep the URL clean: remove legacy identity query parameters.
            const cleanedQuery: Record<string, any> = { ...router.query };
            ['username', 'gender', 'country', 'avatar', 'id'].forEach(key => {
                delete cleanedQuery[key];
            });
            router.replace({
                pathname: `/room/${id}`,
                query: cleanedQuery
            }, undefined, { shallow: true });
            socket.emit('getRoomModerationState', { room: data.room });
            socket.emit('getSiteUsers');
            if (!data.isGuest) {
                socket.emit('getFriends');
                socket.emit('getFriendRequests');
                socket.emit('getDMConversations');
                socket.emit('getBlockedUsers');
            }
        };

        const onRoomInfo = (data: any) => {
            setCurrentRoomInfo({ name: data.name, displayName: data.displayName || data.name, description: data.description, type: data.type, avatar: data.avatar });
        };

        socket.on('roomInfo', onRoomInfo);

        const onLoadMessages = (loadedMessages: Message[]) => {
            roomHistoryOffsetRef.current = loadedMessages.length;
            setHasMoreRoomMessages(loadedMessages.length >= 100);
            const currentU = activeUsernameRef.current;
            const firstUnread = loadedMessages.find(msg =>
                msg.sender !== currentU && !msg.readBy?.includes(currentU)
            );

            if (firstUnread) {
                setUnreadMessageId(firstUnread._id || firstUnread.id?.toString() || null);
                setTimeout(() => setUnreadMessageId(null), 5000);
            }

            setMessages(loadedMessages.map(msg => ({
                ...msg,
                isRead: msg.sender === currentU || msg.readBy?.includes(currentU),
            })));
        };

        const onReceiveMessage = (msg: Message) => {
            const currentU = activeUsernameRef.current;
            if (
                currentU &&
                msg.sender !== currentU &&
                notificationModeRef.current === 'all' &&
                !msg.mentions?.some(mentioned => mentioned.toLowerCase() === currentU.toLowerCase())
            ) {
                showBrowserNotification(`${msg.sender} in ${id}`, msg.message, `/room/${encodeURIComponent(id)}?message=${encodeURIComponent(String(msg._id || msg.id || ''))}`);
            }
            setMessages(prev => {
                const msgId = msg._id || msg.id;
                if (prev.some(m => (m._id || m.id) === msgId)) return prev;

                return [...prev, {
                    ...msg,
                    isRead: msg.sender === currentU || msg.readBy?.includes(currentU),
                }];
            });

        };

        socket.on('guestSession', onGuestSession);
        socket.on('roomJoined', onRoomJoined);
        socket.on('loadMessages', onLoadMessages);
        socket.on('receiveMessage', onReceiveMessage);

        socket.on('loadPinnedMessages', setPinnedMessages);
        socket.on('unreadCount', setUnreadCount);

        socket.on('updateUsers', setUsers);
        socket.on('siteUsersList', setSiteUsers);
        const onProfileUpdated = ({ username, updates }: { username: string; updates: any }) => {
            if (!username || !updates) return;
            const patch = {
                ...(typeof updates.displayName === 'string' ? { displayName: updates.displayName } : {}),
                ...(typeof updates.avatar === 'string' ? { avatar: updates.avatar } : {}),
            };
            setSiteUsers(previous => previous.map(user => (user.name || user.username) === username ? { ...user, ...patch } : user));
            setUsers(previous => previous.map(user => user.name === username ? { ...user, ...patch } : user));
            setDmConversations(previous => previous.map(conversation =>
                conversation.otherUser?.username === username
                    ? { ...conversation, otherUser: { ...conversation.otherUser, ...patch } }
                    : conversation));
        };
        socket.on('userProfileUpdated', onProfileUpdated);
        socket.on('roomsList', setRooms);
        socket.on('roomUpdated', (updatedRoom: any) => {
            const updatedId = updatedRoom.id || updatedRoom._id;
            setRooms(previous => previous.map(room => (room.id || room._id) === updatedId ? { ...room, ...updatedRoom } : room));
            setCurrentRoomInfo(previous => {
                if (previous && previous.name !== updatedRoom.name) return previous;
                if (!previous && updatedRoom.name !== id) return previous;
                return {
                    name: updatedRoom.name,
                    displayName: updatedRoom.displayName || updatedRoom.name,
                    description: updatedRoom.description || '',
                    type: updatedRoom.type,
                    avatar: updatedRoom.avatar || '',
                };
            });
        });
        socket.on('roomDeleted', (data: any) => {
            const deletedId = data?.roomId;
            const deletedName = data?.name;
            const isCurrentRoom = deletedName === id || deletedId === id;
            setRooms(prev => prev.filter(room => (room.id || room._id) !== deletedId && room.name !== deletedName));
            if (isCurrentRoom) {
                addToast(t('This room was deleted.'));
                router.replace('/room/general', undefined, { shallow: false }).catch(() => {});
            }
        });
        socket.on('roomListUpdated', (updatedPublicRooms: any[]) => {
            setRooms(prev => [
                ...prev.filter(room => room.type === 'private'),
                ...updatedPublicRooms,
            ]);
        });
        socket.on('roomCreated', (room: any) => {
            const roomId = room.id || room._id;
            if (!roomId) return;
            setRooms(prev => [...prev.filter(existing => (existing.id || existing._id) !== roomId), room]);
            void router.push(`/room/${encodeURIComponent(room.name)}`);
        });
        socket.on('searchResults', (response: { results: any[]; hasMore: boolean; append: boolean }) => {
            const mappedResults: SearchMessage[] = response.results.map(msg => ({
                _id: String(msg._id || msg.id),
                sender: msg.sender,
                message: msg.message,
                createdAt: msg.createdAt || msg.timestamp || new Date().toISOString(),
                messageType: msg.messageType,
                fileData: msg.fileData,
                room: msg.room,
                conversationId: msg.conversationId || msg.room,
                conversationType: msg.conversationType || (msg.room ? 'room' : undefined),
                contextLabel: msg.contextLabel,
                senderDisplayName: msg.senderDisplayName,
                senderAvatar: msg.senderAvatar,
            }));
            setSearchResults(prev => response.append ? [...prev, ...mappedResults] : mappedResults);
            setSearchHasMore(response.hasMore);
            setIsSearching(false);
        });
        socket.on('messageContext', (data: { room: string; targetMessageId: string; messages: any[] }) => {
            if (data.room !== id) return;
            const currentU = activeUsernameRef.current;
            const loaded = (data.messages || [])
                .map(msg => ({
                    ...msg,
                    isRead: msg.sender === currentU || msg.readBy?.includes(currentU),
                }))
                .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
            pendingRoomJumpRef.current = data.targetMessageId;
            roomHistoryOffsetRef.current = loaded.length;
            setHasMoreRoomMessages(true);
            setMessages(loaded);
        });
        socket.on('messageUnavailable', (data: { room: string; messageId: string; message?: string }) => {
            if (data.room && data.room !== id) return;
            pendingRoomJumpRef.current = null;
            lastRequestedJumpRef.current = '';
            addToast('This message is not available.');
        });
        socket.on('dmMessageContext', (data: { conversationId: string; targetMessageId: string; messages: any[] }) => {
            pendingDMJumpRef.current = null;
            dmJumpLockRef.current = { conversationId: data.conversationId, until: Date.now() + 10000 };
            setDmMessages(data.messages || []);
            setDmJumpTarget({ conversationId: data.conversationId, messageId: data.targetMessageId, nonce: Date.now() });
        });
        socket.on('dmMessageUnavailable', (data: { conversationId: string; messageId: string; message?: string }) => {
            pendingDMJumpRef.current = null;
            lastRequestedDMJumpRef.current = '';
            addToast('This message is not available.');
        });
        const onNotificationCreated = () => {
            notificationCountRequestVersionRef.current += 1;
            setNotificationUnreadCount(count => count + 1);
            window.dispatchEvent(new Event('notificationCreated'));
        };
        socket.on('notificationCreated', onNotificationCreated);
        const onUserInvited = ({ username: invitedUsername, room }: { username: string; room: string }) => {
            addToast(`Invite sent to ${invitedUsername} for ${room}.`);
        };
        socket.on('userInvited', onUserInvited);

        // ... (standard UI handlers) ...
        socket.on('messageEdited', (updated) => setMessages(prev => prev.map(m => m._id === updated._id ? { ...m, message: updated.message, isEdited: true, editedAt: updated.editedAt } : m)));
        socket.on('messagePinned', (pinned) => { setMessages(prev => prev.map(m => m._id === pinned._id ? { ...m, isPinned: true } : m)); setPinnedMessages(prev => prev.some(m => m._id === pinned._id) ? prev : [...prev, pinned]); });
        socket.on('messageReported', ({ messageId }) => setMessages(prev => prev.map(m => (m._id === messageId || m.id === messageId) ? { ...m, isReported: true } : m)));
        socket.on('messageDeleted', ({ messageId }) => {
            setMessages(prev => prev.filter(m => m._id !== messageId && m.id !== messageId));
            if (typeof window !== 'undefined') {
                window.dispatchEvent(new CustomEvent('deletedMessageLogsChanged'));
            }
        });
        socket.on('messageReaction', (data) => setMessages(prev => prev.map(m => (m._id === data.messageId || m.id === data.messageId) ? { ...m, reactions: data.reactions } : m)));
        socket.on('messageRead', (data) => setMessages(prev => prev.map(m => (m._id === data.messageId || m.id === data.messageId) ? { ...m, readBy: data.readBy, isRead: data.readBy.includes(activeUsernameRef.current) } : m)));
        socket.on('roomMarkedAsRead', (data: { username: string; room: string }) => {
            if (data.room !== id) return;
            if (data.username === activeUsernameRef.current) {
                setUnreadCount(0);
                roomReadPendingRef.current = false;
                if (roomReadPendingTimeoutRef.current) {
                    clearTimeout(roomReadPendingTimeoutRef.current);
                    roomReadPendingTimeoutRef.current = null;
                }
            }
            setMessages(prev => prev.map(message => {
                if (message.sender === data.username) return message;
                const readBy = message.readBy || [];
                const updatedReadBy = readBy.includes(data.username)
                    ? readBy
                    : [...readBy, data.username];
                const currentUsername = activeUsernameRef.current;
                return {
                    ...message,
                    readBy: updatedReadBy,
                    isRead: message.sender === currentUsername || updatedReadBy.includes(currentUsername),
                };
            }));
        });
        socket.on('messageUnpinned', (data: any) => { const mId = data.messageId || data._id; setMessages(prev => prev.map(m => (m._id === mId || m.id === mId) ? { ...m, isPinned: false } : m)); setPinnedMessages(prev => prev.filter(m => m._id !== mId && m.id !== mId)); });
        socket.on('mention', (data: { mentionedBy: string; message: string; messageId: string }) => {
            if (notificationModeRef.current === 'nothing') return;
            const target = `/room/${encodeURIComponent(id)}?message=${encodeURIComponent(data.messageId)}`;
            if (document.hidden) {
                showBrowserNotification(`${data.mentionedBy} mentioned you`, data.message, target);
            } else {
                addToast(`${data.mentionedBy} mentioned you`);
            }
        });
        const onUserTyping = ({ username: typingUsername, isTyping }: { username: string; isTyping: boolean }) => {
            if (typingUsername === activeUsernameRef.current) return;

            const existingTimeout = typingTimeoutsRef.current.get(typingUsername);
            if (existingTimeout) clearTimeout(existingTimeout);
            typingTimeoutsRef.current.delete(typingUsername);

            if (!isTyping) {
                setTypingUsers(prev => prev.filter(username => username !== typingUsername));
                return;
            }

            setTypingUsers(prev => prev.includes(typingUsername) ? prev : [...prev, typingUsername]);
            typingTimeoutsRef.current.set(typingUsername, setTimeout(() => {
                typingTimeoutsRef.current.delete(typingUsername);
                setTypingUsers(prev => prev.filter(username => username !== typingUsername));
            }, 5000));
        };
        socket.on('userTyping', onUserTyping);
        socket.on('error', ({ message, bannedRoom }) => {
            if (bannedRoom) { setDeniedRoom(bannedRoom); return; }
            if (message === 'Invalid guest session.') {
                // Drop the expired or mismatched guest token and create a fresh server session.
                clearGuestSession();
                if (isGuest) {
                    socket.emit('joinRoom', {
                        room: id,
                        username: activeUsernameRef.current || localQuery?.username || 'Guest',
                        gender: localQuery?.gender,
                        country: localQuery?.country,
                        avatar: localQuery?.avatar,
                    });
                }
                return;
            }
            addToast(message);
            setIsSearching(false);
        });
        const onModerationSuccess = (data: { message?: string }) => {
            if (data?.message) addToast(data.message);
            socket.emit('getRoomModerationState', { room: id });
            socket.emit('getRoomBans', { room: id });
        };
        socket.on('moderationSuccess', onModerationSuccess);
        socket.on('platformBanSuccess', (data: { username?: string; targetType?: string }) => {
            if (data?.targetType === 'guest' && data.username) addToast(`${data.username} was banned from the platform.`);
            socket.emit('getSiteUsers');
        });
        socket.on('userKicked', ({ username: kickedUsername, by }: { username?: string; by?: string }) => {
            if (kickedUsername && kickedUsername === activeUsernameRef.current) {
                setJoinedRoom(null);
        setPickerRoom('');
                addToast(`You were removed from the room${by ? ` by ${by}` : ''}.`);
            }
        });

        // Room system events
        socket.on('roomCountInfo', setRoomCountInfo);
        socket.on('roomBans', (data: any) => {
            if (data.room === id) setRoomBans(data.bans || []);
        });
        const onRoomModerationState = (data: any) => {
            if (data.room !== id) return;
            setRoomBans(data.bans || []);
            setRoomMutes(data.mutes || []);
        };
        socket.on('roomModerationState', onRoomModerationState);
        socket.on('userUnbanned', ({ username: u }) => {
            setRoomBans(prev => prev.filter(ban => ban.username !== u));
            socket.emit('getRoomBans', { room: id });
        });
        socket.on('userBanned', ({ room, username: u, guestId, targetType, by: b, reason, duration, expiresAt }) => {
            setRoomBans(prev => [
                ...prev.filter(ban => !(ban.username === u && (!guestId || ban.guestId === guestId))),
                {
                    _id: `active:${u}`,
                    username: u,
                    guestId,
                    targetType,
                    bannedBy: b,
                    reason,
                    banType: duration ? 'temporary' : 'permanent',
                    duration,
                    expiresAt,
                },
            ]);
            if (u === activeUsernameRef.current) {
                setJoinedRoom(null);
        setPickerRoom('');
                if (targetType !== 'guest') setDeniedRoom(room || id);
                addToast(`You were banned from the room${b ? ` by ${b}` : ''}.`);
            }
        });

        socket.on('userMuted', (data: any) => {
            setRoomMutes(prev => [
                ...prev.filter(mute => mute.username !== data.username),
                {
                    username: data.username,
                    guestId: data.guestId,
                    mutedBy: data.by,
                    reason: data.reason,
                    durationMinutes: data.duration,
                    expiresAt: data.expiresAt,
                },
            ]);
            if (data.username === activeUsernameRef.current) {
                addToast(`You were muted in this room${data.by ? ` by ${data.by}` : ''}.`);
            }
            socket.emit('getRoomUsers', { room: id });
        });

        socket.on('userUnmuted', (data: any) => {
            setRoomMutes(prev => prev.filter(mute => mute.username !== data.username));
            socket.emit('getRoomUsers', { room: id });
        });

        socket.on('messageForwarded', (data: any) => {
            if (data?.forwarded > 0) {
                addToast(`Forwarded to ${data.forwarded} ${data.forwarded === 1 ? 'chat' : 'chats'}`);
            }
            if (Array.isArray(data?.failures) && data.failures.length > 0) {
                addToast('Some destinations were not available.');
            }
        });

        socket.on('authDowngraded', async (data: any) => {
            console.warn('Auth downgraded:', data.reason);
            if (data?.reason === 'platform_restricted') {
                // Do not refresh or fall back to a guest identity for a banned account.
                socket.disconnect();
                setJoinedRoom(null);
        setPickerRoom('');
                if (/permanent|banned/i.test(data.message || '')) void router.replace('/?appeal=1');
                else addToast(data.message || 'Your account is currently restricted from using chat.');
                return;
            }
            const refreshed = await handleAuthExpiry();
            if (refreshed) {
                // Token was refreshed successfully - socket reconnected with new token
                // Mark as no longer guest
                setIsGuest(false);

                // Token was refreshed, socket was reconnected by handleAuthExpiry.  
                // The onConnect handler will handle re-joining the room.  
                // Just reset the join flag so onConnect can do its job.  
                hasJoinedRef.current = false;
            } else {
                // Refresh failed - clear all auth data and mark as guest
                localStorage.removeItem('accessToken');
                localStorage.removeItem('refreshToken');
                setIsGuest(true);
                addToast(data.message || 'Your session has expired. Please log in again.');
            }
        });

        // DM events
        socket.on('dmConversationsList', (convos: any[]) => {
            setDmConversations(convos);
            setDmConversationsLoaded(true);
            const total = convos.reduce((sum: number, c: any) => sum + (c.unreadCount || 0), 0);
            setDmUnreadTotal(total);
        });
        socket.on('dmConversationStarted', (data: any) => {
            setActiveDMConversation(data.conversation);
            setDmMessages(data.messages || []);
            socket.emit('getDMConversations');
            // Open Floating Card instead of Sidebar
            setShowDMCard(true);
            setDmBlockedInfo(null);
        });
        socket.on('dmBlocked', (data: any) => {
            setDmBlockedInfo({
                targetUsername: data.targetUsername,
                direction: data.direction,
                message: data.message,
                targetUser: data.targetUser,
            });
            setShowDMCard(true);
        });
        socket.on('receiveDMMessage', (msg: any) => {
            const currentUsername = activeUsernameRef.current;
            if (msg.sender !== currentUsername && notificationModeRef.current !== 'nothing') {
                const target = `/room/${encodeURIComponent(id)}`;
                if (document.hidden) {
                    showBrowserNotification(`Message from ${msg.sender}`, msg.message || 'You received a direct message.', target);
                } else if (activeDMConversationRef.current?._id !== msg.conversationId) {
                    addToast(`Message from ${msg.sender}`);
                }
            }
            setDmMessages(prev => {
                if (prev.some(m => m._id === msg._id)) return prev;
                return [...prev, msg];
            });
            // Refresh conversation list
            socket.emit('getDMConversations');
        });
        socket.on('dmMessagesLoaded', (data: any) => {
            // A search or deep-link jump requested a context window for this
            // conversation. Do not replace it with the default latest page.
            if (
                (pendingDMJumpRef.current && pendingDMJumpRef.current.conversationId === data.conversationId) ||
                (dmJumpLockRef.current &&
                    dmJumpLockRef.current.conversationId === data.conversationId &&
                    Date.now() < dmJumpLockRef.current.until)
            ) {
                return;
            }
            setDmMessages(data.messages || []);
        });
        socket.on('dmConversationUpdated', () => {
            socket.emit('getDMConversations');
        });
        const resetSearch = () => {
            clearSearchSession(activeUsernameRef.current);
            setSearchResults([]);
            setShowSearch(false);
        };
        socket.on('historyPermission', ({ room, allowed }) => setClearableRoom(allowed ? room : ''));
        socket.on('roomHistoryCleared', ({ room, through }) => {
            resetSearch();
            if (room !== id) return;
            roomHistoryOffsetRef.current = 0;
            setHasMoreRoomMessages(false);
            const newer = (msg: any) => new Date(msg.createdAt || msg.timestamp) > new Date(through);
            setMessages(prev => prev.filter(newer));
            setPinnedMessages(prev => prev.filter(newer));
            setReplyingTo(null);
        });
        const clearDM = ({ conversationId, through }: { conversationId: string; through: string }) => {
            resetSearch();
            setDmMessages(prev => prev.filter(m => m.conversationId !== conversationId || new Date(m.createdAt) > new Date(through)));
            socket.emit('getDMConversations');
        };
        socket.on('dmConversationCleared', clearDM);
        socket.on('dmConversationDeleted', (data: any) => {
            clearDM(data);
            setDmConversations(prev => prev.filter(c => c._id !== data.conversationId));
            if (activeDMConversationRef.current?._id === data.conversationId) setActiveDMConversation(null);
        });
        socket.on('dmRead', (data: any) => {
            setDmConversations(prev => {
                const updated = prev.map(c =>
                    c._id === data.conversationId ? { ...c, unreadCount: 0 } : c
                );
                const newTotal = updated.reduce((sum: number, c: any) => sum + (c.unreadCount || 0), 0);
                setDmUnreadTotal(newTotal);
                return updated;
            });
        });

        socket.on('dmMessageReaction', (data: any) => {
            setDmMessages(prev => prev.map(m =>
                m._id === data.messageId ? { ...m, reactions: data.reactions } : m
            ));
        });
        socket.on('dmMessageDeleted', (data: any) => {
            setDmMessages(prev => prev.filter(m => m._id !== data.messageId));
        });
        socket.on('dmMessageEdited', (data: any) => {
            setDmMessages(prev => prev.map(m =>
                m._id === data.message._id ? { ...m, ...data.message } : m
            ));
        });

        // Read/delivery status events
        socket.on('dmMessagesRead', (data: any) => {
            setDmMessages(prev => prev.map(m =>
                m.conversationId === data.conversationId && m.sender === activeUsernameRef.current && !m.readAt
                    ? { ...m, readAt: data.readAt }
                    : m
            ));
        });
        socket.on('dmMessageDelivered', (data: any) => {
            setDmMessages(prev => prev.map(m =>
                m._id === data.messageId ? { ...m, deliveredAt: data.deliveredAt } : m
            ));
        });

        socket.on('dmMessagePinned', (data: any) => {
            setDmMessages(prev => prev.map(m => m._id === data.messageId ? { ...m, isPinned: true } : m));
        });
        socket.on('dmMessageUnpinned', (data: any) => {
            setDmMessages(prev => prev.map(m => m._id === data.messageId ? { ...m, isPinned: false } : m));
        });

        // Friends events
        socket.on('friendsList', (list: any[]) => setFriends(list));
        socket.on('friendRequestsList', (list: any[]) => setFriendRequests(list));
        socket.on('friendRequestSent', () => addToast('Friend request sent!'));
        socket.on('friendRequestAccepted', (data: any) => addToast(`${data.friend} accepted your friend request!`));
        socket.on('friendRemoved', (data: any) => addToast(`${data.friendUsername} removed from friends.`));

        // Block events
        socket.on('userBlocked', (data: any) => {
            addToast(`Blocked ${data.username}.`);
            setBlockedUsers(prev => [...prev, data.username]);
        });
        socket.on('userUnblocked', (data: any) => {
            addToast(`Unblocked ${data.username}.`);
            setBlockedUsers(prev => prev.filter(u => u !== data.username));
            setDmBlockedInfo(prev =>
                prev && prev.targetUsername === data.username ? null : prev
            );
        });
        socket.on('blockedUsersList', (data: any) => {
            setBlockedUsers(data.blockedUsers || []);
        });

        // Avatar update


        socket.on('avatarUpdated', (data: any) => {
            if (data.avatarUrl) {
                localStorage.setItem('avatar', data.avatarUrl);
                setLocalQuery(prev => prev ? { ...prev, avatar: data.avatarUrl } : prev);
            }
        });

        const profileSaved = (updatedUser: Pick<User, 'bio' | 'displayName' | 'status' | 'avatar'> & { age?: number }) => {
            if (updatedUser.bio !== undefined) localStorage.setItem('bio', updatedUser.bio);
            if (updatedUser.displayName !== undefined) localStorage.setItem('displayName', updatedUser.displayName);
            if (updatedUser.status !== undefined) localStorage.setItem('status', updatedUser.status);
            if (updatedUser.avatar !== undefined) localStorage.setItem('avatar', updatedUser.avatar);
            if (updatedUser.age !== undefined) localStorage.setItem('age', updatedUser.age.toString());

            setLocalQuery(prev => prev ? {
                ...prev,
                bio: updatedUser.bio,
                displayName: updatedUser.displayName,
                status: updatedUser.status,
                age: updatedUser.age,
                avatar: updatedUser.avatar || prev.avatar
            } : prev);

            addToast('Profile updated successfully');
        };
        socket.on('profileUpdateSuccess', profileSaved);

        const initTimer = setTimeout(() => setIsInitializing(false), 3000);

        return () => {
            socket.off('guestSession', onGuestSession);
            socket.off('roomJoined', onRoomJoined);
            socket.off('moderationSuccess', onModerationSuccess);
            socket.off('platformBanSuccess');
            socket.off('userKicked');
            socket.off('loadMessages', onLoadMessages);
            socket.off('receiveMessage', onReceiveMessage);

            socket.off('loadPinnedMessages');
            socket.off('unreadCount');
            socket.off('updateUsers');
            socket.off('siteUsersList');
            socket.off('userProfileUpdated', onProfileUpdated);
            socket.off('roomsList');
            socket.off('roomUpdated');
            socket.off('roomListUpdated');
            socket.off('roomCreated');
            socket.off('roomDeleted');
            socket.off('searchResults');
            socket.off('messageContext');
            socket.off('messageUnavailable');
            socket.off('dmMessageContext');
            socket.off('dmMessageUnavailable');
            socket.off('notificationCreated', onNotificationCreated);
            socket.off('userInvited', onUserInvited);
            socket.off('messageEdited');
            socket.off('messagePinned');
            socket.off('messageReported');
            socket.off('messageDeleted');
            socket.off('messageReaction');
            socket.off('authDowngraded');
            socket.off('messageRead');
            socket.off('roomMarkedAsRead');
            socket.off('messageUnpinned');
            socket.off('mention');
            socket.off('userTyping', onUserTyping);
            typingTimeoutsRef.current.forEach(clearTimeout);
            typingTimeoutsRef.current.clear();
            socket.off('dmUserTyping');
            socket.off('error');
            socket.off('roomCountInfo');
            socket.off('roomBans');
            socket.off('roomModerationState', onRoomModerationState);
            socket.off('userUnbanned');
            socket.off('userBanned');
            socket.off('userMuted');
            socket.off('userUnmuted');
            socket.off('dmConversationsList');
            socket.off('dmConversationStarted');
            socket.off('receiveDMMessage');
            socket.off('dmMessagesLoaded');
            socket.off('dmConversationUpdated');
            socket.off('dmConversationDeleted');
            socket.off('dmConversationCleared');
            socket.off('historyPermission');
            socket.off('roomHistoryCleared');
            socket.off('dmRead');
            socket.off('avatarUpdated');
            socket.off('profileUpdateSuccess', profileSaved);
            socket.off('userProfileData');
            socket.off('dmMessageReaction');
            socket.off('dmMessageDeleted');
            socket.off('dmMessageEdited');
            socket.off('dmBlocked');
            socket.off('dmMessagesRead');
            socket.off('dmMessageDelivered');
            socket.off('dmMessagePinned');
            socket.off('dmMessageUnpinned');
            socket.off('userBlocked');
            socket.off('userUnblocked');
            socket.off('blockedUsersList');
            socket.off('roomInfo', onRoomInfo);
            clearTimeout(initTimer);


        };
    }, [id, addToast]);

    useEffect(() => {
        const handleBeforeUnload = () => {
            if (id && activeUsernameRef.current && socket.connected) {
                socket.emit('leaveRoom', { room: id });
            }
        };

        const forceOpenSidebar = () => {
            setIsSidebarOpen(true);
        };

        window.addEventListener('beforeunload', handleBeforeUnload);
        window.addEventListener('openDMPanel', forceOpenSidebar);
        window.addEventListener('viewProfileInSidebar', forceOpenSidebar);
        const openDMCard = () => {
            setShowDMCard(true);
            if (localStorage.getItem('accessToken')) socket.emit('getDMConversations');
        };
        const onShowToast = (event: Event) => addToast((event as CustomEvent<string>).detail);
        window.addEventListener('openDMCard', openDMCard);
        window.addEventListener('showToast', onShowToast);

        return () => {
            window.removeEventListener('beforeunload', handleBeforeUnload);
            window.removeEventListener('openDMPanel', forceOpenSidebar);
            window.removeEventListener('viewProfileInSidebar', forceOpenSidebar);
            window.removeEventListener('openDMCard', openDMCard);
            window.removeEventListener('showToast', onShowToast);
            if (id && activeUsernameRef.current && socket.connected) {
                socket.emit('leaveRoom', { room: id });
            }
        };
    }, [id]);

    const loadOlderRoomMessages = useCallback(() => new Promise<void>((resolve, reject) => {
        if (!id) {
            resolve();
            return;
        }
        const timeout = setTimeout(() => reject(new Error('Loading older messages timed out.')), 10000);
        socket.emit('loadOlderRoomMessages', { room: id, skip: roomHistoryOffsetRef.current }, (response: {
            success: boolean;
            messages?: Message[];
            hasMore?: boolean;
            message?: string;
        }) => {
            clearTimeout(timeout);
            if (!response?.success) {
                setHasMoreRoomMessages(false);
                reject(new Error(response?.message || 'Failed to load older messages.'));
                return;
            }
            const currentUsername = activeUsernameRef.current;
            const olderMessages = response.messages || [];
            roomHistoryOffsetRef.current += olderMessages.length;
            setHasMoreRoomMessages(!!response.hasMore);
            setMessages(previous => {
                const existing = new Set(previous.map(message => String(message._id || message.id)));
                const uniqueOlderMessages = olderMessages
                    .filter(message => !existing.has(String(message._id || message.id)))
                    .map(message => ({
                        ...message,
                        isRead: message.sender === currentUsername || message.readBy?.includes(currentUsername),
                    }));
                return [...uniqueOlderMessages, ...previous];
            });
            resolve();
        });
    }), [id]);

    // Separate useEffect strictly for non-message toasts like joins/leaves to avoid multi-binding
    useEffect(() => {
        if (!id) return;

        const onUserEvent = ({ type, username: eventUsername }: { type: string; username: string }) => {
            if (eventUsername === activeUsernameRef.current) return; // don't toast ourselves
            if (type === 'join') addToast(`${eventUsername} joined`);
            else if (type === 'leave') addToast(`${eventUsername} left`);
        };

        socket.on('userEvent', onUserEvent);
        return () => {
            socket.off('userEvent', onUserEvent);
        };
    }, [id, addToast]);

    // Apply activeUsername to all action emitters safely
    const handleSend = useCallback((messageText: string, replyToId?: string | null, mentions?: string[], messageType?: 'text' | 'gif' | 'sticker') => {
        if (!messageText.trim()) return;
        socket.emit('sendMessage', {
            room: id,
            messageId: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
            message: messageText,
            ...(messageType && messageType !== 'text' ? { messageType } : {}),
            ...(replyToId ? { replyTo: replyToId } : {}),
            ...(mentions?.length ? { mentions } : {}),
        });
        setReplyingTo(null);
    }, [id]);

    const handleSendSticker = useCallback((stickerUrl: string) => {
                    socket.emit('sendSticker', {
                room: id,
                messageId: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
                stickerUrl,
            ...(replyingTo ? { replyTo: String(replyingTo._id || replyingTo.id) } : {}),
        });
        setReplyingTo(null);
    }, [id, replyingTo]);

    const handleForwardMessage = useCallback((
        sourceType: 'room' | 'dm',
        messageId: string,
        destinations: Array<{ type: 'room' | 'dm'; id: string; label: string }>,
        caption?: string,
        sourceRoom?: string,
        sourceConversationId?: string,
    ) => {
        socket.emit('forwardMessage', {
            sourceType,
            ...(sourceRoom ? { sourceRoom } : {}),
            ...(sourceConversationId ? { sourceConversationId } : {}),
            messageId,
            destinations: destinations.map(destination => destination.type === 'room'
                ? { type: 'room', room: destination.id }
                : { type: 'dm', conversationId: destination.id }),
            ...(caption ? { caption } : {}),
        });
    }, []);

    const handleFileUpload = useCallback(async (file: File) => {
        try {
            const formData = new FormData(); formData.append('file', file);
            const token = localStorage.getItem('accessToken');
            const response = await fetch(`${API_BASE_URL}/api/upload`, {
                method: 'POST',
                body: formData,
                credentials: 'include',
                headers: token ? { 'Authorization': `Bearer ${token}` } : {}
            });
            if (!response.ok) throw new Error(`Upload failed (${response.status})`);
            const { url, filename, originalName, mimetype, size } = await response.json();
            socket.emit('uploadFile', { room: id, messageId: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`, fileData: { filename, originalName, mimetype, size, url } });
        } catch (error) {
            addToast('Upload failed');
            throw error;
        }
    }, [id]);

    const handleSendGif = useCallback((gifUrl: string, gifData: any) => {
                    socket.emit('sendGif', {
                room: id,
                messageId: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
                gifUrl,
            gifData,
            ...(replyingTo ? { replyTo: String(replyingTo._id || replyingTo.id) } : {}),
        });
        setReplyingTo(null);
    }, [id, replyingTo]);

    const handleVoiceRecord = useCallback(async (audioBlob: Blob) => {
        try {
            const mimeType = audioBlob.type || 'audio/webm';
            const extension = mimeType === 'audio/mp4' ? 'mp4' : mimeType === 'audio/ogg' ? 'ogg' : 'webm';
            const originalName = `voice.${extension}`;
            const formData = new FormData(); formData.append('file', audioBlob, originalName);
            const token = localStorage.getItem('accessToken');
            const response = await fetch(`${API_BASE_URL}/api/upload`, {
                method: 'POST',
                body: formData,
                credentials: 'include',
                headers: token ? { 'Authorization': `Bearer ${token}` } : {}
            });
            if (!response.ok) throw new Error(`Upload failed (${response.status})`);
            const { url, filename, mimetype, size } = await response.json();

            socket.emit('uploadFile', { room: id, messageId: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`, fileData: { filename, originalName, mimetype, size, url } });
        } catch { addToast('Voice failed'); }
    }, [id]);

    const handleReact = useCallback((messageId: string | number, emoji: string, action: 'add' | 'remove') => {
        socket.emit('reactMessage', { room: id, messageId: String(messageId), emoji, action });
    }, [id]);

    const handleSearchMessages = useCallback((
        query: string, filters: SearchFilters, skip = 0, scope?: SearchScope, targetOverride?: SearchTarget,
    ) => {
        if (skip === 0) {
            setSearchResults([]);
            setSearchHasMore(false);
        }
        const effectiveScope: SearchScope = scope || 'conversation';
        setSearchQueryText(query);
        setSearchFilters(filters || {});
        setSearchScope(effectiveScope);
        if (!query.trim() && !Object.values(filters || {}).some(value => Boolean(value?.trim()))) {
            setIsSearching(false);
            return;
        }
        setIsSearching(true);
        const target = targetOverride || searchTarget || { type: 'room' as const, id, label: id };
        if (effectiveScope === 'all') {
            socket.emit('searchMessages', { room: id, query, filters, skip, scope: 'all' });
        } else if (target.type === 'dm') {
            socket.emit('searchDMMessages', { conversationId: target.id, query, filters, skip });
        } else {
            socket.emit('searchMessages', { room: target.id, query, filters, skip });
        }
    }, [id, searchTarget]);

    // --- Advanced search state, URL sync and result navigation ---
    const replaceRoomQuery = useCallback((updates: Record<string, string | undefined>) => {
        const nextQuery: Record<string, any> = { ...router.query };
        ['username', 'gender', 'country', 'avatar', 'id'].forEach(key => {
            delete nextQuery[key];
        });
        Object.entries(updates).forEach(([key, value]) => {
            if (value === undefined || value === '') delete nextQuery[key];
            else nextQuery[key] = value;
        });
        void router.replace({ pathname: `/room/${id}`, query: nextQuery }, undefined, { shallow: true });
    }, [id, router]);

    const resetSearchState = useCallback(() => {
        if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);
        setSearchQuery('');
        setSearchQueryText('');
        setSearchFilters({});
        setSearchScope('conversation');
        setSearchScrollTop(0);
        setSearchResults([]);
        setSearchHasMore(false);
        setIsSearching(false);
    }, []);

    const openRoomSearch = useCallback(() => {
        resetSearchState();
        setSearchTarget({ type: 'room', id, label: currentRoomInfo?.displayName || id });
        searchOpenSavedRef.current = true;
        setShowSearch(true);
        replaceRoomQuery({ search: '1', message: undefined, dm: undefined });
    }, [currentRoomInfo?.displayName, id, replaceRoomQuery, resetSearchState]);

    const closeSearch = useCallback(() => {
        searchOpenSavedRef.current = false;
        skipSearchRestoreRef.current = true;
        clearSearchSession(activeUsernameRef.current);
        setShowSearch(false);
        setSearchTarget(null);
        resetSearchState();
        replaceRoomQuery({ search: undefined });
    }, [replaceRoomQuery, resetSearchState]);

    // Keep the search query, filters and scroll position in session
    // storage so mobile back navigation can restore the exact search view.
    useEffect(() => {
        if (!activeUsername) return;
        if (!searchOpenSavedRef.current) return;
        writeSearchSession(activeUsername, {
            open: true,
            query: searchQueryText,
            filters: searchFilters,
            scope: searchScope,
            results: [],
            hasMore: searchHasMore,
            scrollTop: searchScrollTop,
            target: searchTarget,
        });
    }, [activeUsername, showSearch, searchQueryText, searchFilters, searchScope, searchResults, searchHasMore, searchScrollTop, searchTarget]);

    // Restore a saved search when the URL has search=1 (refresh, or Back from
    // a search result).
    useEffect(() => {
        if (!router.isReady || !activeUsername) return;
        if (router.query.search !== '1') {
            skipSearchRestoreRef.current = false;
            return;
        }
        if (showSearch || skipSearchRestoreRef.current || !isConnected || joinedRoom !== id) return;
        const saved = readSearchSession(activeUsername);
        searchOpenSavedRef.current = true;
        if (saved) {
            // Restore the filters only. Always ask the server for current, authorized results.
            const target = saved.target || { type: 'room' as const, id, label: id };
            setSearchTarget(target);
            setSearchScrollTop(Number(saved.scrollTop) || 0);
            handleSearchMessages(saved.query || '', saved.filters || {}, 0,
                isGuest ? 'conversation' : saved.scope, target);
        } else {
            setSearchTarget({ type: 'room', id, label: id });
        }
        setShowSearch(true);
    }, [router.isReady, router.query.search, activeUsername, id, showSearch, isConnected, joinedRoom, isGuest, handleSearchMessages]);

    const handleSearchStateChange = useCallback((state: { query: string; filters: SearchFilters; scope: SearchScope; scrollTop: number }) => {
        setSearchQueryText(state.query);
        setSearchFilters(state.filters);
        setSearchScope(state.scope);
        setSearchScrollTop(state.scrollTop);
    }, []);

    // Advanced search opened from the DM card.
    useEffect(() => {
        const onOpenDMAdvancedSearch = (event: Event) => {
            const detail = (event as CustomEvent<{ conversationId: string; label?: string; otherUser?: SearchTarget['otherUser'] }>).detail;
            if (!detail?.conversationId) return;
            resetSearchState();
            setSearchTarget({ type: 'dm', id: detail.conversationId, label: detail.label, otherUser: detail.otherUser });
            searchOpenSavedRef.current = true;
            setShowSearch(true);
            if (window.matchMedia('(min-width: 1024px)').matches) {
                setShowDMCard(false);
            }
            replaceRoomQuery({ search: '1', message: undefined, dm: undefined });
        };
        window.addEventListener('openDMAdvancedSearch', onOpenDMAdvancedSearch as EventListener);
        return () => window.removeEventListener('openDMAdvancedSearch', onOpenDMAdvancedSearch as EventListener);
    }, [replaceRoomQuery, resetSearchState]);

    const requestRoomJump = useCallback((targetRoom: string, messageId: string) => {
        if (!targetRoom || !messageId) return;
        const el = document.querySelector(`[data-message-id="${messageId.replace(/"/g, '')}"]`);
        const key = `${targetRoom}:${messageId}`;
        if (el) {
            pendingRoomJumpRef.current = null;
            window.setTimeout(() => {
                window.dispatchEvent(new CustomEvent('jumpToMessage', { detail: messageId }));
            }, 30);
            return;
        }
        if (lastRequestedJumpRef.current === key) return;
        lastRequestedJumpRef.current = key;
        pendingRoomJumpRef.current = messageId;
        socket.emit('getMessageContext', { room: targetRoom, messageId });
    }, []);

    const requestDMJump = useCallback((conversationId: string, messageId: string) => {
        if (!conversationId || !messageId) return;
        const conversation = dmConversations.find(conv => conv._id === conversationId || conv.conversationId === conversationId);
        if (!conversation) {
            if (!dmConversationsLoaded) return;
            addToast('This conversation is not available.');
            return;
        }
        setActiveDMConversation(conversation);
        setShowDMCard(true);
        const key = `${conversationId}:${messageId}`;
        if (lastRequestedDMJumpRef.current === key) return;
        lastRequestedDMJumpRef.current = key;
        pendingDMJumpRef.current = { conversationId: conversation._id || conversationId, messageId };
        socket.emit('getDMMessageContext', { conversationId: conversation._id || conversationId, messageId });
    }, [addToast, dmConversations, dmConversationsLoaded]);

    const handleJumpToSearchMessage = useCallback((msg: SearchMessage) => {
        const desktop = window.matchMedia('(min-width: 1024px)').matches;
        const rawMessageId = String(msg._id);
        const isDM = msg.conversationType === 'dm';
        const baseQuery: Record<string, any> = { ...router.query };
        delete baseQuery.search;
        delete baseQuery.message;
        delete baseQuery.dm;
        if (isDM) {
            const conversationId = String(msg.conversationId || '');
            if (!conversationId) {
                addToast('This conversation is not available.');
                return;
            }
            if (!desktop) {
                skipSearchRestoreRef.current = true;
                setShowSearch(false);
            } else {
                baseQuery.search = '1';
            }
            void router.push({ pathname: `/room/${id}`, query: { ...baseQuery, dm: conversationId, message: rawMessageId } }, undefined, { shallow: true });
            return;
        }
        const targetRoom = String(msg.room || msg.conversationId || id);
        if (!desktop) {
            skipSearchRestoreRef.current = true;
            setShowSearch(false);
        } else {
            baseQuery.search = '1';
        }
        if (targetRoom !== id) {
            void router.push({
                pathname: `/room/${targetRoom}`,
                query: {
                    message: rawMessageId,
                    ...(desktop ? { search: '1' } : {}),
                },
            });
        } else {
            void router.push({ pathname: `/room/${id}`, query: { ...baseQuery, message: rawMessageId } }, undefined, { shallow: true });
        }
    }, [addToast, id, localQuery?.country, localQuery?.gender, router]);

    // Jump to a message in the current room. Loads a context window when the
    // target is older than the loaded history.
    useEffect(() => {
        if (!router.isReady) return;
        const queryMessageId = router.query.message;
        const messageId = Array.isArray(queryMessageId) ? queryMessageId[0] : queryMessageId;
        if (!messageId || router.query.dm) {
            if (!messageId) lastNotificationJumpRef.current = null;
            return;
        }
        if (joinedRoom !== id) return;
        const loaded = messages.some(message => String(message._id || message.id) === messageId);
        if (loaded) {
            if (lastNotificationJumpRef.current === messageId) return;
            lastNotificationJumpRef.current = messageId;
            const timer = setTimeout(() => {
                window.dispatchEvent(new CustomEvent('jumpToMessage', { detail: messageId }));
            }, 0);
            return () => clearTimeout(timer);
        }
        if (lastNotificationJumpRef.current === messageId) return;
        lastNotificationJumpRef.current = messageId;
        requestRoomJump(id, messageId);
    }, [router.isReady, router.query.message, router.query.dm, messages, joinedRoom, id, requestRoomJump]);

    // Dispatch the jump once the fetched context window has rendered.
    useEffect(() => {
        const pending = pendingRoomJumpRef.current;
        if (!pending) return;
        if (!messages.some(message => String(message._id || message.id) === pending)) return;
        pendingRoomJumpRef.current = null;
        const timer = setTimeout(() => {
            window.dispatchEvent(new CustomEvent('jumpToMessage', { detail: pending }));
        }, 80);
        return () => clearTimeout(timer);
    }, [messages]);

    // Jump to a DM message chosen from search results or a deep link.
    useEffect(() => {
        if (!router.isReady) return;
        const dmConversationId = Array.isArray(router.query.dm) ? router.query.dm[0] : router.query.dm;
        const queryMessageId = router.query.message;
        const messageId = Array.isArray(queryMessageId) ? queryMessageId[0] : queryMessageId;
        if (!dmConversationId || !messageId) return;
        const key = `${dmConversationId}:${messageId}`;
        if (lastRequestedDMJumpRef.current === key) return;
        if (!dmConversations.some(conv => conv._id === dmConversationId || conv.conversationId === dmConversationId)) {
            if (!dmConversationsLoaded) socket.emit('getDMConversations');
            else requestDMJump(dmConversationId, messageId);
            return;
        }
        requestDMJump(dmConversationId, messageId);
    }, [router.isReady, router.query.dm, router.query.message, dmConversations, dmConversationsLoaded, requestDMJump]);

    // DM Handlers
    const handleStartDM = useCallback((targetUsername: string) => {
        if (isGuest) {
            addToast('Please log in or sign up to send direct messages.');
            return;
        }
        socket.emit('startDM', { targetUsername });
        // Open floating card instead of sidebar
        setShowDMCard(true);
    }, [addToast, isGuest]);

    const handleSendDMMessage = useCallback((conversationId: string, message: string, receiver: string, messageType?: string, fileData?: any, replyTo?: string) => {
        socket.emit('sendDMMessage', {
            conversationId,
            messageId: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
            message,
            receiver,
            ...(messageType ? { messageType } : {}),
            ...(fileData ? { fileData } : {}),
            ...(replyTo ? { replyTo } : {}),
        });
    }, []);

    const handleDeleteDMConversation = useCallback((conversationId: string) => {
        if (!window.confirm('Clear your history and remove this chat from your list? This cannot be undone. The other person keeps their copy.')) return;
        socket.emit('deleteDMConversation', { conversationId });
    }, []);

    const handleReactDM = useCallback((conversationId: string, messageId: string, emoji: string, action: 'add' | 'remove') => {
        socket.emit('reactDMMessage', { conversationId, messageId, emoji, action });
    }, []);

    const handleDeleteDMMessage = useCallback((conversationId: string, messageId: string) => {
        socket.emit('deleteDMMessage', { conversationId, messageId });
    }, []);

    const handleEditDMMessage = useCallback((conversationId: string, messageId: string, newMessage: string) => {
        socket.emit('editDMMessage', { conversationId, messageId, newMessage });
    }, []);

    const handleSendDMGif = useCallback((conversationId: string, receiver: string, gifUrl: string, gifData: any, replyTo?: string) => {
        socket.emit('sendDMGif', { conversationId, receiver, messageId: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`, gifUrl, gifData, ...(replyTo ? { replyTo } : {}) });
    }, []);

    const handleSendDMSticker = useCallback((conversationId: string, receiver: string, stickerUrl: string, replyTo?: string) => {
        socket.emit('sendDMSticker', { conversationId, receiver, messageId: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`, stickerUrl, ...(replyTo ? { replyTo } : {}) });
    }, []);

    const handleDMFileUpload = useCallback(async (conversationId: string, receiver: string, file: File) => {
        try {
            const formData = new FormData();
            formData.append('file', file);
            const token = localStorage.getItem('accessToken');
            const response = await fetch(`${API_BASE_URL}/api/upload`, {
                method: 'POST',
                body: formData,
                credentials: 'include',
                headers: token ? { 'Authorization': `Bearer ${token}` } : {}
            });
            if (!response.ok) throw new Error(`Upload failed (${response.status})`);
            const { url, filename, originalName, mimetype, size } = await response.json();
            socket.emit('uploadDMFile', { conversationId, receiver, messageId: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`, fileData: { filename, originalName, mimetype, size, url } });
        } catch { addToast('Upload failed'); }
    }, []);

    // Friends Handlers
    const handleSendFriendRequest = useCallback((targetUsername: string) => {
        if (isGuest) {
            addToast('Please log in or sign up to add friends.');
            return;
        }
        socket.emit('sendFriendRequest', { targetUsername });
    }, [addToast, isGuest]);

    const handleCreateInvite = useCallback(async (roomName: string): Promise<string | null> => {
        try {
            const apiUrl = (
                process.env.NEXT_PUBLIC_API_URL ||
                process.env.NEXT_PUBLIC_SOCKET_URL ||
                'http://localhost:3001'
            ).replace(/\/+$/, '');
            const token = localStorage.getItem('accessToken');
            const response = await fetch(`${apiUrl}/api/invites/create`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    ...(token ? { Authorization: `Bearer ${token}` } : {}),
                },
                credentials: 'include',
                body: JSON.stringify({
                    roomName,
                    duration: '7d',
                    maxUses: 100,
                    description: `Invitation to ${roomName}`,
                }),
            });
            const data = await response.json();
            if (!response.ok) {
                addToast('Unable to create invite link.');
                return null;
            }
            const inviteLink = getInviteLink(data.code);
            if (!process.env.NEXT_PUBLIC_APP_URL && isLocalInviteLink(inviteLink)) {
                addToast('This invite only works on this device.');
            }
            return inviteLink;
        } catch {
            addToast('Unable to create invite link.');
            return null;
        }
    }, [addToast]);

    const handleRespondFriendRequest = useCallback((requestId: string, action: 'accept' | 'reject') => {
        socket.emit('respondFriendRequest', { requestId, action });
    }, []);

    const handleRemoveFriend = useCallback((friendUsername: string) => {
        socket.emit('removeFriend', { friendUsername });
    }, []);

    const handleBlockUser = useCallback((username: string) => {
        if (isGuest) {
            addToast('Please log in or sign up to block users.');
            return;
        }
        socket.emit('blockUser', { usernameToBlock: username });
    }, [addToast, isGuest]);

    const handleUnblockUser = useCallback((username: string) => {
        if (isGuest) {
            addToast('Please log in or sign up to unblock users.');
            return;
        }
        socket.emit('unblockUser', { usernameToUnblock: username });
    }, [addToast, isGuest]);

    const handleReportUser = useCallback(async (username: string, reason: string, details?: string) => {
        const apiUrl = (
            process.env.NEXT_PUBLIC_API_URL ||
            process.env.NEXT_PUBLIC_SOCKET_URL ||
            'http://localhost:3001'
        ).replace(/\/+$/, '');
        const token = localStorage.getItem('accessToken');
        const response = await fetch(`${apiUrl}/api/reports`, {
            method: 'POST',
            credentials: 'include',
            headers: {
                'Content-Type': 'application/json',
                ...(token ? { Authorization: `Bearer ${token}` } : {}),
            },
            body: JSON.stringify({ username, reason, details }),
        });
        const data = await response.json();
        if (!response.ok) {
            const errorMessage = Array.isArray(data.message) ? data.message.join(', ') : data.message;
            throw new Error(errorMessage || 'Could not submit the profile report.');
        }
        addToast(`Reported ${username} to moderators.`);
    }, [addToast]);

    const handleInviteToRoom = useCallback((targetUsername: string) => {
        setInviteModalTargetUsername(targetUsername);
    }, []);

    const confirmInviteToRoom = useCallback((roomId: string) => {
        if (inviteModalTargetUsername) {
            socket.emit('inviteUserToRoom', { targetUsername: inviteModalTargetUsername, roomId });
            setInviteModalTargetUsername(null);
        }
    }, [inviteModalTargetUsername]);

    const handleMarkDMAsRead = useCallback((conversationId: string) => {
        socket.emit('markDMAsRead', { conversationId });
    }, []);

    const handleLoadDMMessages = useCallback((conversationId: string) => {
        socket.emit('loadDMMessages', { conversationId });
    }, []);

    const handleViewProfile = useCallback((username: string, report = false) => {
        setIsSidebarOpen(true);
        // We pass this via a ref-like mechanism to SidebarMenu
        (window as any).__viewProfileUsername = username;
        window.dispatchEvent(new CustomEvent('viewProfileInSidebar', { detail: report ? { username, report } : username }));
    }, []);

    // Intercept both message links and preview cards before their click handlers.
    useEffect(() => {
        const openSharedProfile = (event: MouseEvent) => {
            if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey ||
                event.shiftKey || event.altKey || !(event.target instanceof Element)) return;
            const link = event.target.closest('a[href]');
            if (!(link instanceof HTMLAnchorElement) || link.hasAttribute('download')) return;
            const url = new URL(link.href);
            if (url.origin !== window.location.origin || url.username || url.password ||
                !['/', '/room/general'].includes(url.pathname) || url.searchParams.size !== 1) return;
            const name = url.searchParams.get('profile');
            if (!name || !/^[A-Za-z0-9_-]{1,50}$/.test(name)) return;

            event.preventDefault();
            event.stopPropagation();
            handleViewProfile(name);
        };
        document.addEventListener('click', openSharedProfile, true);
        return () => document.removeEventListener('click', openSharedProfile, true);
    }, [handleViewProfile]);

    const openedProfile = useRef('');
    useEffect(() => {
        const name = router.query.profile;
        if (!name) { openedProfile.current = ''; return; }
        if (!router.isReady || !joinedRoom || joinedRoom !== id || typeof name !== 'string' ||
            !/^[A-Za-z0-9_-]{1,50}$/.test(name) || openedProfile.current === name) return;
        openedProfile.current = name;
        handleViewProfile(name);
    }, [router.isReady, router.query.profile, joinedRoom, id, handleViewProfile]);

    const handleAvatarUpload = useCallback(async (file: File): Promise<string> => {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = (e) => {
                const imageData = e.target?.result as string;
                const cleanup = () => {
                    socket.off('avatarUpdated', onAvatarUpdated);
                    socket.off('error', onError);
                };

                const onAvatarUpdated = (data: any) => {
                    cleanup();
                    resolve(data.avatarUrl);
                };

                const onError = (data: any) => {
                    cleanup();
                    reject(new Error(data.message || 'Failed to upload avatar'));
                };

                socket.on('avatarUpdated', onAvatarUpdated);
                socket.on('error', onError);
                socket.emit('uploadAvatar', { imageData, filename: file.name });

                // Timeout
                setTimeout(() => {
                    cleanup();
                    reject(new Error('Avatar upload timeout'));
                }, 10000);
            };
            reader.onerror = () => reject(new Error('Failed to read file'));
            reader.readAsDataURL(file);
        });
    }, []);

    const handleCoverUpload = useCallback(async (file: File): Promise<string> => {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = (e) => {
                const imageData = e.target?.result as string;
                const onCoverUpdated = (data: any) => {
                    socket.off('coverPhotoUpdated', onCoverUpdated);
                    resolve(data.coverUrl);
                };
                socket.on('coverPhotoUpdated', onCoverUpdated);
                socket.emit('uploadCoverPhoto', { imageData, filename: file.name });

                setTimeout(() => {
                    socket.off('coverPhotoUpdated', onCoverUpdated);
                    reject(new Error('Cover upload timeout'));
                }, 10000);
            };
            reader.onerror = () => reject(new Error('Failed to read file'));
            reader.readAsDataURL(file);
        });
    }, []);

    const searchFilterUsers = getSearchFilterUsers(
        searchTarget,
        { name: activeUsername, displayName: localQuery?.displayName, avatar: localQuery?.avatar },
        siteUsers,
        dmConversations,
        activeDMConversation,
    );

    if (!id || !activeUsername) return <div className="flex items-center justify-center h-screen bg-gray-100 dark:bg-gray-900"><p className="text-gray-600 dark:text-gray-400">{t('Loading...')}</p></div>;

    return (
        <>
            {deniedRoom && <div className="fixed inset-0 z-[220] flex items-center justify-center bg-black/60 p-4">
                <section role="dialog" aria-modal="true" aria-labelledby="denied-title"
                    className="max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-xl p-4"
                    style={{ backgroundColor: 'var(--bg-primary)', color: 'var(--text-primary)' }}>
                    <h2 id="denied-title" className="break-words text-lg font-semibold">Access denied · {deniedRoom}</h2>
                    <p className="mt-1 text-sm">You are banned from this room. Other rooms remain available according to your permissions.</p>
                    <RoomAppeals key={deniedRoom} roomName={deniedRoom} />
                    <button type="button" className="rounded-lg border px-3 py-2" onClick={() => {
                        setDeniedRoom('');
                        if (deniedRoom === id) setIsSidebarOpen(true);
                    }}>{deniedRoom === id ? 'Open menu' : 'Close'}</button>
                </section>
            </div>}
            <div className="fixed top-3 right-3 max-w-[calc(100vw-1.5rem)] space-y-2 z-50">
                {toasts.map((toast: any) => (
                    <UserToast
                        key={toast.id}
                        text={toast.text}
                        onClose={() => setToasts(prev => prev.filter(t => t.id !== toast.id))}
                    />
                ))}
            </div>

            {/* Sidebar Menu */}
            {pickerRoom === id && id && roomAppearance.current?.canEdit && (
                <AppearancePicker chat={roomAppearance} close={() => setPickerRoom('')} />
            )}
            <SidebarMenu
                onRoomAppearance={!isGuest && roomAppearance.current?.canEdit ? () => setPickerRoom(id) : undefined}
                isOpen={isSidebarOpen}
                onClose={() => setIsSidebarOpen(false)}
                username={activeUsername}
                avatar={localQuery?.avatar}
                displayName={localQuery?.displayName}
                status={localQuery?.status}
                bio={localQuery?.bio}
                age={localQuery?.age}
                country={localQuery?.country}
                gender={localQuery?.gender}
                isGuest={isGuest}
                currentUserRole={currentUserRole}
                currentUserGlobalRole={currentUserData?.globalRole}
                notificationUnreadCount={notificationUnreadCount}
                onNotificationUnreadCountChange={handleNotificationUnreadCountChange}
                onNotificationModeChange={handleNotificationModeChange}
                dmConversations={dmConversations}
                activeDMConversation={activeDMConversation}
                dmMessages={dmMessages}
                dmUnreadTotal={dmUnreadTotal}
                onStartDM={handleStartDM}
                onSendDMMessage={handleSendDMMessage}
                onDeleteDM={handleDeleteDMConversation}
                onMarkDMAsRead={handleMarkDMAsRead}
                onLoadDMMessages={handleLoadDMMessages}
                onViewProfile={handleViewProfile}
                rooms={rooms}
                currentRoom={id as string}
                roomCountInfo={roomCountInfo}
                roomBans={roomBans}
                onCreateRoom={(data) => new Promise<void>((resolve, reject) => {
                    let settled = false;
                    const timeout = setTimeout(() => {
                        settled = true;
                        reject(new Error('Room creation timed out. Please check your room list before retrying.'));
                    }, 30000);

                    socket.emit('createRoom', data, (response: { success: boolean; message?: string }) => {
                        if (settled) return;
                        settled = true;
                        clearTimeout(timeout);

                        if (response?.success) {
                            resolve();
                        } else {
                            reject(new Error(response?.message || 'Failed to create room. Please try again.'));
                        }
                    });
                })}
                onJoinRoom={(roomName) => { void router.push(`/room/${encodeURIComponent(roomName)}`); }}
                onLeaveRoom={(roomName) => socket.emit('leaveRoom', { room: roomName })}
                onDeleteRoom={(roomId) => socket.emit('deleteRoom', { roomId })}
                onUpdateRoom={(roomId, updates) => new Promise((resolve, reject) => {
                    let settled = false;
                    const timeout = setTimeout(() => {
                        if (settled) return;
                        settled = true;
                        reject(new Error(t('Room update timed out. Please try again.')));
                    }, 10000);
                    socket.emit('updateRoom', { roomId, ...updates }, (response: { success: boolean; message?: string }) => {
                        if (settled) return;
                        settled = true;
                        clearTimeout(timeout);
                        if (response?.success) resolve();
                        else reject(new Error(response?.message || t('Failed to update room. Please try again.')));
                    });
                })}
                onCreateInvite={handleCreateInvite}
                onSwitchRoom={(roomName) => { void router.push(`/room/${encodeURIComponent(roomName)}`); }}
                onUnbanUser={(room, username) => socket.emit('unbanUser', { room, username })}
                onGetRoomBans={(room) => socket.emit('getRoomBans', { room })}
                onUpdateProfile={(updates) => socket.emit('updateProfile', { updates })}
                onAccountUsernameChanged={async () => {
                    await router.replace({
                        pathname: router.pathname,
                        query: router.query,
                    }, undefined, { shallow: true });
                    window.location.reload();
                }}
                onAccountDisplayNameChanged={(displayName) => {
                    setLocalQuery(prev => prev ? { ...prev, displayName } : prev);
                }}
                onAvatarUpload={handleAvatarUpload}
                onCoverUpload={handleCoverUpload}
                pinnedMessages={pinnedMessages}
                messages={messages}
                allSiteUsers={siteUsers}
                friends={friends}
                friendRequests={friendRequests}
                onSendFriendRequest={handleSendFriendRequest}
                onRespondFriendRequest={handleRespondFriendRequest}
                onRemoveFriend={handleRemoveFriend}
                onBlockUser={handleBlockUser}
                onUnblockUser={handleUnblockUser}
                onReportProfile={handleReportUser}
                onInviteToRoom={handleInviteToRoom}
                roomModeration={{
                    roomName: id as string,
                    currentUser: activeUsername,
                    currentUserRole,
                    currentUserGlobalRole: currentUserData?.globalRole,
                    users,
                    bans: roomBans,
                    mutes: roomMutes,
                    onKickUser: (username, guestId) => socket.emit('kickUser', { room: id, username, ...(guestId ? { guestId } : {}) }),
                    onBanUser: (username, room, reason, duration, guestId) => socket.emit('banUser', { room, username, reason, duration, ...(guestId ? { guestId } : {}) }),
                    onUnbanUser: (username, guestId) => socket.emit('unbanUser', { room: id, username, ...(guestId ? { guestId } : {}) }),
                    onPlatformBanUser: (username, guestId) => socket.emit('platformBan', { username, ...(guestId ? { guestId } : {}) }),
                    onMuteUser: (username, duration, reason, guestId) => socket.emit('muteUser', {
                        room: id,
                        username,
                        duration,
                        reason,
                        ...(guestId ? { guestId } : {}),
                    }),
                    onUnmuteUser: (username, guestId) => socket.emit('unmuteUser', { room: id, username, ...(guestId ? { guestId } : {}) }),
                    onPromoteUser: (username, role) => socket.emit('promoteUser', { room: id, username, role }),
                    onSetGlobalRole: (username, globalRole) => new Promise((resolve, reject) => {
                        socket.emit('setGlobalRole', { username, globalRole }, (response: { success: boolean; message?: string }) => {
                            if (response?.success) resolve();
                            else reject(new Error(response?.message || t('Failed to update the global role.')));
                        });
                    }),
                }}
                blockedUsers={blockedUsers}
            />


            <main className="orbit-screen orbit-room flex gap-3 md:p-3 xl:p-5" style={{ backgroundColor: 'var(--bg-secondary)' }}>
                <div className="orbit-conversation flex flex-col min-w-0 min-h-0 md:rounded-2xl shadow-sm overflow-hidden relative" style={{ flex: 1, backgroundColor: 'var(--bg-primary)' }}>

                    {/* Header */}
                    <div className="orbit-room-header px-2 py-2 z-10 border-b shrink-0" style={{ backgroundColor: 'var(--bg-primary)', borderColor: 'var(--border-color)' }}>
                        <div className="flex items-center justify-between">
                            <div className="flex min-w-0 items-center gap-2 flex-1 overflow-hidden">
                                <button 
                                    onClick={() => setIsSidebarOpen(true)} 
                                    className="p-2 rounded-lg relative transition-colors group shrink-0"
                                    style={{ backgroundColor: 'var(--bg-secondary)' }} 
                                    aria-label={t('Open menu')}
                                    aria-expanded={isSidebarOpen}
                                >
                                    <Menu className="w-6 h-6" style={{ color: 'var(--text-primary)' }} />
                                    {(notificationUnreadCount + dmUnreadTotal) > 0 && (
                                        <span className="absolute top-0 right-0 min-w-5 h-5 px-1 bg-red-500 text-white text-xs font-bold rounded-full flex items-center justify-center transform scale-90 translate-x-1 -translate-y-1">
                                            {notificationUnreadCount + dmUnreadTotal > 99 ? '99+' : notificationUnreadCount + dmUnreadTotal}
                                        </span>
                                    )}
                                </button>
                                {currentRoomInfo?.avatar ? (
                                    <img src={resolveMediaUrl(currentRoomInfo.avatar)} alt="" className="orbit-room-avatar w-10 h-10 rounded-full object-cover shrink-0 shadow-sm" />
                                ) : (
                                    <div className="orbit-room-avatar w-10 h-10 bg-gradient-to-br from-blue-500 to-blue-600 rounded-full flex items-center justify-center text-white font-semibold shrink-0 shadow-sm">
                                        {(currentRoomInfo?.displayName || id)?.charAt(0).toUpperCase() || '?'}
                                    </div>
                                )}
                                <div className="min-w-0">
                                    <h2 className="text-base font-semibold truncate capitalize" style={{ color: 'var(--text-primary)' }}>
                                        {/* FIX: Handle undefined id */}
                                        {currentRoomInfo?.displayName || currentRoomInfo?.name || (id && typeof id === 'string' ? id : t('Loading...'))}
                                    </h2>
                                    <span className="block truncate text-xs" style={{ color: 'var(--text-muted)' }}>
                                        <span role="status">{!isConnected && t('Connecting...')}</span>
                                        {isConnected && <><span className="orbit-message-count">{messages.length} {t('messages')} · </span>{users.length} {t('users')}</>}
                                    </span>
                                    {currentRoomInfo?.description && (
                                        <p className="orbit-room-description text-xs truncate mt-0.5" style={{ color: 'var(--text-muted)' }}>
                                            {currentRoomInfo.description}
                                        </p>
                                    )}
                                </div>
                            </div>

                            <div className="orbit-room-tools flex shrink-0 items-center">
                                {/* Search Component */}
                                <div className="orbit-quick-search relative group">
                                    <div className="relative flex items-center">
                                        <input
                                            type="text"
                                            placeholder={t('Search messages...')}
                                            className="w-full pl-9 pr-4 py-2 rounded-xl text-sm border outline-none focus:ring-2 focus:ring-blue-500/50 transition-all font-medium"
                                            style={{ backgroundColor: 'var(--bg-secondary)', borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
                                            value={searchQuery}
                                            onChange={(e) => {
                                                const val = e.target.value;
                                                setSearchQuery(val);
                                                if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);
                                                if (val.length > 2) {
                                                    searchTimeoutRef.current = setTimeout(() => {
                                                        handleSearchMessages(val, {});
                                                    }, 300);
                                                } else {
                                                    setSearchResults([]);
                                                    setIsSearching(false);
                                                }
                                            }}
                                            onKeyDown={(e) => {
                                                if (e.key === 'Enter') {
                                                    if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);
                                                    handleSearchMessages(searchQuery, {});
                                                }
                                            }}
                                        />
                                        <Search className="w-4 h-4 absolute left-3" style={{ color: 'var(--text-muted)' }} />

                                        {/* Dropdown Results */}
                                        {searchQuery && (
                                            <div className="absolute top-full left-0 right-0 mt-2 rounded-2xl shadow-2xl border overflow-hidden z-[60] animate-in fade-in slide-in-from-top-2" style={{ backgroundColor: 'var(--bg-primary)', borderColor: 'var(--border-color)' }}>
                                                {isSearching ? (
                                                    <div className="p-8 text-center flex flex-col items-center gap-3">
                                                        <div className="w-6 h-6 border-2 border-blue-500 border-t-transparent rounded-full animate-spin"></div>
                                                        <span className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>{t('Searching Archive...')}</span>
                                                    </div>
                                                ) : searchResults.length > 0 ? (
                                                    <div className="max-h-[min(400px,55dvh)] overflow-y-auto py-2 custom-scrollbar">
                                                        <div className="px-4 py-2 text-[10px] font-bold uppercase tracking-widest" style={{ color: 'var(--text-muted)' }}>{searchResults.length} {t('Results')}</div>
                                                        {searchResults.map((msg: any) => (
                                                            <div
                                                                key={msg._id}
                                                                className="px-4 py-3 hover:bg-gray-50 dark:hover:bg-gray-700/40 cursor-pointer border-b last:border-0 transition-colors group/result"
                                                                style={{ borderColor: 'var(--border-color)' }}
                                                                onClick={() => {
                                                                    window.dispatchEvent(new CustomEvent('jumpToMessage', { detail: msg._id }));
                                                                    setSearchQuery('');
                                                                    setSearchResults([]);
                                                                }}
                                                            >
                                                                <div className="flex justify-between items-center mb-1">
                                                                    <span className="text-xs font-bold text-blue-500 truncate">{msg.sender}</span>
                                                                    <span className="text-[10px] font-medium" style={{ color: 'var(--text-muted)' }}>
                                                                        {formatDate(msg.createdAt)}
                                                                    </span>
                                                                </div>
                                                                <p className="text-sm line-clamp-2 leading-relaxed" style={{ color: 'var(--text-primary)' }}>{msg.message}</p>
                                                            </div>
                                                        ))}
                                                    </div>
                                                ) : (
                                                    <div className="p-10 text-center flex flex-col items-center gap-3">
                                                        <div className="w-12 h-12 bg-gray-50 dark:bg-gray-700/50 rounded-full flex items-center justify-center">
                                                            <Search className="w-6 h-6" style={{ color: 'var(--text-muted)' }} />
                                                        </div>
                                                        <div>
                                                            <p className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>{t('No messages found')}</p>
                                                            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{t('Try a different keyword')}</p>
                                                        </div>
                                                    </div>
                                                )}
                                            </div>
                                        )}
                                    </div>
                                </div>

                                {!isGuest && (
                                    <details className="orbit-history shrink-0"
                                        onKeyDown={event => {
                                            if (event.key === 'Escape') {
                                                event.currentTarget.open = false;
                                                event.currentTarget.querySelector('summary')?.focus();
                                            }
                                        }}
                                        onBlur={event => {
                                            if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
                                        }}>
                                        <summary aria-label="Room history options" className="cursor-pointer list-none p-2 text-xl">⋮</summary>
                                        <div className="absolute right-0 top-full z-50 w-56 rounded-xl border p-1 shadow-xl theme-menu"
                                            style={{ backgroundColor: 'var(--bg-primary)' }}>
                                            <button type="button" className="block w-full p-3 text-left text-sm" onClick={event => {
                                                event.currentTarget.closest('details')?.removeAttribute('open');
                                                if (window.confirm('Clear room history only for you? This cannot be undone.')) {
                                                    socket.emit('clearRoomHistory', { room: id });
                                                }
                                            }}>Clear Chat for Me</button>
                                            {clearableRoom === id && (
                                                <button type="button" className="block w-full p-3 text-left text-sm text-red-500" onClick={event => {
                                                    event.currentTarget.closest('details')?.removeAttribute('open');
                                                    if (window.prompt(`Clear chat for everyone? Type "${id}" to confirm. This cannot be undone.`) === id) {
                                                        socket.emit('clearRoomForEveryone', { room: id });
                                                    }
                                                }}>Clear Chat for Everyone</button>
                                            )}
                                        </div>
                                    </details>
                                )}

                                {!isGuest && (
                                    <button
                                        onClick={() => {
                                            setShowDMCard(true);
                                            socket.emit('getDMConversations');
                                        }}
                                        className="relative shrink-0 p-2.5 rounded-full shadow-lg transition-all hover:scale-110 bg-gradient-to-r from-blue-500 to-purple-500 text-white"
                                        title={t('Direct Messages')}
                                        aria-label={t('Open direct messages')}
                                    >
                                        <MessageCircle className="w-5 h-5" />
                                        {dmUnreadTotal > 0 && (
                                            <span className="absolute -top-1 -right-1 min-w-5 h-5 px-1 bg-red-500 text-white text-xs font-bold rounded-full flex items-center justify-center">
                                                {dmUnreadTotal > 99 ? '99+' : dmUnreadTotal}
                                            </span>
                                        )}
                                    </button>
                                )}

                                <button
                                    type="button"
                                    onClick={() => { if (showSearch) closeSearch(); else openRoomSearch(); }}
                                    aria-label={t('Advanced filters')}
                                    aria-expanded={showSearch}
                                    className={`p-2 rounded-xl transition-all shadow-sm ${showSearch ? 'bg-blue-500 text-white shadow-blue-500/20' : 'hover:opacity-80'}`}
                                    style={{ backgroundColor: !showSearch ? 'var(--bg-secondary)' : undefined, color: !showSearch ? 'var(--text-secondary)' : undefined }}
                                >
                                    <Filter className="w-5 h-5" />
                                </button>

                                <div className="orbit-identity text-sm truncate border-l pl-3" style={{ borderColor: 'var(--border-color)' }}>
                                    <span className="font-medium" style={{ color: 'var(--text-muted)' }}>{localQuery?.displayName || activeUsername}</span>
                                </div>

                                <button aria-expanded={showUserList && !(desktop && showSearch)} onClick={() => {
                                    if (desktop && showSearch) { closeSearch(); setShowUserList(true); }
                                    else setShowUserList(!showUserList);
                                }} className={`p-2 rounded-xl transition-all relative shadow-sm ${showUserList ? 'bg-blue-500 text-white shadow-blue-500/20 hover:bg-blue-600' : 'hover:opacity-80'}`} style={{ backgroundColor: !showUserList ? 'var(--bg-secondary)' : undefined, color: !showUserList ? 'var(--text-secondary)' : undefined }} aria-label={t('Toggle user list')}>
                                    <Users className="w-5 h-5" />
                                    {users.length > 0 && <span className={`absolute -top-1.5 -right-1.5 text-[10px] font-bold rounded-lg px-1.5 py-0.5 border-2 ${showUserList ? 'bg-white text-blue-500 border-blue-500' : 'bg-blue-500 text-white border-white dark:border-gray-800'}`}>{users.length}</span>}
                                </button>
                            </div>
                        </div>
                    </div>

                    {roomAppearance.error && roomAppearance.connected && (
                        <button className="py-1 text-xs text-blue-400" onClick={roomAppearance.retry}>
                            Background unavailable · Retry
                        </button>
                    )}
                    <ChatWindow
                        background={roomAppearance.style}
                        badgeProfiles={badgeProfiles}
                        messages={messages}
                        hasMoreMessages={hasMoreRoomMessages}
                        onLoadOlderMessages={loadOlderRoomMessages}
                        onAtBottomChange={handleChatAtBottomChange}
                        onReact={handleReact}
                        currentUser={activeUsername}
                        currentUserRole={currentUserRole}
                        currentUserGlobalRole={currentUserData?.globalRole}
                        users={users}
                        profileUsers={siteUsers}
                        onDeleteMessage={(messageId) => socket.emit('deleteMessage', { room: id, messageId })}
                        reportConversation={{ type: 'room', id, label: currentRoomInfo?.displayName || id }}
                        onReportSubmitted={(result) => addToast(result.message || 'Message reported. You can follow it in My Complaints.')}
                        onReplyToMessage={setReplyingTo}
                        onEditMessage={(msgId, text) => socket.emit('editMessage', { messageId: msgId, newMessage: text, room: id })}
                        onPinMessage={(msgId) => socket.emit('pinMessage', { room: id, messageId: msgId })}
                        onUnpinMessage={(msgId) => socket.emit('unpinMessage', { room: id, messageId: msgId })}
                        forwardRooms={rooms.map((room: any) => ({ name: room.name, displayName: room.displayName }))}
                        forwardConversations={dmConversations.filter((conversation: any) => conversation.otherUser).map((conversation: any) => ({ id: conversation._id, label: conversation.otherUser.displayName || conversation.otherUser.username }))}
                        onForwardMessage={(messageId, destinations, caption) => handleForwardMessage('room', messageId, destinations, caption, id)}
                        pinnedMessages={pinnedMessages}
                        onlineUsers={users.filter(u => u.isActive).map(u => u.name)}
                        unreadMessageId={unreadMessageId}
                        onJumpToMessage={() => { }}
                    />

                    <TypingIndicator users={typingUsers} />

                    <MessageInput
                        key={id}
                        onSend={handleSend}
                        onFileUpload={handleFileUpload}
                        onVoiceRecord={handleVoiceRecord}
                        onSendGif={handleSendGif}
                        onSendSticker={handleSendSticker}
                        replyTo={replyingTo}
                        replyPreview={replyingTo ? `${replyingTo.sender}: ${replyingTo.message.substring(0, 50)}` : ''}
                        replyPreviewData={replyingTo ? { sender: replyingTo.sender, message: replyingTo.message, messageType: replyingTo.messageType, fileData: replyingTo.fileData } : null}
                        onCancelReply={() => setReplyingTo(null)}
                        disabled={!isConnected}
                        users={users.map(u => u.name)}
                        onTyping={(isTyping) => {
                            if (typeof id === 'string' && id.length > 0) {
                                socket.emit('typing', { room: id, isTyping: Boolean(isTyping) });
                            }
                        }}
                    />
                </div>

                {showSearch && (
                    <SearchPanel
                        key={searchTarget ? `${searchTarget.type}:${searchTarget.id}` : 'room'}
                        isOpen={showSearch}
                        onClose={closeSearch}
                        results={searchResults}
                        onSearch={handleSearchMessages}
                        onJumpToMessage={handleJumpToSearchMessage}
                        users={searchFilterUsers}
                        restrictUserFilters={searchTarget?.type === 'dm'}
                        currentUsername={activeUsername}
                        isLoading={isSearching}
                        hasMore={searchHasMore}
                        allowAllScope={!isGuest}
                        initialQuery={searchQueryText}
                        initialFilters={searchFilters}
                        initialScope={searchScope}
                        initialScrollTop={searchScrollTop}
                        onStateChange={handleSearchStateChange}
                    />
                )}

                {showUserList && !showSearch && (desktop ? (
                    <aside aria-label="Active users" className="h-full w-72 shrink-0">
                        <UserList users={users} currentUser={activeUsername} isOpen showToggle={false} badgeProfiles={badgeProfiles} onStartDM={!isGuest ? handleStartDM : undefined} onViewProfile={handleViewProfile} />
                    </aside>
                ) : (
                    <div ref={usersPanel} className="orbit-screen z-40" role="dialog" aria-modal="true" aria-label="Active users" tabIndex={-1}>
                        <div className="absolute inset-0 bg-black/50" onClick={() => setShowUserList(false)} />
                        <div className="absolute right-0 top-0 h-full w-80 max-w-full shadow-xl" style={{ backgroundColor: 'var(--bg-primary)' }}>
                            <UserList users={users} currentUser={activeUsername} isOpen showToggle badgeProfiles={badgeProfiles}
                                onToggle={() => setShowUserList(false)}
                                onStartDM={isGuest ? undefined : name => { setShowUserList(false); handleStartDM(name); }}
                                onViewProfile={name => { setShowUserList(false); handleViewProfile(name); }} />
                        </div>
                    </div>
                ))}
            </main>

            {/* Invite Modal */}
            {inviteModalTargetUsername && (
                <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 backdrop-blur-sm animate-in fade-in">
                    <div className="bg-white dark:bg-gray-800 rounded-2xl shadow-xl p-6 w-[90%] orbit-dialog max-w-sm overflow-y-auto border border-gray-200 dark:border-gray-700">
                        {(() => {
                            const targetUser = siteUsers.find(user =>
                                (user.username || user.name) === inviteModalTargetUsername
                            );
                            const globalInvitePermission = ['owner', 'admin', 'global_mod'].includes(
                                currentUserData?.globalRole || currentUserRole
                            );
                            const inviteableRooms = rooms.filter(room => {
                                const isMember = room.members?.includes(activeUsername as string);
                                const isRoomOwner = (room.owner || room.createdBy) === activeUsername;
                                const isRoomModerator = room.moderators?.includes(activeUsername as string);
                                const hasRoomAccess = isMember || isRoomOwner || isRoomModerator;
                                const hasInvitePermission =
                                    isRoomOwner || isRoomModerator || globalInvitePermission;
                                return hasRoomAccess && hasInvitePermission &&
                                    !room.members?.includes(inviteModalTargetUsername);
                            });

                            return (
                                <>
                                    <div className="mb-4 flex items-center gap-3 border-b border-gray-200 pb-4 dark:border-gray-700">
                                        {targetUser?.avatar ? (
                                            <img src={targetUser.avatar} alt="" className="h-11 w-11 rounded-full object-cover" />
                                        ) : (
                                            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-indigo-600 font-semibold text-white">
                                                {inviteModalTargetUsername.charAt(0).toUpperCase()}
                                            </span>
                                        )}
                                        <div className="min-w-0">
                                            <h3 className="truncate text-lg font-bold dark:text-white">
                                                Invite {targetUser?.displayName || inviteModalTargetUsername}
                                            </h3>
                                            <p className="truncate text-xs text-gray-500 dark:text-gray-400">
                                                @{inviteModalTargetUsername}
                                            </p>
                                        </div>
                                    </div>
                        <div className="flex flex-col gap-2 max-h-[50vh] overflow-y-auto mb-4">
                            {inviteableRooms.length === 0 ? (
                                <div className="py-4 text-center text-gray-500 dark:text-gray-400">No rooms are available for you to invite users to.</div>
                            ) : (
                                inviteableRooms.map(room => (
                                    <button
                                        key={room._id}
                                        onClick={() => confirmInviteToRoom(room._id)}
                                        className="text-left px-4 py-3 rounded-lg flex items-center gap-3 transition-colors bg-gray-50 dark:bg-gray-700/50 hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black group border border-gray-100 dark:border-gray-600"
                                    >
                                        <div className="flex-1 min-w-0 font-medium">
                                            {room.name} {room.type === 'private' ? '(Private)' : ''}
                                        </div>
                                    </button>
                                ))
                            )}
                        </div>
                        <div className="pt-3 border-t dark:border-gray-700 border-gray-200">
                            <button
                                onClick={() => setInviteModalTargetUsername(null)}
                                className="w-full px-4 py-2.5 bg-gray-100 hover:bg-gray-200 dark:bg-gray-700 dark:hover:bg-gray-600 dark:text-gray-200 font-semibold rounded-lg transition-colors border border-transparent dark:border-gray-600 text-sm"
                            >
                                Cancel
                            </button>
                        </div>
                                </>
                            );
                        })()}
                    </div>
                </div>
            )}

            {/* Floating DM Card */}
            <DMFloatingCard
                isOpen={showDMCard}
                onClose={() => { setShowDMCard(false); setDmBlockedInfo(null); }}
                currentUser={activeUsername}
                currentDisplayName={localQuery?.displayName}
                conversations={dmConversations}
                activeDMConversation={activeDMConversation}
                dmMessages={dmMessages}
                dmUnreadTotal={dmUnreadTotal}
                onStartDM={handleStartDM}
                onSendDMMessage={handleSendDMMessage}
                onDeleteDM={handleDeleteDMConversation}
                onMarkDMAsRead={handleMarkDMAsRead}
                onLoadDMMessages={handleLoadDMMessages}
                onViewProfile={handleViewProfile}
                onReactDM={handleReactDM}
                onDeleteDMMessage={handleDeleteDMMessage}
                onEditDMMessage={handleEditDMMessage}
                onSendDMGif={handleSendDMGif}
                onSendDMSticker={handleSendDMSticker}
                onForwardMessage={(conversationId, messageId, destinations, caption) => handleForwardMessage('dm', messageId, destinations, caption, undefined, conversationId)}
                forwardRooms={rooms.map((room: any) => ({ name: room.name, displayName: room.displayName }))}
                onDMFileUpload={handleDMFileUpload}
                blockedInfo={dmBlockedInfo}
                onClearBlockedInfo={() => setDmBlockedInfo(null)}
                onPinDMMessage={(convId, msgId) => socket.emit('pinDMMessage', { conversationId: convId, messageId: msgId })}
                onUnpinDMMessage={(convId, msgId) => socket.emit('unpinDMMessage', { conversationId: convId, messageId: msgId })}
                jumpTarget={dmJumpTarget}
                onReportSubmitted={(result) => addToast(result.message || 'Message reported. You can follow it in My Complaints.')}
            />

            {sessionExpired && (
                <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/60 p-4" role="alertdialog" aria-modal="true">
                    <div className="w-full max-w-sm rounded-2xl border p-6 text-center shadow-xl" style={{ backgroundColor: 'var(--bg-primary)', borderColor: 'var(--border-color)' }}>
                        <h2 className="text-lg font-semibold" style={{ color: 'var(--text-primary)' }}>Session expired</h2>
                        <p className="mt-2 text-sm" style={{ color: 'var(--text-secondary)' }}>
                            Your session has ended. Please log in again to continue. Draft text stays in this tab.
                        </p>
                        <button
                            onClick={() => { window.location.href = '/'; }}
                            className="mt-4 w-full rounded-lg bg-blue-500 px-4 py-2 font-medium text-white hover:bg-blue-600"
                        >
                            Log in
                        </button>
                    </div>
                </div>
            )}

        </>
    );
}
