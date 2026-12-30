import UserBadges from './badges/UserBadges';
import { useBadgeProfiles } from '../utils/badge-api';
import { useOverlay } from '../utils/useOverlay';
import { useEffect, useState, useRef } from 'react';
import {
    User, Calendar, MapPin, Clock, Shield, Users as UsersIcon,
    MessageCircle, Globe, Cake, UserCheck, Activity, Edit, X, Check,
    Camera, Loader2, UserPlus, MoreVertical, Share2, UserX, Ban, Bell, BellOff
} from 'lucide-react';
import socket, { handleAuthExpiry } from '../utils/socket';
import { useLanguageRegion } from '../pages/_app';
import { canModerateProfileTarget, getUserRoleBadges, resolveEffectiveGlobalRole } from '../utils/roleLabels';
import AchievementsSection from './badges/AchievementsSection';

type ProfileReportReason =
    | 'impersonation'
    | 'offensive_content'
    | 'harassment'
    | 'scam'
    | 'spam'
    | 'inappropriate_profile'
    | 'other';

const PROFILE_REPORT_REASONS: Array<{ value: ProfileReportReason; label: string }> = [
    { value: 'impersonation', label: 'Fake account or impersonation' },
    { value: 'offensive_content', label: 'Offensive profile content' },
    { value: 'harassment', label: 'Harassment' },
    { value: 'scam', label: 'Scam or fraud' },
    { value: 'spam', label: 'Spam' },
    { value: 'inappropriate_profile', label: 'Inappropriate profile' },
    { value: 'other', label: 'Other' },
];

export interface RoomModerationContext {
    roomName: string;
    currentUser: string;
    currentUserRole?: string;
    currentUserGlobalRole?: string;
    users: Array<{ name: string; role?: string; globalRole?: string; identityType?: 'registered' | 'guest'; guestId?: string }>;
    bans: Array<{ username: string; expiresAt?: string | Date }>;
    mutes: Array<{ username: string; expiresAt?: string | Date }>;
    onKickUser?: (username: string, guestId?: string) => void;
    onBanUser?: (username: string, roomName: string, reason: string, duration: number, guestId?: string) => void;
    onUnbanUser?: (username: string, guestId?: string) => void;
    onPlatformBanUser?: (username: string, guestId?: string) => void;
    onMuteUser?: (username: string, durationMinutes: number, reason: string, guestId?: string) => void;
    onUnmuteUser?: (username: string, guestId?: string) => void;
    onPromoteUser?: (username: string, role: 'moderator' | 'member') => void;
    onSetGlobalRole?: (username: string, role: 'user' | 'global_mod' | 'admin') => Promise<void>;
}

interface ProfileCardProps {
    reportOnOpen?: boolean;
    onReportOpened?: () => void;
    username: string;
    isOwnProfile?: boolean;
    isGuest?: boolean;
    onStartDM?: (username: string) => void;
    onSendFriendRequest?: (username: string) => void;
    onUpdateProfile?: (updates: any) => void;
    onAvatarUpload?: (file: File) => Promise<string>;
    onCoverUpload?: (file: File) => Promise<string>;
    onClose?: () => void;
    onBlockUser?: (username: string) => void;
    onUnblockUser?: (username: string) => void;
    onInviteToRoom?: (username: string) => void;
    onReportProfile?: (username: string, reason: ProfileReportReason, details?: string) => Promise<void>;
    roomModeration?: RoomModerationContext;
    fallbackData?: Partial<ProfileData>;
}

interface ProfileData {
    username: string;
    displayName: string;
    avatar?: string;
    coverPhoto?: string;
    bio: string;
    age?: number;
    country?: string;
    gender?: string;
    status: string;
    lastSeen?: string;
    canViewLastSeen?: boolean;
    globalRole?: string; // note optional
    role?: string; // room role (e.g., 'moderator' | 'owner' | 'member')
    createdAt: string;
    isFriend?: boolean;
    isBlocked?: boolean;
    isFollowing?: boolean;
    followersCount?: number;
    followingCount?: number;
    friendsCount?: number;
    identityType?: 'registered' | 'guest';
    isGuest?: boolean;
    guestId?: string;
    currentRoom?: string | null;
    guestLabel?: string;
    availableModerationActions?: string[];
}


