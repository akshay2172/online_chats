import { useEffect, useState, useRef } from 'react';
import {
    User, Calendar, MapPin, Clock, Shield, Users as UsersIcon,
    MessageCircle, Globe, Cake, UserCheck, Activity, Edit, X, Check,
    Camera, Loader2, UserPlus, MoreVertical, UserX, Ban, Bell, BellOff
} from 'lucide-react';
import socket from '../utils/socket';

export interface RoomModerationContext {
    roomName: string;
    currentUser: string;
    currentUserRole?: string;
    currentUserGlobalRole?: string;
    users: Array<{ name: string; role?: string; globalRole?: string }>;
    bans: Array<{ username: string; expiresAt?: string | Date }>;
    mutes: Array<{ username: string; expiresAt?: string | Date }>;
    onKickUser?: (username: string) => void;
    onBanUser?: (username: string) => void;
    onUnbanUser?: (username: string) => void;
    onPlatformBanUser?: (username: string) => void;
    onMuteUser?: (username: string, durationMinutes: number, reason: string) => void;
    onUnmuteUser?: (username: string) => void;
    onPromoteUser?: (username: string, role: 'admin' | 'moderator' | 'member') => void;
}

interface ProfileCardProps {
    username: string;
    isOwnProfile?: boolean;
    onStartDM?: (username: string) => void;
    onSendFriendRequest?: (username: string) => void;
    onUpdateProfile?: (updates: any) => void;
    onAvatarUpload?: (file: File) => Promise<string>;
    onCoverUpload?: (file: File) => Promise<string>;
    onClose?: () => void;
    onBlockUser?: (username: string) => void;
    onUnblockUser?: (username: string) => void;
    onInviteToRoom?: (username: string) => void;
    onReportProfile?: (username: string) => void;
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
    globalRole?: string; // note optional
    role?: string; // room role (e.g., 'moderator' | 'owner' | 'member')
    createdAt: string;
    isFriend?: boolean;
    isBlocked?: boolean;
}