export default function ProfileCard({
    username, reportOnOpen, onReportOpened, isOwnProfile, isGuest, onStartDM, onSendFriendRequest, onUpdateProfile, onAvatarUpload, onCoverUpload, onClose, onBlockUser, onUnblockUser, onInviteToRoom, onReportProfile, roomModeration, fallbackData
}: ProfileCardProps) {
    const { formatDate: formatLocalizedDate, t } = useLanguageRegion();
    const canEditProfile = !!isOwnProfile && !isGuest && !!onUpdateProfile;
    const canUploadAvatar = canEditProfile && !!onAvatarUpload;
    const canUploadCover = canEditProfile && !!onCoverUpload;
    const [copiedUser, setCopiedUser] = useState('');
    const shareProfile = async (name: string) => {
        const url = new URL('/', window.location.origin);
        url.searchParams.set('profile', name);
        if (navigator.share) {
            try {
                await navigator.share({ title: '@' + name + ' on Orbit', url: url.href });
                return;
            } catch (error) {
                if (error instanceof Error && error.name === 'AbortError') return;
            }
        }
        try {
            await navigator.clipboard.writeText(url.href);
            setCopiedUser(name);
            window.setTimeout(() => setCopiedUser(''), 2500);
        } catch {
            window.prompt('Copy this profile link', url.href);
        }
    };
    const [profile, setProfile] = useState<ProfileData | null>(null);
    const [loading, setLoading] = useState(true);
    const [targetRoomContext, setTargetRoomContext] = useState<{ globalRole?: string; isPlatformOwner?: boolean; verified?: boolean; canManageGlobalRoles?: boolean; rooms: Array<{ name: string; targetRole: string; canPromote: boolean }> } | null>(null);
    const [targetRoomsLoading, setTargetRoomsLoading] = useState(false);
    const [liveGlobalRole, setLiveGlobalRole] = useState<string | undefined>();

    // Edit states
    const [isEditing, setIsEditing] = useState(false);
    const [editBio, setEditBio] = useState('');
    const [editStatus, setEditStatus] = useState('');
    const [editDisplayName, setEditDisplayName] = useState('');
    const [editAge, setEditAge] = useState<number | ''>('');
    const [isUploading, setIsUploading] = useState(false);
    const [previewAvatar, setPreviewAvatar] = useState<string | null>(null);
    const [isUploadingCover, setIsUploadingCover] = useState(false);
    const [previewCover, setPreviewCover] = useState<string | null>(null);
    const [showOptionsPopup, setShowOptionsPopup] = useState(false);
    const [globalRoleActionError, setGlobalRoleActionError] = useState('');
    const [profileBlocked, setProfileBlocked] = useState(false);
    const [isFollowing, setIsFollowing] = useState(false);
    const [followersCount, setFollowersCount] = useState(0);
    const [followingCount, setFollowingCount] = useState(0);
    const [followBusy, setFollowBusy] = useState(false);
    const [followError, setFollowError] = useState('');
    const [guestActionError, setGuestActionError] = useState('');
    const [showReportModal, setShowReportModal] = useState(false);
    useEffect(() => {
        if (reportOnOpen && !isGuest && !isOwnProfile && onReportProfile) {
            setShowReportModal(true);
            onReportOpened?.();
        }
    }, [reportOnOpen, onReportOpened, isGuest, isOwnProfile, onReportProfile]);
    const [reportReason, setReportReason] = useState<ProfileReportReason>('impersonation');
    const [reportDetails, setReportDetails] = useState('');
    const [reportBusy, setReportBusy] = useState(false);
    const [reportError, setReportError] = useState('');
    const [isSaving, setIsSaving] = useState(false);
    const [showMuteDialog, setShowMuteDialog] = useState(false);
    const [muteDuration, setMuteDuration] = useState(5);
    const [muteReason, setMuteReason] = useState('');
    const [showBanDialog, setShowBanDialog] = useState(false);
    const banDialog = useOverlay<HTMLDivElement>(showBanDialog, () => setShowBanDialog(false));
    const muteDialog = useOverlay<HTMLDivElement>(showMuteDialog, () => setShowMuteDialog(false));
    const reportDialog = useOverlay<HTMLDivElement>(showReportModal, () => {
        if (!reportBusy) setShowReportModal(false);
    });
    const [selectedBanRoom, setSelectedBanRoom] = useState('');
    const [banDuration, setBanDuration] = useState(0);
    const [banReason, setBanReason] = useState('');
    const [emailVerified, setEmailVerified] = useState<boolean | null>(null);
    const [verificationRequested, setVerificationRequested] = useState(false);
    const [verificationCode, setVerificationCode] = useState('');
    const [verificationBusy, setVerificationBusy] = useState(false);
    const [verificationError, setVerificationError] = useState('');
    const [verificationMessage, setVerificationMessage] = useState('');
    const [verificationStatusError, setVerificationStatusError] = useState('');
    const [verificationStatusAttempt, setVerificationStatusAttempt] = useState(0);

    const fileInputRef = useRef<HTMLInputElement>(null);
    const coverInputRef = useRef<HTMLInputElement>(null);
    const badgeProfiles = useBadgeProfiles([username]);
    const achievementsRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const handleOpenBadgeCollection = (event: Event) => {
            const detail = (event as CustomEvent<{ username?: string }>).detail;
            if (!detail?.username || detail.username.toLowerCase() !== username.toLowerCase()) return;
            achievementsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            achievementsRef.current?.focus({ preventScroll: true });
        };

        window.addEventListener('openBadgeCollection', handleOpenBadgeCollection);
        return () => window.removeEventListener('openBadgeCollection', handleOpenBadgeCollection);
    }, [username]);

    useEffect(() => {
        if (!roomModeration || isGuest || username === roomModeration.currentUser) {
            setTargetRoomContext(null);
            return;
        }
        let current = true;
        setTargetRoomContext(null);
        setTargetRoomsLoading(true);
        const apiUrl = (process.env.NEXT_PUBLIC_API_URL || process.env.NEXT_PUBLIC_SOCKET_URL || 'http://localhost:3001').replace(/\/+$/, '');
        const token = localStorage.getItem('accessToken');
        fetch(`${apiUrl}/api/chat/moderation/targets/${encodeURIComponent(username)}/rooms`, {
            credentials: 'include', cache: 'no-store',
            headers: token ? { Authorization: `Bearer ${token}` } : {},
        }).then(async response => {
            const data = await response.json();
            if (!response.ok) throw new Error(data.message || 'Could not load room membership.');
            if (current) setTargetRoomContext(data);
        }).catch(() => { if (current) setTargetRoomContext(null); })
            .finally(() => { if (current) setTargetRoomsLoading(false); });
        return () => { current = false; };
    }, [username, roomModeration?.roomName, roomModeration?.currentUser, roomModeration?.currentUserRole, roomModeration?.currentUserGlobalRole, isGuest]);

    useEffect(() => {
        setLiveGlobalRole(undefined);
        const onUserPromoted = (event: { username?: string; globalRole?: string }) => {
            if (event.username?.toLowerCase() === username.toLowerCase() && event.globalRole) {
                setLiveGlobalRole(event.globalRole);
                setTargetRoomContext(previous => previous
                    ? { ...previous, globalRole: event.globalRole, isPlatformOwner: event.globalRole === 'owner' }
                    : previous);
            }
        };
        socket.on('userPromoted', onUserPromoted);
        return () => { socket.off('userPromoted', onUserPromoted); };
    }, [username]);

    useEffect(() => {
        const roomUserRole = roomModeration?.users.find(user => user.name === username)?.globalRole;
        const effectiveRole = resolveEffectiveGlobalRole(
            targetRoomContext?.isPlatformOwner ? 'owner' : undefined,
            targetRoomContext?.globalRole,
            liveGlobalRole,
            roomUserRole,
            profile?.globalRole,
            fallbackData?.globalRole,
        );
        if (effectiveRole === 'owner') {
            setShowOptionsPopup(false);
            setShowBanDialog(false);
            setShowMuteDialog(false);
        }
    }, [username, targetRoomContext?.isPlatformOwner, targetRoomContext?.globalRole, liveGlobalRole, roomModeration?.users, profile?.globalRole, fallbackData?.globalRole]);

    useEffect(() => {
        let isActive = true;
        setVerificationStatusError('');
        if (!isOwnProfile || isGuest) {
            setEmailVerified(null);
            return;
        }

        const apiUrl = (
            process.env.NEXT_PUBLIC_API_URL ||
            process.env.NEXT_PUBLIC_SOCKET_URL ||
            'http://localhost:3001'
        ).replace(/\/+$/, '');
        const token = localStorage.getItem('accessToken');

        const requestStatus = () => fetch(`${apiUrl}/api/auth/email-verification/status`, {
            credentials: 'include',
            headers: token ? { Authorization: `Bearer ${token}` } : {},
            cache: 'no-store',
        });
        void (async () => {
            try {
                let response = await requestStatus();
                if (response.status === 401 && await handleAuthExpiry()) {
                    response = await requestStatus();
                }
                if (!response.ok) {
                    if (isActive) {
                        setVerificationStatusError(response.status === 401
                            ? t('Your session has expired. Please sign in again.')
                            : t('Email verification status is temporarily unavailable. Please try again.'));
                    }
                    return;
                }

                const data = await response.json();
                if (!isActive) return;
                setEmailVerified(Boolean(data.isVerified));
                if (data.isVerified) localStorage.setItem('isVerified', 'true');
            } catch {
                if (isActive) {
                    setVerificationStatusError(t('Email verification status is temporarily unavailable. Please try again.'));
                }
            }
        })();

        return () => {
            isActive = false;
        };
    }, [isOwnProfile, isGuest, username, verificationStatusAttempt, t]);

    const submitEmailVerification = async (action: 'send-otp' | 'resend-otp' | 'verify-otp') => {
        if (!isOwnProfile || isGuest) return;
        setVerificationBusy(true);
        setVerificationError('');
        setVerificationMessage('');

        try {
            const apiUrl = (
                process.env.NEXT_PUBLIC_API_URL ||
                process.env.NEXT_PUBLIC_SOCKET_URL ||
                'http://localhost:3001'
            ).replace(/\/+$/, '');
            const token = localStorage.getItem('accessToken');
            const response = await fetch(`${apiUrl}/api/auth/email-verification/${action}`, {
                method: 'POST',
                credentials: 'include',
                headers: {
                    'Content-Type': 'application/json',
                    ...(token ? { Authorization: `Bearer ${token}` } : {}),
                },
                ...(action === 'verify-otp' ? { body: JSON.stringify({ otp: verificationCode }) } : {}),
            });
            const data = await response.json();
            if (!response.ok) {
                throw new Error(response.status === 401
                    ? t('Your session has expired. Please sign in again.')
                    : data.message || t('Email verification request failed.'));
            }

            if (action === 'verify-otp') {
                setEmailVerified(true);
                setVerificationRequested(false);
                setVerificationCode('');
                localStorage.setItem('isVerified', 'true');
                setVerificationMessage('Your email has been verified.');
            } else {
                setVerificationRequested(true);
                setVerificationMessage(data.message || 'A verification code has been sent to your email.');
            }
        } catch (error) {
            setVerificationError(error instanceof Error ? error.message : 'Email verification request failed.');
        } finally {
            setVerificationBusy(false);
        }
    };

    // Fetch profile from backend
    useEffect(() => {
        setLoading(true);
        setProfile(null);
        setGuestActionError('');
        const roomGuest = roomModeration?.users.find(user => user.name === username);
        socket.emit('getUserProfile', {
            username,
            ...(roomGuest?.guestId ? { guestId: roomGuest.guestId } : {}),
        });

        const handleProfile = (data: ProfileData) => {
            setProfile(data);
            setLoading(false);
        };

        const handleError = (err: any) => {
            if (err.message && (err.message.includes('User not found') || err.message.includes('load profile'))) {
                setLoading(false);
            }
        };

        socket.on('userProfileData', handleProfile);
        socket.on('userProfileError', handleError);
        return () => {
            socket.off('userProfileData', handleProfile);
            socket.off('userProfileError', handleError);
        };
    }, [username]);

    // Build display profile from fetched data or fallback
    const roomUser = roomModeration?.users.find(user => user.name === username);
    const displayProfile = profile
        ? {
            ...profile,
            role: roomUser?.role || profile.role,
            identityType: profile.identityType || (username.startsWith('Guest_') ? 'guest' : 'registered'),
            guestId: profile.guestId || roomUser?.guestId,
            currentRoom: profile.currentRoom || roomModeration?.roomName,
        }
        : (fallbackData ? {
        username: username,
        displayName: fallbackData.displayName || username,
        avatar: fallbackData.avatar,
        bio: fallbackData.bio || '',
        age: fallbackData.age,
        country: fallbackData.country || 'Unknown',
        gender: fallbackData.gender || 'other',
        status: fallbackData.status || 'online',
        lastSeen: fallbackData.lastSeen,
        globalRole: fallbackData.globalRole || 'user',
        role: roomUser?.role || fallbackData.role,
        friendsCount: fallbackData.friendsCount,
        identityType: fallbackData.identityType || roomUser?.identityType || (username.startsWith('Guest_') ? 'guest' : 'registered'),
        guestId: fallbackData.guestId || roomUser?.guestId,
        currentRoom: roomModeration?.roomName,
        createdAt: fallbackData.createdAt || new Date().toISOString()
    } as ProfileData : null);
    const isGuestTarget = displayProfile?.identityType === 'guest' || displayProfile?.isGuest === true;

    const canShareProfile = !!profile && !isGuestTarget && profile.username === username;
    const canActOnOtherUser = !isOwnProfile && !isGuest;

    // Initialize edit fields when displayProfile becomes available
    useEffect(() => {
        if (displayProfile && !isEditing) {
            setEditBio(displayProfile.bio || '');
            setEditStatus(displayProfile.status || 'online');
            setEditDisplayName(displayProfile.displayName || '');
            setEditAge(displayProfile.age || '');
        }
    }, [displayProfile?.username, displayProfile?.bio, displayProfile?.status, displayProfile?.displayName, displayProfile?.age, isEditing]);

    // Sync blocked state from profile data
    useEffect(() => {
        if (displayProfile) setProfileBlocked(!!displayProfile.isBlocked);
    }, [displayProfile?.isBlocked]);

    useEffect(() => {
        setIsFollowing(!!displayProfile?.isFollowing);
        setFollowersCount(displayProfile?.followersCount || 0);
        setFollowingCount(displayProfile?.followingCount || 0);
    }, [displayProfile?.username, displayProfile?.isFollowing, displayProfile?.followersCount, displayProfile?.followingCount]);

    useEffect(() => {
        if (!isOwnProfile) return;
        const handleFriendsList = (friends: unknown) => {
            if (!Array.isArray(friends)) return;
            setProfile(current => current ? { ...current, friendsCount: friends.length } : current);
        };
        socket.on('friendsList', handleFriendsList);
        return () => {
            socket.off('friendsList', handleFriendsList);
        };
    }, [isOwnProfile]);

    useEffect(() => {
        const handleFollowChange = (event: Event) => {
            const detail = (event as CustomEvent<{
                username: string;
                isFollowing: boolean;
                followersCount: number;
                followingCount: number;
            }>).detail;
            if (!detail || detail.username !== username) return;
            setIsFollowing(detail.isFollowing);
            setFollowersCount(detail.followersCount);
            setFollowingCount(detail.followingCount);
            setProfile(current => current ? { ...current, ...detail } : current);
        };
        window.addEventListener('followListChanged', handleFollowChange);
        return () => window.removeEventListener('followListChanged', handleFollowChange);
    }, [username]);

    // Loading state
    if (loading) {
        return (
            <div className="flex items-center justify-center py-16">
                <div className="animate-spin w-8 h-8 border-2 border-blue-500 border-t-transparent rounded-full" />
            </div>
        );
    }

    if (!displayProfile) {
        return (
            <div className="text-center py-12">
                <User className="w-16 h-16 mx-auto mb-3 opacity-30" style={{ color: 'var(--text-muted)' }} />
                <p className="text-base" style={{ color: 'var(--text-muted)' }}>{t('User not found')}</p>
            </div>
        );
    }

    // ─── Helpers ──────────────────────────────────────────────
    const formatDate = (dateStr: string) => {
        if (!dateStr) return t('Unknown');
        return formatLocalizedDate(dateStr);
    };

    const formatLastSeen = (dateStr?: string) => {
        if (!dateStr) return t('Unknown');
        const diffMs = Date.now() - new Date(dateStr).getTime();
        const diffMins = Math.floor(diffMs / 60000);
        if (diffMins < 1) return t('Just now');
        if (diffMins < 60) return `${diffMins} ${t('minutes ago')}`;
        const diffHrs = Math.floor(diffMins / 60);
        if (diffHrs < 24) return `${diffHrs} ${t('hours ago')}`;
        const diffDays = Math.floor(diffHrs / 24);
        if (diffDays < 7) return `${diffDays} ${t('days ago')}`;
        return formatDate(dateStr);
    };

    const statusColor: Record<string, string> = {
        online: '#22c55e', offline: '#9ca3af', away: '#eab308', busy: '#ef4444'
    };
    const sColor = statusColor[displayProfile.status] || '#9ca3af';
    const moderationTarget = roomModeration?.users.find(user => user.name === displayProfile.username);
    const getHierarchyWeight = (role?: string, globalRole?: string) => {
        if (globalRole === 'owner') return 100;
        if (globalRole === 'admin') return 80;
        if (globalRole === 'global_mod') return 60;
        if (role === 'owner') return 40;
        if (role === 'moderator') return 20;
        return 0;
    };
    const currentWeight = getHierarchyWeight(roomModeration?.currentUserRole, roomModeration?.currentUserGlobalRole);
    // The room user list marks the platform owner as 'owner'. The profile API returns the
    // stored DB role, so prefer the room list value; otherwise the owner looks like a member.
    const currentRoomTarget = targetRoomContext?.rooms.find(room => room.name === roomModeration?.roomName);
    const targetGlobalRole = resolveEffectiveGlobalRole(
        targetRoomContext?.isPlatformOwner ? 'owner' : undefined,
        targetRoomContext?.globalRole,
        liveGlobalRole,
        roomUser?.globalRole,
        displayProfile.globalRole,
        moderationTarget?.globalRole,
    );
    const isPlatformOwnerTarget = targetGlobalRole === 'owner';
    const targetRoomRole = currentRoomTarget?.targetRole || moderationTarget?.role || roomUser?.role;
    const targetWeight = getHierarchyWeight(targetRoomRole, targetGlobalRole);
    const canModerateTarget = !!roomModeration && canModerateProfileTarget(
        targetGlobalRole,
        displayProfile.username === roomModeration.currentUser,
        currentWeight,
        targetWeight,
    );
    const isActiveModerationRecord = (record: { expiresAt?: string | Date }) => {
        if (!record.expiresAt) return true;
        const expiresAt = new Date(record.expiresAt).getTime();
        return !Number.isFinite(expiresAt) || expiresAt > Date.now();
    };
    const isRoomBanned = roomModeration?.bans.some(ban =>
        ban.username === displayProfile.username && isActiveModerationRecord(ban)
    ) || false;
    const isRoomMuted = roomModeration?.mutes.some(mute =>
        mute.username === displayProfile.username && isActiveModerationRecord(mute)
    ) || false;
    // This eligibility comes from persistent membership plus the server's hierarchy check.
    // The live room user list is only presence data and must not gate offline promotions.
    const canPromoteTarget = !isPlatformOwnerTarget && !!currentRoomTarget?.canPromote && !!targetRoomContext?.verified;

    const roleBadges = getUserRoleBadges(targetGlobalRole, targetRoomRole);
    const roleBadgeColors: Record<string, string> = {
        'platform-owner': '#f59e0b',
        'global-admin': '#ef4444',
        'global-moderator': '#a855f7',
        'room-admin': '#2563eb',
        'room-moderator': '#0891b2',
        member: '#64748b',
    };
    const applyGlobalRole = async (globalRole: 'user' | 'global_mod' | 'admin') => {
        if (!roomModeration?.onSetGlobalRole) return;
        setGlobalRoleActionError('');
        try {
            await roomModeration.onSetGlobalRole(displayProfile.username, globalRole);
            setLiveGlobalRole(globalRole);
            setTargetRoomContext(previous => previous ? { ...previous, globalRole } : previous);
        } catch (error) {
            setGlobalRoleActionError(error instanceof Error ? error.message : t('Failed to update the global role.'));
        }
    };

    const genderLabel: Record<string, string> = { male: `♂ ${t('Male')}`, female: `♀ ${t('Female')}`, other: `⚧ ${t('Other')}` };
    const gDisplay = genderLabel[displayProfile.gender || 'other'] || displayProfile.gender || t('Not specified');

    // ─── Actions ──────────────────────────────────────────────
    const handleSave = () => {
        if (!onUpdateProfile) return;
        const updates = {
            bio: editBio,
            status: editStatus,
            displayName: editDisplayName,
            age: editAge !== '' ? Number(editAge) : null
        };

        setIsSaving(true);
        // Optimistic update
        const previousProfile = profile;
        setProfile(prev => prev ? { ...prev, ...updates, age: updates.age ?? prev.age } : prev);

        // Listen for results
        const handleSuccess = (updatedUser: any) => {
            if (updatedUser.username === username) {
                setIsSaving(false);
                setIsEditing(false);
                setProfile(prev => prev ? { ...prev, ...updatedUser } : updatedUser);
                cleanup();
            }
        };

        const handleError = (err: any) => {
            setIsSaving(false);
            // Rollback optimistic update
            setProfile(previousProfile);
            cleanup();
        };

        const cleanup = () => {
            socket.off('profileUpdateSuccess', handleSuccess);
            socket.off('error', handleError);
        };

        socket.on('profileUpdateSuccess', handleSuccess);
        socket.on('error', handleError);
        onUpdateProfile(updates);

        // Safety timeout to prevent stuck loading
        setTimeout(() => {
            setIsSaving(false);
            cleanup();
        }, 8000);
    };

    const handleToggleFollow = async () => {
        if (isGuest || followBusy) return;
        setFollowBusy(true);
        setFollowError('');
        try {
            const apiUrl = (
                process.env.NEXT_PUBLIC_API_URL ||
                process.env.NEXT_PUBLIC_SOCKET_URL ||
                'http://localhost:3001'
            ).replace(/\/+$/, '');
            const token = localStorage.getItem('accessToken');
            const response = await fetch(`${apiUrl}/api/follow/${encodeURIComponent(displayProfile.username)}`, {
                method: isFollowing ? 'DELETE' : 'POST',
                credentials: 'include',
                headers: token ? { Authorization: `Bearer ${token}` } : {},
            });
            const data = await response.json();
            if (!response.ok) throw new Error(data.message || 'Could not update follow status.');
            const updated = {
                username: displayProfile.username,
                isFollowing: data.isFollowing,
                followersCount: data.followersCount,
                followingCount: data.followingCount,
            };
            setIsFollowing(updated.isFollowing);
            setFollowersCount(updated.followersCount);
            setFollowingCount(updated.followingCount);
            setProfile(current => current ? { ...current, ...updated } : current);
            window.dispatchEvent(new CustomEvent('followListChanged', { detail: updated }));
        } catch (error) {
            setFollowError(error instanceof Error ? error.message : 'Could not update follow status.');
        } finally {
            setFollowBusy(false);
        }
    };

    const submitProfileReport = async () => {
        if (!onReportProfile || reportBusy) return;
        setReportBusy(true);
        setReportError('');
        try {
            await onReportProfile(displayProfile.username, reportReason, reportDetails.trim() || undefined);
            setShowReportModal(false);
            setReportDetails('');
        } catch (error) {
            setReportError(error instanceof Error ? error.message : 'Could not submit the report.');
        } finally {
            setReportBusy(false);
        }
    };

    const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file || !onAvatarUpload) return;
        if (!file.type.startsWith('image/')) { alert('Please select an image file'); return; }
        if (file.size > 5 * 1024 * 1024) { alert('Image must be less than 5MB'); return; }

        const reader = new FileReader();
        reader.onload = (ev) => setPreviewAvatar(ev.target?.result as string);
        reader.readAsDataURL(file);

        setIsUploading(true);
        try {
            const avatarUrl = await onAvatarUpload(file);
            onUpdateProfile?.({ avatar: avatarUrl });
            setPreviewAvatar(null);
            setProfile(prev => prev ? { ...prev, avatar: avatarUrl } : prev);
        } catch {
            alert('Failed to upload avatar');
            setPreviewAvatar(null);
        } finally {
            setIsUploading(false);
        }
    };

    const handleCoverFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file || !onCoverUpload) return;
        if (!file.type.startsWith('image/')) { alert('Please select an image file'); return; }
        if (file.size > 5 * 1024 * 1024) { alert('Image must be less than 5MB'); return; }

        const reader = new FileReader();
        reader.onload = (ev) => setPreviewCover(ev.target?.result as string);
        reader.readAsDataURL(file);

        setIsUploadingCover(true);
        try {
            const coverUrl = await onCoverUpload(file);
            onUpdateProfile?.({ coverPhoto: coverUrl });
            setPreviewCover(null);
            setProfile(prev => prev ? { ...prev, coverPhoto: coverUrl } : prev);
        } catch {
            alert('Failed to upload cover photo');
            setPreviewCover(null);
        } finally {
            setIsUploadingCover(false);
        }
    };

    const avatarSrc = previewAvatar || displayProfile.avatar;
    const coverSrc = previewCover || displayProfile.coverPhoto;

    // ─── RENDER ───────────────────────────────────────────────
    return (
        <div className="relative rounded-xl" style={{ backgroundColor: 'var(--bg-primary)', border: '1px solid var(--border-color)' }}>

            {/* ── Cover Photo (gradient banner) ────────────────── */}
            <div
                className="relative h-28 overflow-hidden rounded-t-xl group"
                style={{
                    background: coverSrc ? `url(${coverSrc}) center/cover no-repeat` : `linear-gradient(135deg, #667eea 0%, #764ba2 50%, #f093fb 100%)`
                }}
            >
                {/* Subtle pattern overlay */}
                <div className="absolute inset-0" style={{
                    background: coverSrc ? 'rgba(0,0,0,0.1)' : 'radial-gradient(circle at 20% 80%, rgba(255,255,255,0.15) 0%, transparent 50%), radial-gradient(circle at 80% 20%, rgba(255,255,255,0.1) 0%, transparent 50%)'
                }} />

                {/* Cover File Input */}
                <input ref={coverInputRef} type="file" accept="image/*" onChange={handleCoverFileChange} className="hidden" />

                {/* Edit button or Cover Upload on cover */}
                {canEditProfile && !isEditing ? (
                    <>
                        <button
                            onClick={() => setIsEditing(true)}
                            className="absolute top-3 right-3 flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold text-white transition-all hover:scale-105 z-20"
                            style={{ backgroundColor: 'rgba(0,0,0,0.4)', backdropFilter: 'blur(8px)' }}
                        >
                            <Edit className="w-3.5 h-3.5" />
                            {t('Edit Profile')}
                        </button>
                        {canUploadCover && <div
                            className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer z-10"
                            style={{ backgroundColor: 'rgba(0,0,0,0.45)' }}
                            onClick={() => coverInputRef.current?.click()}
                        >
                            {isUploadingCover ? <Loader2 className="w-7 h-7 text-white animate-spin" /> : <Camera className="w-7 h-7 text-white" />}
                        </div>}
                    </>
                ) : null}
            </div>

            {/* ── Avatar (overlapping cover) ────────────────────── */}
            <div className="relative px-5" style={{ marginTop: '-48px' }}>
                <div className="flex items-end gap-4">
                    <div className="relative flex-shrink-0">
                        <div
                            className={`relative w-24 h-24 rounded-full border-4 overflow-hidden shadow-xl ${canUploadAvatar ? 'cursor-pointer group' : ''}`}
                            style={{ borderColor: 'var(--bg-primary)' }}
                            onClick={() => { if (canUploadAvatar) fileInputRef.current?.click(); }}
                        >
                            {avatarSrc ? (
                                <img src={avatarSrc} alt={displayProfile.displayName} className="w-full h-full object-cover" />
                            ) : (
                                <div className="w-full h-full flex items-center justify-center text-2xl font-bold text-white bg-gradient-to-br from-indigo-500 to-purple-600">
                                    {displayProfile.displayName.charAt(0).toUpperCase()}
                                </div>
                            )}
                            {canUploadAvatar && (
                                <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity" style={{ backgroundColor: 'rgba(0,0,0,0.45)' }}>
                                    {isUploading ? <Loader2 className="w-7 h-7 text-white animate-spin" /> : <Camera className="w-7 h-7 text-white" />}
                                </div>
                            )}
                        </div>
                        {/* Status dot */}
                        <span
                            className="absolute bottom-1 right-1 w-5 h-5 rounded-full border-[3px]"
                            style={{ backgroundColor: sColor, borderColor: 'var(--bg-primary)' }}
                        />
                        <input ref={fileInputRef} type="file" accept="image/*" onChange={handleFileChange} className="hidden" />
                    </div>

                    {/* Name + Status beside avatar */}
                    <div className="pb-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                            <h3 className="text-lg font-bold leading-tight truncate" style={{ color: 'var(--text-primary)' }}>
                                {displayProfile.displayName}
                            </h3>
                        {!isGuestTarget && <UserBadges profile={badgeProfiles[username]} onViewAll={() => {
                            achievementsRef.current?.scrollIntoView({ block: 'start' });
                            achievementsRef.current?.focus({ preventScroll: true });
                        }} />}
                        </div>
                        <p className="text-xs truncate" style={{ color: 'var(--text-muted)' }}>
                            @{displayProfile.username}
                        </p>
                    </div>
                </div>
            </div>

            {/* ── Status + Role Row ──────────────────────────────── */}
            <div className="flex items-center gap-2 px-5 mt-3 flex-wrap relative">
                <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold" style={{ backgroundColor: sColor + '18', color: sColor }}>
                    <Activity className="w-3 h-3" />
                    <span className="capitalize">{displayProfile.status}</span>
                </div>
                <div className="flex flex-wrap items-center gap-1">
                    {isGuestTarget ? (
                        <span className="rounded-full px-2.5 py-1 text-xs font-semibold text-white" style={{ backgroundColor: '#64748b' }}>
                            {t('Guest')}
                        </span>
                    ) : roleBadges.map(role => (
                        <span key={role.key} className="rounded-full px-2.5 py-1 text-xs font-semibold text-white" style={{ backgroundColor: roleBadgeColors[role.key] }}>
                            {t(role.label)}
                        </span>
                    ))}
                </div>

                {(canShareProfile || canActOnOtherUser) && (
                    <div className="ml-auto relative">
                        <button
                            onClick={() => setShowOptionsPopup(!showOptionsPopup)}
                            type="button"
                            aria-expanded={showOptionsPopup}
                            aria-label="Profile options"
                            className="flex items-center justify-center w-8 h-8 rounded-full transition-all hover:opacity-80"
                            style={{ color: 'var(--text-primary)' }}
                        >
                            <MoreVertical className="w-5 h-5" />
                        </button>
                        {showOptionsPopup && (
                            <div className="absolute right-0 mt-2 w-56 max-h-[70vh] overflow-y-auto rounded-lg shadow-xl z-20 animate-in fade-in slide-in-from-top-2" style={{ backgroundColor: 'var(--bg-primary)', border: '1px solid var(--border-color)' }}>
                                {canShareProfile && (
                                    <button
                                        type="button"
                                        onClick={() => void shareProfile(username)}
                                        className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm font-medium transition-colors hover-bg-secondary"
                                        style={{ color: 'var(--text-primary)' }}
                                        aria-live="polite"
                                    >
                                        <Share2 className="h-4 w-4" aria-hidden="true" />
                                        {t(copiedUser === username ? 'Link copied' : 'Share Profile')}
                                    </button>
                                )}
                                {canActOnOtherUser && !isGuestTarget && (
                                <button
                                    onClick={() => {
                                        setShowOptionsPopup(false);
                                        if (profileBlocked) {
                                            if (onUnblockUser) onUnblockUser(displayProfile.username);
                                            setProfileBlocked(false);
                                        } else {
                                            if (onBlockUser) onBlockUser(displayProfile.username);
                                            setProfileBlocked(true);
                                        }
                                    }}
                                    className={`w-full text-left px-4 py-2.5 text-sm font-medium transition-colors hover-bg-secondary`}
                                    style={{
                                        color: profileBlocked ? '#22c55e' : '#ef4444',
                                        backgroundColor: 'transparent'
                                    }}
                                >
                                    {profileBlocked ? `✓ ${t('Unblock User')}` : `⛔ ${t('Block User')}`}
                                </button>
                                )}
                                {canActOnOtherUser && !isGuestTarget && (
                                <button
                                    onClick={() => { setShowOptionsPopup(false); if (onInviteToRoom) onInviteToRoom(displayProfile.username); }}
                                    className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm transition-colors hover-bg-secondary"
                                    style={{ color: 'var(--text-primary)', backgroundColor: 'transparent' }}
                                >
                                    {displayProfile.avatar ? (
                                        <img src={displayProfile.avatar} alt="" className="h-6 w-6 rounded-full object-cover" />
                                    ) : (
                                        <span className="flex h-6 w-6 items-center justify-center rounded-full text-[10px] font-semibold text-white" style={{ backgroundColor: 'var(--accent-color)' }}>
                                            {displayProfile.displayName.charAt(0).toUpperCase()}
                                        </span>
                                    )}
                                    {t('Invite to Room')}
                                </button>
                                )}
                                {canActOnOtherUser && !isGuestTarget && onReportProfile && (
                                    <button
                                        onClick={() => {
                                            setShowOptionsPopup(false);
                                            setReportReason('impersonation');
                                            setReportError('');
                                            setShowReportModal(true);
                                        }}
                                        className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm font-medium transition-colors hover-bg-secondary"
                                        style={{ color: '#ef4444', backgroundColor: 'transparent' }}
                                    >
                                        {displayProfile.avatar ? (
                                            <img src={displayProfile.avatar} alt="" className="h-6 w-6 rounded-full object-cover" />
                                        ) : (
                                            <span className="flex h-6 w-6 items-center justify-center rounded-full text-[10px] font-semibold text-white" style={{ backgroundColor: 'var(--accent-color)' }}>
                                                {displayProfile.displayName.charAt(0).toUpperCase()}
                                            </span>
                                        )}
                                        {t('Report Profile')}
                                    </button>
                                )}
                                {canActOnOtherUser && roomModeration && !isPlatformOwnerTarget && (canModerateTarget || !!targetRoomContext?.rooms.length || !!targetRoomContext?.canManageGlobalRoles) && (
                                    <>
                                        <div className="my-1 border-t" style={{ borderColor: 'var(--border-color)' }} />
                                        {targetRoomContext?.canManageGlobalRoles && roomModeration.onSetGlobalRole && (
                                            <>
                                                {globalRoleActionError && <p role="alert" className="px-4 py-1 text-xs text-red-500">{globalRoleActionError}</p>}
                                                {targetGlobalRole !== 'admin' && (
                                                    <button type="button" onClick={() => void applyGlobalRole('admin')} className="w-full text-left px-4 py-2.5 text-sm font-medium transition-colors hover-bg-secondary flex items-center gap-2 text-red-600">
                                                        <Shield className="w-4 h-4" />{t('Set Global Admin')}
                                                    </button>
                                                )}
                                                {targetGlobalRole !== 'global_mod' && (
                                                    <button type="button" onClick={() => void applyGlobalRole('global_mod')} className="w-full text-left px-4 py-2.5 text-sm font-medium transition-colors hover-bg-secondary flex items-center gap-2 text-purple-600">
                                                        <Shield className="w-4 h-4" />{t('Set Global Moderator')}
                                                    </button>
                                                )}
                                                {(targetGlobalRole === 'admin' || targetGlobalRole === 'global_mod') && (
                                                    <button type="button" onClick={() => void applyGlobalRole('user')} className="w-full text-left px-4 py-2.5 text-sm font-medium transition-colors hover-bg-secondary flex items-center gap-2" style={{ color: 'var(--text-secondary)' }}>
                                                        <UserX className="w-4 h-4" />{t('Remove Global Role')}
                                                    </button>
                                                )}
                                            </>
                                        )}
                                        {canModerateTarget && moderationTarget && (
                                            <button
                                                onClick={() => {
                                                    setShowOptionsPopup(false);
                                                    roomModeration.onKickUser?.(displayProfile.username, displayProfile.guestId);
                                                }}
                                                className="w-full text-left px-4 py-2.5 text-sm font-medium transition-colors hover-bg-secondary flex items-center gap-2 text-orange-600"
                                            >
                                                <UserX className="w-4 h-4" />
                                                {t('Kick from room')}
                                            </button>
                                        )}
                                        {canModerateTarget && ((roomModeration.onBanUser && !!targetRoomContext?.rooms.length) || (roomModeration.onUnbanUser && isRoomBanned)) && (
                                            <button
                                                onClick={() => {
                                                    setShowOptionsPopup(false);
                                                    if (isRoomBanned) {
                                                        roomModeration.onUnbanUser?.(displayProfile.username, displayProfile.guestId);
                                                    } else {
                                                        setSelectedBanRoom('');
                                                        setBanReason('');
                                                        setBanDuration(0);
                                                        setShowBanDialog(true);
                                                    }
                                                }}
                                                className={`w-full text-left px-4 py-2.5 text-sm font-medium transition-colors hover-bg-secondary flex items-center gap-2 ${isRoomBanned ? 'text-green-600' : 'text-red-600'}`}
                                            >
                                                <Ban className="w-4 h-4" />
                                                {isRoomBanned ? t('Unban from room') : targetRoomsLoading ? t('Loading rooms…') : t('Ban from room')}
                                            </button>
                                        )}
                                        {canModerateTarget && (roomModeration.currentUserGlobalRole === 'admin'
                                            || roomModeration.currentUserGlobalRole === 'global_mod'
                                            || roomModeration.currentUserGlobalRole === 'owner') && roomModeration.onPlatformBanUser && (
                                            <button
                                                onClick={() => {
                                                    setShowOptionsPopup(false);
                                                    roomModeration.onPlatformBanUser?.(displayProfile.username, displayProfile.guestId);
                                                }}
                                                className="w-full text-left px-4 py-2.5 text-sm font-medium transition-colors hover-bg-secondary flex items-center gap-2 text-red-800"
                                            >
                                                <Ban className="w-4 h-4" />
                                                {t('Platform ban')}
                                            </button>
                                        )}
                                        {canPromoteTarget && roomModeration.onPromoteUser && (
                                            <>
                                                {targetRoomRole !== 'moderator' && targetRoomRole !== 'owner' && (
                                                    <button
                                                        onClick={() => {
                                                            setShowOptionsPopup(false);
                                                            roomModeration.onPromoteUser?.(displayProfile.username, 'moderator');
                                                        }}
                                                        className="w-full text-left px-4 py-2.5 text-sm font-medium transition-colors hover-bg-secondary flex items-center gap-2 text-blue-600"
                                                    >
                                                        <UserCheck className="w-4 h-4" />
                                                        {t('Promote to Mod')}
                                                    </button>
                                                )}
                                                {targetRoomRole === 'moderator' && (
                                                    <button
                                                        onClick={() => {
                                                            setShowOptionsPopup(false);
                                                            roomModeration.onPromoteUser?.(displayProfile.username, 'member');
                                                        }}
                                                        className="w-full text-left px-4 py-2.5 text-sm font-medium transition-colors hover-bg-secondary flex items-center gap-2"
                                                        style={{ color: 'var(--text-secondary)' }}
                                                    >
                                                        <UserX className="w-4 h-4" />
                                                        {t('Remove Mod Status')}
                                                    </button>
                                                )}
                                            </>
                                        )}
                                        {canModerateTarget && currentRoomTarget && (roomModeration.onMuteUser || roomModeration.onUnmuteUser) && (
                                            isRoomMuted ? (
                                                <button
                                                    onClick={() => {
                                                        setShowOptionsPopup(false);
                                                        roomModeration.onUnmuteUser?.(displayProfile.username, displayProfile.guestId);
                                                    }}
                                                    className="w-full text-left px-4 py-2.5 text-sm font-medium transition-colors hover-bg-secondary flex items-center gap-2 text-green-600"
                                                >
                                                    <Bell className="w-4 h-4" />
                                                    {t('Unmute from room')}
                                                </button>
                                            ) : (
                                                <button
                                                    onClick={() => {
                                                        setShowOptionsPopup(false);
                                                        setMuteDuration(5);
                                                        setMuteReason('');
                                                        setShowMuteDialog(true);
                                                    }}
                                                    className="w-full text-left px-4 py-2.5 text-sm font-medium transition-colors hover-bg-secondary flex items-center gap-2 text-orange-600"
                                                >
                                                    <BellOff className="w-4 h-4" />
                                                    {t('Mute in room')}
                                                </button>
                                            )
                                        )}
                                    </>
                                )}
                            </div>
                        )}
                    </div>
                )}
            </div>

            {/* ── Action Buttons (below avatar, Facebook-style) ── */}
            <div className="px-5 mt-4">
                {isOwnProfile ? (
                    isEditing || !canEditProfile ? null : (
                        <button
                            onClick={() => setIsEditing(true)}
                            className="w-full flex items-center justify-center gap-2 py-2.5 rounded-lg text-sm font-semibold transition-all hover:opacity-90"
                            style={{ backgroundColor: 'var(--bg-secondary)', color: 'var(--text-primary)', border: '1px solid var(--border-color)' }}
                        >
                            <Edit className="w-4 h-4" />
                            {t('Edit Profile')}
                        </button>
                    )
                ) : (
                    <div className="flex gap-2">
                                                                {onStartDM && !isGuestTarget && (
                                            <button
                                                onClick={() => {
                                                    if (isGuest) {
                                                        setGuestActionError(t('Please log in or sign up to send messages.'));
                                                        return;
                                                    }
                                                    setGuestActionError('');
                                                    onStartDM(displayProfile.username);
                                                }}
                                className="flex-1 flex items-center justify-center gap-2 py-2.5 rounded-lg text-sm font-semibold text-white transition-all hover:opacity-90"
                                style={{ background: 'linear-gradient(135deg, #667eea, #764ba2)' }}
                            >
                                                                                <MessageCircle className="w-4 h-4" />
                                                {t('Message')}
                                            </button>
                                        )}
                                        {!isGuestTarget && !displayProfile.isFriend && onSendFriendRequest && (
                            <button
                                onClick={() => {
                                    if (isGuest) {
                                        setGuestActionError(t('Please log in or sign up to add friends.'));
                                        return;
                                    }
                                    setGuestActionError('');
                                    onSendFriendRequest(displayProfile.username);
                                }}
                                className="flex-1 flex items-center justify-center gap-2 py-2.5 rounded-lg text-sm font-semibold transition-all hover:opacity-90"
                                style={{ backgroundColor: 'var(--bg-secondary)', color: 'var(--text-primary)', border: '1px solid var(--border-color)' }}
                            >
                                <UserPlus className="w-4 h-4" />
                                {t('Add Friend')}
                            </button>
                        )}
                        {!isGuest && !isGuestTarget && displayProfile.username !== roomModeration?.currentUser && (
                            <button
                                type="button"
                                disabled={followBusy}
                                onClick={() => void handleToggleFollow()}
                                className="flex flex-1 items-center justify-center gap-2 rounded-lg border py-2.5 text-sm font-semibold transition-all hover:opacity-90 disabled:opacity-50"
                                style={{ backgroundColor: 'var(--bg-secondary)', color: 'var(--text-primary)', borderColor: 'var(--border-color)' }}
                            >
                                {followBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />}
                                {t(isFollowing ? 'Unfollow' : 'Follow')}
                            </button>
                        )}
                    </div>
                )}
                {isGuestTarget && !isOwnProfile && (
                    <p className="mt-2 text-xs" style={{ color: 'var(--text-muted)' }}>
                        {t('Guest accounts cannot receive messages or friend requests.')}
                    </p>
                )}
                {followError && <p role="alert" className="mt-2 text-xs text-red-500">{followError}</p>}
                {guestActionError && <p role="alert" className="mt-2 text-xs text-amber-500">{guestActionError}</p>}
            </div>

            <div
                ref={achievementsRef}
                tabIndex={-1}
                data-testid="profile-achievements-anchor"
                className="px-5 pb-5 outline-none"
            >
                <AchievementsSection key={displayProfile.username}
                    username={displayProfile.username}
                    isOwnProfile={!!isOwnProfile}
                >
            {/* ── Edit Form / Bio ─────────────────────────────────── */}
            <div className="pb-5">
                {isEditing ? (
                    <div className="space-y-3 pb-4">
                        <p className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>{t('Edit Your Profile')}</p>

                        <EditField label={t('Display Name')}>
                            <input
                                type="text" value={editDisplayName}
                                onChange={e => setEditDisplayName(e.target.value)}
                                className="w-full p-2.5 rounded-lg border outline-none focus:ring-2 focus:ring-indigo-500 text-sm transition-all"
                                style={{ backgroundColor: 'var(--bg-secondary)', borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
                            />
                        </EditField>

                        <EditField label={t('Bio')}>
                            <textarea
                                value={editBio} onChange={e => setEditBio(e.target.value)}
                                rows={3} placeholder={t('Tell us about yourself...')}
                                className="w-full p-2.5 rounded-lg border outline-none focus:ring-2 focus:ring-indigo-500 text-sm resize-none transition-all"
                                style={{ backgroundColor: 'var(--bg-secondary)', borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
                            />
                        </EditField>

                        <EditField label={t('Status')}>
                            <select
                                value={editStatus} onChange={e => setEditStatus(e.target.value)}
                                className="w-full p-2.5 rounded-lg border outline-none focus:ring-2 focus:ring-indigo-500 text-sm transition-all"
                                style={{ backgroundColor: 'var(--bg-secondary)', borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
                            >
                                <option value="online">🟢 {t('Online')}</option>
                                <option value="away">🟡 {t('Away')}</option>
                                <option value="busy">🔴 {t('Busy')}</option>
                                <option value="offline">⚫ {t('Offline')}</option>
                            </select>
                        </EditField>

                        <EditField label={t('Age')}>
                            <input
                                type="number" value={editAge}
                                onChange={e => setEditAge(e.target.value === '' ? '' : Number(e.target.value))}
                                min={13} max={120} placeholder={t('Your age')}
                                className="w-full p-2.5 rounded-lg border outline-none focus:ring-2 focus:ring-indigo-500 text-sm transition-all"
                                style={{ backgroundColor: 'var(--bg-secondary)', borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
                            />
                        </EditField>

                        <div className="flex gap-2 pt-1">
                            <button
                                onClick={handleSave}
                                disabled={isSaving}
                                className="flex-1 py-2.5 rounded-lg flex items-center justify-center gap-1.5 text-sm font-semibold text-white transition-all hover:opacity-90 disabled:opacity-50"
                                style={{ background: 'linear-gradient(135deg, #667eea, #764ba2)' }}
                            >
                                {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                                {isSaving ? t('Saving...') : t('Save Changes')}
                            </button>
                            <button
                                onClick={() => setIsEditing(false)}
                                disabled={isSaving}
                                className="flex-1 py-2.5 rounded-lg flex items-center justify-center gap-1.5 text-sm font-semibold transition-all hover:opacity-90 disabled:opacity-50"
                                style={{ backgroundColor: 'var(--bg-secondary)', color: 'var(--text-primary)', border: '1px solid var(--border-color)' }}
                            >
                                <X className="w-4 h-4" /> {t('Cancel')}
                            </button>
                        </div>

                    </div>
                ) : (
                    displayProfile.bio ? (
                        <div className="pb-2">
                            <p className="text-xs font-bold uppercase tracking-wider mb-2" style={{ color: 'var(--text-muted)' }}>{t('Bio')}</p>
                            <p className="text-sm leading-relaxed" style={{ color: 'var(--text-primary)' }}>
                                {displayProfile.bio}
                            </p>
                        </div>
                    ) : null
                )}
            </div>

            {/* ── Info Fields ──────────────────────────────────────── */}
            {!isEditing && (
                <div className="pb-5">
                    <p className="text-xs font-bold uppercase tracking-wider mb-2" style={{ color: 'var(--text-muted)' }}>{t('Details')}</p>
                    <div className="space-y-0.5">
                        <InfoRow icon={<User className="w-4 h-4" />} label={t('Username')} value={`@${displayProfile.username}`} />
                        <InfoRow icon={<UserCheck className="w-4 h-4" />} label={t('Display Name')} value={displayProfile.displayName} />
                        {isGuestTarget && (
                            <>
                                <InfoRow icon={<Shield className="w-4 h-4" />} label={t('Account type')} value={t('Guest')} />
                                {displayProfile.guestId && (
                                    <InfoRow icon={<User className="w-4 h-4" />} label={t('Guest ID')} value={displayProfile.guestId} />
                                )}
                                <InfoRow icon={<Globe className="w-4 h-4" />} label={t('Current room')} value={displayProfile.currentRoom || t('None')} />
                            </>
                        )}
                        <InfoRow icon={<Shield className="w-4 h-4" />} label={t('Role')} value={roleBadges.map(role => t(role.label)).join(' • ')} />
                        <InfoRow icon={<Cake className="w-4 h-4" />} label={t('Age')} value={displayProfile.age ? `${displayProfile.age} ${t('years')}` : t('Not set')} />
                        <InfoRow icon={<Globe className="w-4 h-4" />} label={t('Gender')} value={gDisplay} />
                        <InfoRow icon={<MapPin className="w-4 h-4" />} label={t('Country')} value={displayProfile.country || t('Not set')} />
                        <InfoRow icon={<Calendar className="w-4 h-4" />} label={t('Joined')} value={formatDate(displayProfile.createdAt)} />
                        <InfoRow icon={<UsersIcon className="w-4 h-4" />} label={t('Followers')} value={String(followersCount)} />
                        <InfoRow icon={<UserPlus className="w-4 h-4" />} label={t('Following')} value={String(followingCount)} />
                        {displayProfile.canViewLastSeen !== false && (
                            <InfoRow icon={<Clock className="w-4 h-4" />} label={t('Last Seen')} value={displayProfile.status === 'online' ? t('Now') : formatLastSeen(displayProfile.lastSeen)} />
                        )}
                        <InfoRow icon={<UsersIcon className="w-4 h-4" />} label={t('Friends')} value={String(displayProfile.friendsCount ?? 0)} />
                    </div>
                </div>
            )}
                </AchievementsSection>
            </div>

            {isOwnProfile && !isGuest && emailVerified === false && (
                <div className="mx-5 mb-4 rounded-lg border p-4" style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-secondary)' }}>
                    <p className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{t('Verify your email')}</p>
                    <p className="mt-1 text-xs" style={{ color: 'var(--text-muted)' }}>
                        {t('Verify your email to unlock all account features.')}
                    </p>
                    {verificationRequested && (
                        <input
                            type="text"
                            inputMode="numeric"
                            autoComplete="one-time-code"
                            maxLength={6}
                            value={verificationCode}
                            onChange={event => setVerificationCode(event.target.value.replace(/\D/g, ''))}
                            placeholder={t('6-digit code')}
                            aria-label={t('Email verification code')}
                            className="mt-3 w-full rounded-lg border p-2 text-sm"
                            style={{ backgroundColor: 'var(--bg-primary)', borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
                        />
                    )}
                    {verificationError && <p role="alert" className="mt-2 text-xs text-red-500">{verificationError}</p>}
                    {verificationMessage && <p role="status" className="mt-2 text-xs text-green-600">{verificationMessage}</p>}
                    <div className="mt-3 flex gap-2">
                        {!verificationRequested ? (
                            <button
                                type="button"
                                disabled={verificationBusy}
                                onClick={() => void submitEmailVerification('send-otp')}
                                className="rounded-lg px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"
                                style={{ backgroundColor: 'var(--accent-color)' }}
                            >
                                {verificationBusy ? t('Sending...') : t('Send verification code')}
                            </button>
                        ) : (
                            <>
                                <button
                                    type="button"
                                    disabled={verificationBusy || verificationCode.length !== 6}
                                    onClick={() => void submitEmailVerification('verify-otp')}
                                    className="rounded-lg px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"
                                    style={{ backgroundColor: 'var(--accent-color)' }}
                                >
                                    {verificationBusy ? t('Verifying...') : t('Verify email')}
                                </button>
                                <button
                                    type="button"
                                    disabled={verificationBusy}
                                    onClick={() => void submitEmailVerification('resend-otp')}
                                    className="rounded-lg px-3 py-2 text-xs font-semibold disabled:opacity-50"
                                    style={{ backgroundColor: 'var(--bg-primary)', color: 'var(--text-primary)', border: '1px solid var(--border-color)' }}
                                >
                                    {t('Resend code')}
                                </button>
                            </>
                        )}
                    </div>
                </div>
            )}
            {isOwnProfile && !isGuest && emailVerified === null && verificationStatusError && (
                <div role="status" className="mx-5 mb-4 text-xs" style={{ color: 'var(--text-muted)' }}>
                    <p>{verificationStatusError}</p>
                    <button
                        type="button"
                        onClick={() => setVerificationStatusAttempt(attempt => attempt + 1)}
                        className="mt-1 underline"
                    >
                        {t('Retry')}
                    </button>
                </div>
            )}



            {showBanDialog && roomModeration && (
                <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4" onClick={() => setShowBanDialog(false)}>
                    <div role="dialog" aria-modal="true" ref={banDialog} tabIndex={-1} aria-labelledby="profile-ban-user-title" className="orbit-dialog overflow-y-auto w-full max-w-md rounded-xl border p-5 shadow-xl" style={{ backgroundColor: 'var(--bg-primary)', borderColor: 'var(--border-color)' }} onClick={event => event.stopPropagation()}>
                        <h3 id="profile-ban-user-title" className="text-lg font-semibold" style={{ color: 'var(--text-primary)' }}>{t('Ban user from a room')}</h3>
                        <p className="mt-2 text-sm">@{displayProfile.username} {t('will lose access to the selected room for the chosen duration.')}</p>
                        {!selectedBanRoom ? <>
                            <p className="mt-1 text-sm" style={{ color: 'var(--text-muted)' }}>{t('Select a room where this user is currently a member.')}</p>
                            <div className="mt-4 max-h-56 space-y-2 overflow-y-auto rounded-lg border p-2" style={{ borderColor: 'var(--border-color)' }}>
                                {targetRoomContext?.rooms.length ? targetRoomContext.rooms.map(room => <button key={room.name} onClick={() => setSelectedBanRoom(room.name)} className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left hover-bg-secondary" style={{ color: 'var(--text-primary)' }}><span className="font-medium">{room.name}</span><span className="rounded-full bg-emerald-500/10 px-2 py-1 text-xs font-semibold text-emerald-600">{room.targetRole === 'owner' ? t('Room Admin') : room.targetRole === 'moderator' ? t('Room Moderator') : t('Member')}</span></button>) : <p className="p-3 text-sm" style={{ color: 'var(--text-muted)' }}>{targetRoomsLoading ? t('Loading rooms…') : t('No rooms available for moderation.')}</p>}
                            </div>
                        </> : <>
                            <p className="mt-1 text-sm" style={{ color: 'var(--text-muted)' }}>{t('Selected room')}: <strong style={{ color: 'var(--text-primary)' }}>{selectedBanRoom}</strong></p>
                            <label className="mt-4 block text-sm font-medium" style={{ color: 'var(--text-secondary)' }}>{t('Duration')}
                                <select value={banDuration} onChange={event => setBanDuration(Number(event.target.value))} className="mt-1 w-full rounded-lg border p-2" style={{ backgroundColor: 'var(--bg-secondary)', borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}>
                                    <option value={0}>{t('Permanent')}</option><option value={60}>1 {t('hour')}</option><option value={1440}>24 {t('hours')}</option><option value={10080}>7 {t('days')}</option>
                                </select>
                            </label>
                            <label className="mt-3 block text-sm font-medium" style={{ color: 'var(--text-secondary)' }}>{t('Reason')}
                                <textarea value={banReason} onChange={event => setBanReason(event.target.value)} maxLength={1000} rows={3} className="mt-1 w-full resize-none rounded-lg border p-2" style={{ backgroundColor: 'var(--bg-secondary)', borderColor: 'var(--border-color)', color: 'var(--text-primary)' }} placeholder={t('Reason for the ban')} />
                            </label>
                            <div className="mt-4 flex gap-2">
                                <button onClick={() => setSelectedBanRoom('')} className="flex-1 rounded-lg py-2 text-sm" style={{ backgroundColor: 'var(--bg-tertiary)', color: 'var(--text-primary)' }}>{t('Choose another room')}</button>
                                <button disabled={!banReason.trim()} onClick={() => { if (!banReason.trim()) return; roomModeration.onBanUser?.(displayProfile.username, selectedBanRoom, banReason.trim(), banDuration, displayProfile.guestId); setShowBanDialog(false); }} className="flex-1 rounded-lg bg-red-600 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-50">{t('Ban user')}</button>
                            </div>
                        </>}
                        {!selectedBanRoom && <button onClick={() => setShowBanDialog(false)} className="mt-3 w-full rounded-lg py-2 text-sm" style={{ backgroundColor: 'var(--bg-tertiary)', color: 'var(--text-primary)' }}>{t('Cancel')}</button>}
                    </div>
                </div>
            )}

            {showMuteDialog && roomModeration && (
                <div
                    className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4"
                    onClick={() => setShowMuteDialog(false)}
                >
                    <div
                        role="dialog"
                        aria-modal="true"
                        ref={muteDialog} tabIndex={-1} aria-labelledby="profile-mute-user-title"
                        className="orbit-dialog overflow-y-auto w-full max-w-md rounded-xl border p-5 shadow-xl"
                        style={{ backgroundColor: 'var(--bg-primary)', borderColor: 'var(--border-color)' }}
                        onClick={event => event.stopPropagation()}
                    >
                        <h3 id="profile-mute-user-title" className="text-lg font-semibold" style={{ color: 'var(--text-primary)' }}>
                            {t('Mute')} {displayProfile.username}
                        </h3>
                        <p className="mt-1 text-sm" style={{ color: 'var(--text-muted)' }}>
                            {t('They can continue viewing the room but cannot send messages while muted.')}
                        </p>
                        <label className="mt-4 block text-sm font-medium" style={{ color: 'var(--text-secondary)' }}>
                            {t('Duration')}
                            <select
                                value={muteDuration}
                                onChange={event => setMuteDuration(Number(event.target.value))}
                                className="mt-1 w-full rounded-lg border p-2"
                                style={{
                                    backgroundColor: 'var(--bg-secondary)',
                                    borderColor: 'var(--border-color)',
                                    color: 'var(--text-primary)',
                                }}
                            >
                                <option value={1}>1 {t('minute')}</option>
                                <option value={5}>5 {t('minutes')}</option>
                                <option value={10}>10 {t('minutes')}</option>
                                <option value={60}>1 {t('hour')}</option>
                                <option value={1440}>24 {t('hours')}</option>
                                <option value={10080}>7 {t('days')}</option>
                                <option value={0}>{t('Until manually unmuted')}</option>
                            </select>
                        </label>
                        <label className="mt-3 block text-sm font-medium" style={{ color: 'var(--text-secondary)' }}>
                            {t('Reason')}
                            <textarea
                                value={muteReason}
                                onChange={event => setMuteReason(event.target.value)}
                                maxLength={1000}
                                rows={3}
                                className="mt-1 w-full resize-none rounded-lg border p-2"
                                style={{
                                    backgroundColor: 'var(--bg-secondary)',
                                    borderColor: 'var(--border-color)',
                                    color: 'var(--text-primary)',
                                }}
                                placeholder={t('Reason for the mute')}
                            />
                        </label>
                        <div className="mt-4 flex gap-2">
                            <button
                                onClick={() => {
                                    if (!muteReason.trim()) return;
                                    roomModeration.onMuteUser?.(displayProfile.username, muteDuration, muteReason.trim(), displayProfile.guestId);
                                    setShowMuteDialog(false);
                                }}
                                disabled={!muteReason.trim()}
                                className="flex-1 rounded-lg bg-orange-600 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-50"
                            >
                                {t('Mute user')}
                            </button>
                            <button
                                onClick={() => setShowMuteDialog(false)}
                                className="flex-1 rounded-lg py-2 text-sm"
                                style={{ backgroundColor: 'var(--bg-tertiary)', color: 'var(--text-primary)' }}
                            >
                                {t('Cancel')}
                            </button>
                        </div>
                    </div>
                </div>
            )}
            {showReportModal && (
                <div
                    className="fixed inset-0 z-[110] flex items-center justify-center bg-black/60 p-4"
                    onClick={() => { if (!reportBusy) setShowReportModal(false); }}
                >
                    <div
                        role="dialog"
                        aria-modal="true"
                        ref={reportDialog} tabIndex={-1} aria-labelledby="profile-report-title"
                        className="orbit-dialog w-full max-w-lg overflow-y-auto rounded-xl border p-5 shadow-2xl"
                        style={{ backgroundColor: 'var(--bg-primary)', borderColor: 'var(--border-color)' }}
                        onClick={event => event.stopPropagation()}
                    >
                        <div className="flex items-center gap-3">
                            {displayProfile.avatar ? (
                                <img src={displayProfile.avatar} alt="" className="h-12 w-12 rounded-full object-cover" />
                            ) : (
                                <span className="flex h-12 w-12 items-center justify-center rounded-full bg-indigo-600 text-lg font-bold text-white">
                                    {displayProfile.displayName.charAt(0).toUpperCase()}
                                </span>
                            )}
                            <div>
                                <h3 id="profile-report-title" className="text-lg font-semibold" style={{ color: 'var(--text-primary)' }}>{t('Report Profile')}</h3>
                                <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
                                    {displayProfile.displayName} · @{displayProfile.username}
                                </p>
                            </div>
                        </div>
                        <p className="mt-4 text-sm font-medium" style={{ color: 'var(--text-primary)' }}>{t('Why are you reporting this profile?')}</p>
                        <div className="mt-2 space-y-2">
                            {PROFILE_REPORT_REASONS.map(reason => (
                                <label key={reason.value} className="flex cursor-pointer items-center gap-2 rounded-lg border p-2.5 text-sm" style={{ borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}>
                                    <input
                                        type="radio"
                                        name="profile-report-reason"
                                        value={reason.value}
                                        checked={reportReason === reason.value}
                                        onChange={() => setReportReason(reason.value)}
                                    />
                                    {t(reason.label)}
                                </label>
                            ))}
                        </div>
                        <label className="mt-4 block text-sm font-medium" style={{ color: 'var(--text-primary)' }}>
                            {t('Additional details (optional)')}
                            <textarea
                                value={reportDetails}
                                onChange={event => setReportDetails(event.target.value)}
                                maxLength={2000}
                                rows={4}
                                className="mt-1 w-full resize-y rounded-lg border p-3 text-sm"
                                style={{ backgroundColor: 'var(--bg-secondary)', borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
                                placeholder={t('Tell moderators what happened.')}
                            />
                        </label>
                        {reportError && <p role="alert" className="mt-3 text-sm text-red-500">{reportError}</p>}
                        <div className="mt-4 flex gap-2">
                            <button
                                type="button"
                                disabled={reportBusy}
                                onClick={() => void submitProfileReport()}
                                className="flex-1 rounded-lg bg-red-600 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
                            >
                                {reportBusy ? t('Submitting...') : t('Submit report')}
                            </button>
                            <button
                                type="button"
                                disabled={reportBusy}
                                onClick={() => setShowReportModal(false)}
                                className="flex-1 rounded-lg border py-2.5 text-sm font-semibold disabled:opacity-50"
                                style={{ borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
                            >
                                {t('Cancel')}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}

// ─── Sub-components ──────────────────────────────────────────────
function EditField({ label, children }: { label: string; children: React.ReactNode }) {
    return (
        <div>
            <label className="block text-xs font-semibold mb-1 uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
                {label}
            </label>
            {children}
        </div>
    );
}

function InfoRow({ icon, label, value, muted }: { icon: React.ReactNode; label: string; value: string; muted?: boolean }) {
    return (
        <div className="flex items-center gap-3 px-3 py-2 rounded-lg transition-colors" style={{ backgroundColor: 'var(--bg-secondary)' }}>
            <span style={{ color: 'var(--text-muted)' }}>{icon}</span>
            <span className="text-xs font-medium uppercase tracking-wide flex-1" style={{ color: 'var(--text-muted)' }}>
                {label}
            </span>
            <span
                className={`text-sm font-medium truncate max-w-[170px] text-right ${muted ? 'italic' : ''}`}
                style={{ color: muted ? 'var(--text-muted)' : 'var(--text-primary)' }}
            >
                {value}
            </span>
        </div>
    );
}