export default function ProfileCard({
    username, isOwnProfile, onStartDM, onSendFriendRequest, onUpdateProfile, onAvatarUpload, onCoverUpload, onClose, onBlockUser, onUnblockUser, onInviteToRoom, onReportProfile, roomModeration, fallbackData
}: ProfileCardProps) {
    const [profile, setProfile] = useState<ProfileData | null>(null);
    const [loading, setLoading] = useState(true);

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
    const [profileBlocked, setProfileBlocked] = useState(false);
    const [isSaving, setIsSaving] = useState(false);
    const [showMuteDialog, setShowMuteDialog] = useState(false);
    const [muteDuration, setMuteDuration] = useState(5);
    const [muteReason, setMuteReason] = useState('');

    const fileInputRef = useRef<HTMLInputElement>(null);
    const coverInputRef = useRef<HTMLInputElement>(null);

    // Fetch profile from backend
    useEffect(() => {
        setLoading(true);
        setProfile(null);
        socket.emit('getUserProfile', { username });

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
        ? { ...profile, role: roomUser?.role || profile.role }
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
        createdAt: fallbackData.createdAt || new Date().toISOString()
    } as ProfileData : null);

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
                <p className="text-base" style={{ color: 'var(--text-muted)' }}>User not found</p>
            </div>
        );
    }

    // ─── Helpers ──────────────────────────────────────────────
    const formatDate = (dateStr: string) => {
        if (!dateStr) return 'Unknown';
        return new Date(dateStr).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
    };

    const formatLastSeen = (dateStr?: string) => {
        if (!dateStr) return 'Unknown';
        const diffMs = Date.now() - new Date(dateStr).getTime();
        const diffMins = Math.floor(diffMs / 60000);
        if (diffMins < 1) return 'Just now';
        if (diffMins < 60) return `${diffMins}m ago`;
        const diffHrs = Math.floor(diffMins / 60);
        if (diffHrs < 24) return `${diffHrs}h ago`;
        const diffDays = Math.floor(diffHrs / 24);
        if (diffDays < 7) return `${diffDays}d ago`;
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
    const targetWeight = getHierarchyWeight(moderationTarget?.role, displayProfile.globalRole || moderationTarget?.globalRole);
    const canModerateTarget = !!roomModeration
        && displayProfile.username !== roomModeration.currentUser
        && currentWeight > 0
        && currentWeight > targetWeight;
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
    const canPromoteTarget = canModerateTarget && !!moderationTarget && (
        roomModeration?.currentUserGlobalRole === 'owner'
        || roomModeration?.currentUserGlobalRole === 'admin'
        || roomModeration?.currentUserGlobalRole === 'global_mod'
        || roomModeration?.currentUserRole === 'owner'
    );

    const roleBadge: Record<string, { label: string; color: string }> = {
        admin: { label: 'Admin', color: '#ef4444' },
        global_mod: { label: 'Moderator', color: '#a855f7' },
        user: { label: 'Member', color: '#3b82f6' },
    };
    const badge = roleBadge[displayProfile.globalRole] || { label: displayProfile.globalRole, color: '#6b7280' };

    const genderLabel: Record<string, string> = { male: '♂ Male', female: '♀ Female', other: '⚧ Other' };
    const gDisplay = genderLabel[displayProfile.gender || 'other'] || displayProfile.gender || 'Not specified';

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

        onUpdateProfile(updates);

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

        // Safety timeout to prevent stuck loading
        setTimeout(() => {
            setIsSaving(false);
            cleanup();
        }, 8000);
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
                {isOwnProfile && !isEditing ? (
                    <>
                        <button
                            onClick={() => setIsEditing(true)}
                            className="absolute top-3 right-3 flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold text-white transition-all hover:scale-105 z-20"
                            style={{ backgroundColor: 'rgba(0,0,0,0.4)', backdropFilter: 'blur(8px)' }}
                        >
                            <Edit className="w-3.5 h-3.5" />
                            Edit Profile
                        </button>
                        <div
                            className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer z-10"
                            style={{ backgroundColor: 'rgba(0,0,0,0.45)' }}
                            onClick={() => { if (isOwnProfile) coverInputRef.current?.click(); }}
                        >
                            {isUploadingCover ? <Loader2 className="w-7 h-7 text-white animate-spin" /> : <Camera className="w-7 h-7 text-white" />}
                        </div>
                    </>
                ) : null}
            </div>

            {/* ── Avatar (overlapping cover) ────────────────────── */}
            <div className="relative px-5" style={{ marginTop: '-48px' }}>
                <div className="flex items-end gap-4">
                    <div className="relative flex-shrink-0">
                        <div
                            className={`relative w-24 h-24 rounded-full border-4 overflow-hidden shadow-xl ${isOwnProfile ? 'cursor-pointer group' : ''}`}
                            style={{ borderColor: 'var(--bg-primary)' }}
                            onClick={() => { if (isOwnProfile) fileInputRef.current?.click(); }}
                        >
                            {avatarSrc ? (
                                <img src={avatarSrc} alt={displayProfile.displayName} className="w-full h-full object-cover" />
                            ) : (
                                <div className="w-full h-full flex items-center justify-center text-2xl font-bold text-white bg-gradient-to-br from-indigo-500 to-purple-600">
                                    {displayProfile.displayName.charAt(0).toUpperCase()}
                                </div>
                            )}
                            {isOwnProfile && (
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
                        <h3 className="text-lg font-bold leading-tight truncate" style={{ color: 'var(--text-primary)' }}>
                            {displayProfile.displayName}
                        </h3>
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
                <div className="flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold" style={{ backgroundColor: badge.color + '18', color: badge.color }}>
                    <Shield className="w-3 h-3" />
                    {badge.label}
                </div>

                {/* 3-dots Menu for Other Users */}
                {!isOwnProfile && displayProfile && (
                    <div className="ml-auto relative">
                        <button
                            onClick={() => setShowOptionsPopup(!showOptionsPopup)}
                            className="flex items-center justify-center w-8 h-8 rounded-full transition-all hover:opacity-80"
                            style={{ color: 'var(--text-primary)' }}
                        >
                            <MoreVertical className="w-5 h-5" />
                        </button>
                        {showOptionsPopup && (
                            <div className="absolute right-0 mt-2 w-56 max-h-[70vh] overflow-y-auto rounded-lg shadow-xl z-20 animate-in fade-in slide-in-from-top-2" style={{ backgroundColor: 'var(--bg-primary)', border: '1px solid var(--border-color)' }}>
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
                                    {profileBlocked ? '✓ Unblock User' : '⛔ Block User'}
                                </button>
                                <button
                                    onClick={() => { setShowOptionsPopup(false); if (onInviteToRoom) onInviteToRoom(displayProfile.username); }}
                                    className="w-full text-left px-4 py-2.5 text-sm transition-colors hover-bg-secondary"
                                    style={{ color: 'var(--text-primary)', backgroundColor: 'transparent' }}
                                >
                                    Invite to Room
                                </button>
                                <button
                                    onClick={() => { setShowOptionsPopup(false); if (onReportProfile) onReportProfile(displayProfile.username); }}
                                    className="w-full text-left px-4 py-2.5 text-sm font-medium transition-colors hover-bg-secondary"
                                    style={{ color: '#ef4444', backgroundColor: 'transparent' }}
                                >
                                    Report Profile
                                </button>
                                {roomModeration && canModerateTarget && (
                                    <>
                                        <div className="my-1 border-t" style={{ borderColor: 'var(--border-color)' }} />
                                        {moderationTarget && (
                                            <button
                                                onClick={() => {
                                                    setShowOptionsPopup(false);
                                                    roomModeration.onKickUser?.(displayProfile.username);
                                                }}
                                                className="w-full text-left px-4 py-2.5 text-sm font-medium transition-colors hover-bg-secondary flex items-center gap-2 text-orange-600"
                                            >
                                                <UserX className="w-4 h-4" />
                                                Kick from room
                                            </button>
                                        )}
                                        {(roomModeration.onBanUser || roomModeration.onUnbanUser) && (
                                            <button
                                                onClick={() => {
                                                    setShowOptionsPopup(false);
                                                    if (isRoomBanned) {
                                                        roomModeration.onUnbanUser?.(displayProfile.username);
                                                    } else {
                                                        roomModeration.onBanUser?.(displayProfile.username);
                                                    }
                                                }}
                                                className={`w-full text-left px-4 py-2.5 text-sm font-medium transition-colors hover-bg-secondary flex items-center gap-2 ${isRoomBanned ? 'text-green-600' : 'text-red-600'}`}
                                            >
                                                <Ban className="w-4 h-4" />
                                                {isRoomBanned ? 'Unban from room' : 'Ban from room'}
                                            </button>
                                        )}
                                        {(roomModeration.currentUserGlobalRole === 'admin'
                                            || roomModeration.currentUserGlobalRole === 'global_mod'
                                            || roomModeration.currentUserGlobalRole === 'owner') && roomModeration.onPlatformBanUser && (
                                            <button
                                                onClick={() => {
                                                    setShowOptionsPopup(false);
                                                    roomModeration.onPlatformBanUser?.(displayProfile.username);
                                                }}
                                                className="w-full text-left px-4 py-2.5 text-sm font-medium transition-colors hover-bg-secondary flex items-center gap-2 text-red-800"
                                            >
                                                <Ban className="w-4 h-4" />
                                                Platform ban
                                            </button>
                                        )}
                                        {canPromoteTarget && roomModeration.onPromoteUser && (
                                            <>
                                                {moderationTarget?.globalRole === 'admin' && roomModeration.currentUserGlobalRole === 'owner' && (
                                                    <button
                                                        onClick={() => {
                                                            setShowOptionsPopup(false);
                                                            roomModeration.onPromoteUser?.(displayProfile.username, 'member');
                                                        }}
                                                        className="w-full text-left px-4 py-2.5 text-sm font-medium transition-colors hover-bg-secondary flex items-center gap-2 text-red-700"
                                                    >
                                                        <Shield className="w-4 h-4" />
                                                        Remove Admin
                                                    </button>
                                                )}
                                                {moderationTarget?.globalRole !== 'admin' && roomModeration.currentUserGlobalRole === 'owner' && (
                                                    <button
                                                        onClick={() => {
                                                            setShowOptionsPopup(false);
                                                            roomModeration.onPromoteUser?.(displayProfile.username, 'admin');
                                                        }}
                                                        className="w-full text-left px-4 py-2.5 text-sm font-medium transition-colors hover-bg-secondary flex items-center gap-2 text-purple-600"
                                                    >
                                                        <Shield className="w-4 h-4" />
                                                        Promote to Admin
                                                    </button>
                                                )}
                                                {moderationTarget?.role !== 'moderator' && moderationTarget?.role !== 'owner' && (
                                                    <button
                                                        onClick={() => {
                                                            setShowOptionsPopup(false);
                                                            roomModeration.onPromoteUser?.(displayProfile.username, 'moderator');
                                                        }}
                                                        className="w-full text-left px-4 py-2.5 text-sm font-medium transition-colors hover-bg-secondary flex items-center gap-2 text-blue-600"
                                                    >
                                                        <UserCheck className="w-4 h-4" />
                                                        Promote to Mod
                                                    </button>
                                                )}
                                                {moderationTarget?.role === 'moderator' && (
                                                    <button
                                                        onClick={() => {
                                                            setShowOptionsPopup(false);
                                                            roomModeration.onPromoteUser?.(displayProfile.username, 'member');
                                                        }}
                                                        className="w-full text-left px-4 py-2.5 text-sm font-medium transition-colors hover-bg-secondary flex items-center gap-2"
                                                        style={{ color: 'var(--text-secondary)' }}
                                                    >
                                                        <UserX className="w-4 h-4" />
                                                        Remove Mod Status
                                                    </button>
                                                )}
                                            </>
                                        )}
                                        {moderationTarget && (roomModeration.onMuteUser || roomModeration.onUnmuteUser) && (
                                            isRoomMuted ? (
                                                <button
                                                    onClick={() => {
                                                        setShowOptionsPopup(false);
                                                        roomModeration.onUnmuteUser?.(displayProfile.username);
                                                    }}
                                                    className="w-full text-left px-4 py-2.5 text-sm font-medium transition-colors hover-bg-secondary flex items-center gap-2 text-green-600"
                                                >
                                                    <Bell className="w-4 h-4" />
                                                    Unmute from room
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
                                                    Mute in room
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
                    isEditing ? null : (
                        <button
                            onClick={() => setIsEditing(true)}
                            className="w-full flex items-center justify-center gap-2 py-2.5 rounded-lg text-sm font-semibold transition-all hover:opacity-90"
                            style={{ backgroundColor: 'var(--bg-secondary)', color: 'var(--text-primary)', border: '1px solid var(--border-color)' }}
                        >
                            <Edit className="w-4 h-4" />
                            Edit Profile
                        </button>
                    )
                ) : (
                    <div className="flex gap-2">
                        {onStartDM && (
                            <button
                                onClick={() => onStartDM(displayProfile.username)}
                                className="flex-1 flex items-center justify-center gap-2 py-2.5 rounded-lg text-sm font-semibold text-white transition-all hover:opacity-90"
                                style={{ background: 'linear-gradient(135deg, #667eea, #764ba2)' }}
                            >
                                <MessageCircle className="w-4 h-4" />
                                Message
                            </button>
                        )}
                        {!displayProfile.isFriend && onSendFriendRequest && (
                            <button
                                onClick={() => onSendFriendRequest(displayProfile.username)}
                                className="flex-1 flex items-center justify-center gap-2 py-2.5 rounded-lg text-sm font-semibold transition-all hover:opacity-90"
                                style={{ backgroundColor: 'var(--bg-secondary)', color: 'var(--text-primary)', border: '1px solid var(--border-color)' }}
                            >
                                <UserPlus className="w-4 h-4" />
                                Add Friend
                            </button>
                        )}
                    </div>
                )}
            </div>

            {/* ── Divider ────────────────────────────────────────── */}
            <div className="mx-5 my-4" style={{ borderTop: '1px solid var(--border-color)' }} />

            {/* ── Edit Form / Bio ─────────────────────────────────── */}
            <div className="px-5">
                {isEditing ? (
                    <div className="space-y-3 pb-4">
                        <p className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Edit Your Profile</p>

                        <EditField label="Display Name">
                            <input
                                type="text" value={editDisplayName}
                                onChange={e => setEditDisplayName(e.target.value)}
                                className="w-full p-2.5 rounded-lg border outline-none focus:ring-2 focus:ring-indigo-500 text-sm transition-all"
                                style={{ backgroundColor: 'var(--bg-secondary)', borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
                            />
                        </EditField>

                        <EditField label="Bio">
                            <textarea
                                value={editBio} onChange={e => setEditBio(e.target.value)}
                                rows={3} placeholder="Tell us about yourself..."
                                className="w-full p-2.5 rounded-lg border outline-none focus:ring-2 focus:ring-indigo-500 text-sm resize-none transition-all"
                                style={{ backgroundColor: 'var(--bg-secondary)', borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
                            />
                        </EditField>

                        <EditField label="Status">
                            <select
                                value={editStatus} onChange={e => setEditStatus(e.target.value)}
                                className="w-full p-2.5 rounded-lg border outline-none focus:ring-2 focus:ring-indigo-500 text-sm transition-all"
                                style={{ backgroundColor: 'var(--bg-secondary)', borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
                            >
                                <option value="online">🟢 Online</option>
                                <option value="away">🟡 Away</option>
                                <option value="busy">🔴 Busy</option>
                                <option value="offline">⚫ Offline</option>
                            </select>
                        </EditField>

                        <EditField label="Age">
                            <input
                                type="number" value={editAge}
                                onChange={e => setEditAge(e.target.value === '' ? '' : Number(e.target.value))}
                                min={13} max={120} placeholder="Your age"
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
                                {isSaving ? 'Saving...' : 'Save Changes'}
                            </button>
                            <button
                                onClick={() => setIsEditing(false)}
                                disabled={isSaving}
                                className="flex-1 py-2.5 rounded-lg flex items-center justify-center gap-1.5 text-sm font-semibold transition-all hover:opacity-90 disabled:opacity-50"
                                style={{ backgroundColor: 'var(--bg-secondary)', color: 'var(--text-primary)', border: '1px solid var(--border-color)' }}
                            >
                                <X className="w-4 h-4" /> Cancel
                            </button>
                        </div>

                    </div>
                ) : (
                    displayProfile.bio ? (
                        <div className="pb-2">
                            <p className="text-xs font-bold uppercase tracking-wider mb-2" style={{ color: 'var(--text-muted)' }}>Bio</p>
                            <p className="text-sm leading-relaxed" style={{ color: 'var(--text-primary)' }}>
                                {displayProfile.bio}
                            </p>
                        </div>
                    ) : null
                )}
            </div>

            {/* ── Info Fields ──────────────────────────────────────── */}
            {!isEditing && (
                <div className="px-5 pb-5">
                    <p className="text-xs font-bold uppercase tracking-wider mb-2" style={{ color: 'var(--text-muted)' }}>Details</p>
                    <div className="space-y-0.5">
                        <InfoRow icon={<User className="w-4 h-4" />} label="Username" value={`@${displayProfile.username}`} />
                        <InfoRow icon={<UserCheck className="w-4 h-4" />} label="Display Name" value={displayProfile.displayName} />
                        {/* Show both global role and room role (if present) */}
                        <InfoRow icon={<Shield className="w-4 h-4" />} label="Role" value={
                          displayProfile.role ? `${displayProfile.role}${displayProfile.globalRole ? ` • ${displayProfile.globalRole}` : ''}` : (displayProfile.globalRole || 'user')
                        } />
                        <InfoRow icon={<Cake className="w-4 h-4" />} label="Age" value={displayProfile.age ? `${displayProfile.age} years` : 'Not set'} />
                        <InfoRow icon={<Globe className="w-4 h-4" />} label="Gender" value={gDisplay} />
                        <InfoRow icon={<MapPin className="w-4 h-4" />} label="Country" value={displayProfile.country || 'Not set'} />
                        <InfoRow icon={<Calendar className="w-4 h-4" />} label="Joined" value={formatDate(displayProfile.createdAt)} />
                        <InfoRow icon={<Clock className="w-4 h-4" />} label="Last Seen" value={displayProfile.status === 'online' ? 'Now' : formatLastSeen(displayProfile.lastSeen)} />
                        <InfoRow icon={<UsersIcon className="w-4 h-4" />} label="Friends" value="Coming soon" muted />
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
                        aria-labelledby="profile-mute-user-title"
                        className="w-full max-w-md rounded-xl border p-5 shadow-xl"
                        style={{ backgroundColor: 'var(--bg-primary)', borderColor: 'var(--border-color)' }}
                        onClick={event => event.stopPropagation()}
                    >
                        <h3 id="profile-mute-user-title" className="text-lg font-semibold" style={{ color: 'var(--text-primary)' }}>
                            Mute {displayProfile.username}
                        </h3>
                        <p className="mt-1 text-sm" style={{ color: 'var(--text-muted)' }}>
                            They can continue viewing the room but cannot send messages while muted.
                        </p>
                        <label className="mt-4 block text-sm font-medium" style={{ color: 'var(--text-secondary)' }}>
                            Duration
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
                                <option value={1}>1 minute</option>
                                <option value={5}>5 minutes</option>
                                <option value={10}>10 minutes</option>
                                <option value={60}>1 hour</option>
                                <option value={1440}>24 hours</option>
                                <option value={10080}>7 days</option>
                                <option value={0}>Until manually unmuted</option>
                            </select>
                        </label>
                        <label className="mt-3 block text-sm font-medium" style={{ color: 'var(--text-secondary)' }}>
                            Reason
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
                                placeholder="Reason for the mute"
                            />
                        </label>
                        <div className="mt-4 flex gap-2">
                            <button
                                onClick={() => {
                                    if (!muteReason.trim()) return;
                                    roomModeration.onMuteUser?.(displayProfile.username, muteDuration, muteReason.trim());
                                    setShowMuteDialog(false);
                                }}
                                disabled={!muteReason.trim()}
                                className="flex-1 rounded-lg bg-orange-600 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-50"
                            >
                                Mute user
                            </button>
                            <button
                                onClick={() => setShowMuteDialog(false)}
                                className="flex-1 rounded-lg py-2 text-sm"
                                style={{ backgroundColor: 'var(--bg-tertiary)', color: 'var(--text-primary)' }}
                            >
                                Cancel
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
