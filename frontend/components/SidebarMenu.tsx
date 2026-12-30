import { useOverlay } from '../utils/useOverlay';
import RoomAppeals, { appealRequest } from './RoomAppeals';
// frontend/components/SidebarMenu.tsx
import { useState, useEffect } from 'react';
import {
    User, Users, Bell, MessageCircle, Home, Settings, FileText, Pin,
    HelpCircle, AlertTriangle, Shield, Info, LogOut, X, ChevronRight,
    ChevronLeft, Moon, Sun, Eye, Lock, Palette, Globe,
    UserPlus, Ban, Search, ExternalLink, ScrollText, ClipboardList, Trash2
} from 'lucide-react';
import { useDarkMode, useLanguageRegion } from '../pages/_app';
import NotificationCenter from './NotificationCenter';
import DirectMessages from './DirectMessages';
import RoomManager from './RoomManager';
import ProfileCard, { type RoomModerationContext } from './ProfileCard';
import AccountSettings from './AccountSettings';
import PrivacySettings from './PrivacySettings';
import NotificationSettings, { type MessageNotificationMode } from './NotificationSettings';
import LanguageRegionSettings from './LanguageRegionSettings';
import FollowingPanel from './FollowingPanel';
import ModerationReportsPanel from './ModerationReportsPanel';
import ModerationLogsPanel from './ModerationLogsPanel';
import DeletedMessageLogsPanel from './DeletedMessageLogsPanel';
import MyComplaintsPanel from './MyComplaintsPanel';
import HelpPanel from './HelpPanel';
import ReportProblemPanel from './ReportProblemPanel';
import MyProblemReportsPanel from './MyProblemReportsPanel';
import ProblemReportsAdminPanel from './ProblemReportsAdminPanel';
import TermsPrivacyPanel from './TermsPrivacyPanel';
import AboutPanel from './AboutPanel';
import { disconnectSocket } from '../utils/socket';

// ─── Types ────────────────────────────────────────────────────
interface SidebarMenuProps {
    isOpen: boolean;
    onClose: () => void;
    // User info
    username: string;
    avatar?: string;
    displayName?: string;
    status?: string;
    bio?: string;
    age?: number;
    country?: string;
    gender?: string;
    isGuest: boolean;
    currentUserRole: string;
    currentUserGlobalRole?: string;
    // Notifications
    notificationUnreadCount?: number;
    onNotificationUnreadCountChange?: (count: number) => void;
    onNotificationModeChange?: (mode: MessageNotificationMode) => void;
    // DM props
    dmConversations: any[];
    activeDMConversation: any;
    dmMessages: any[];
    dmUnreadTotal: number;
    onStartDM: (username: string) => void;
    onSendDMMessage: (conversationId: string, message: string, receiver: string) => void;
    onDeleteDM: (conversationId: string) => void;
    onMarkDMAsRead: (conversationId: string) => void;
    onLoadDMMessages: (conversationId: string) => void;
    onViewProfile: (username: string) => void;
    // Rooms props
    rooms: any[];
    currentRoom: string;
    onRoomAppearance?: () => void;
    roomCountInfo?: { created: number; limit: number };
    roomBans: any[];
    onCreateRoom: (data: { name: string; description: string; type: 'public' | 'private' }) => Promise<void>;
    onJoinRoom: (roomId: string) => void;
    onLeaveRoom: (roomId: string) => void;
    onDeleteRoom: (roomId: string) => void;
    onUpdateRoom?: (roomId: string, updates: { displayName?: string; description?: string; avatar?: string }) => Promise<void>;
    onCreateInvite?: (roomName: string) => Promise<string | null>;
    onSwitchRoom: (roomId: string) => void;
    onUnbanUser: (room: string, username: string) => void;
    onGetRoomBans: (room: string) => void;
    onUpdateProfile?: (updates: any) => void;
    onAccountUsernameChanged?: (username: string) => Promise<void>;
    onAccountDisplayNameChanged?: (displayName: string) => void;
    onAvatarUpload?: (file: File) => Promise<string>;
    onCoverUpload?: (file: File) => Promise<string>;
    // Pinned & media
    pinnedMessages: any[];
    messages: any[];
    // Site users
    blockedUsers?: string[];
    allSiteUsers?: any[];
    onBlockUser?: (username: string) => void;
    onUnblockUser?: (username: string) => void;
    onReportProfile?: (username: string, reason: string, details?: string) => Promise<void>;
    onInviteToRoom?: (username: string) => void;
    roomModeration?: RoomModerationContext;
    // Friends
    friends?: any[] | null;
    friendRequests?: any[];
    onSendFriendRequest?: (targetUsername: string) => void;
    onRespondFriendRequest?: (requestId: string, action: 'accept' | 'reject') => void;
    onRemoveFriend?: (friendUsername: string) => void;
}

type PanelType =
    | null
    | 'profile'
    | 'viewUserProfile'
    | 'friends'
    | 'following'
    | 'myRoomAppeals'
    | 'banAppeals'
    | 'moderationReports'
    | 'moderationLogs'
    | 'deletedMessageLogs'
    | 'myComplaints'
    | 'myProblemReports'
    | 'problemReportsAdmin'
    | 'siteUsers'
    | 'notifications'
    | 'directMessages'
    | 'rooms'
    | 'settings'
    | 'mediaFiles'
    | 'pinnedMessages'
    | 'help'
    | 'report'
    | 'terms'
    | 'about';

type SiteUsersTab = 'all' | 'blocked';
type SettingsTab = 'account' | 'privacy' | 'notifications' | 'appearance' | 'languageRegion';

// ─── Component ────────────────────────────────────────────────
export default function SidebarMenu(props: SidebarMenuProps) {
    const [activePanel, setActivePanel] = useState<PanelType>(null);
    const [siteUsersTab, setSiteUsersTab] = useState<SiteUsersTab>('all');
    const [settingsTab, setSettingsTab] = useState<SettingsTab | null>(null);
    const [siteUserSearch, setSiteUserSearch] = useState('');
    const [blockedUserSearch, setBlockedUserSearch] = useState('');
    const [reportOnOpen, setReportOnOpen] = useState(false);
    const [viewingProfileUsername, setViewingProfileUsername] = useState<string>('');
    const [friendsTab, setFriendsTab] = useState<'list' | 'requests'>('list');
    const { darkMode, toggleDarkMode } = useDarkMode();
    const { t } = useLanguageRegion();
    const canReviewAppeals = !props.isGuest && (
        ['owner', 'admin', 'global_mod'].includes(props.currentUserGlobalRole || '') ||
        ['owner', 'moderator'].includes(props.currentUserRole) ||
        props.rooms.some(room => room.owner === props.username || room.moderators?.includes(props.username))
    );
    const canAccessModerationReports = !props.isGuest && (
        ['owner', 'admin', 'global_mod'].includes(props.currentUserGlobalRole || '') ||
        ['owner', 'moderator'].includes(props.currentUserRole)
    );
    // Platform staff and room admins (room owners) can view deleted message logs.
    // Room moderators and normal users must not receive access.
    const canAccessDeletedMessageLogs = !props.isGuest && (
        ['owner', 'admin', 'global_mod'].includes(props.currentUserGlobalRole || '') ||
        props.currentUserRole === 'owner'
    );
    // Platform-level only. Room admins/moderators (currentUserRole) must not gain
    // access to application problem report management.
    const canManageProblemReports = !props.isGuest &&
        ['owner', 'admin'].includes(props.currentUserGlobalRole || '');

    const handleStartDM = (username: string) => {
        if (props.isGuest) return;
        props.onStartDM(username);
        window.dispatchEvent(new CustomEvent('openDMCard'));
    };

    // Listen for viewProfileInSidebar event from UserList / other components
    useEffect(() => {
        const handler = (e: CustomEvent) => {
            const username = typeof e.detail === 'string' ? e.detail : e.detail?.username;
            setReportOnOpen(e.detail?.report === true);
            if (username) {
                setViewingProfileUsername(username);
                setActivePanel('viewUserProfile');
            }
        };
        const dmHandler = () => {
            setActivePanel('directMessages');
        };
        window.addEventListener('viewProfileInSidebar', handler as EventListener);
        window.addEventListener('openDMPanel', dmHandler);
        return () => {
            window.removeEventListener('viewProfileInSidebar', handler as EventListener);
            window.removeEventListener('openDMPanel', dmHandler);
        };
    }, []);

    const drawer = useOverlay<HTMLDivElement>(props.isOpen, props.onClose);
    useEffect(() => {
        if (!props.isOpen || !drawer.current) return;
        const body = drawer.current.querySelector('[data-panel-content]');
        if (body) body.scrollTop = 0;
        if (document.activeElement === document.body) {
            drawer.current.querySelector('button')?.focus({ preventScroll: true });
        }
    }, [activePanel, settingsTab, props.isOpen, drawer]);

    if (!props.isOpen) return null;

    const handleLogout = async () => {
        disconnectSocket();
        try {
            const apiUrl = (
                process.env.NEXT_PUBLIC_API_URL ||
                process.env.NEXT_PUBLIC_SOCKET_URL ||
                'http://localhost:3001'
            ).replace(/\/+$/, '');
            const response = await fetch(`${apiUrl}/api/auth/logout`, {
                method: 'POST',
                credentials: 'include',
            });
            if (!response.ok) console.error(`Logout request failed (${response.status})`);
        } catch (error) {
            console.error('Logout request failed:', error);
        }
        localStorage.clear();
        window.location.replace('/');
    };

    // ─── Menu Items ────────────────────────────────────────
    const menuItems: Array<{
        icon: React.ReactNode;
        label: string;
        panel?: PanelType;
        badge?: number;
        count?: number;
        action?: () => void;
        dividerAfter?: boolean;
        danger?: boolean;
        guestHidden?: boolean;
    }> = [
            { icon: <User className="w-5 h-5" />, label: t('Profile'), panel: 'profile', guestHidden: true },
            { icon: <UserPlus className="w-5 h-5" />, label: t('Friends'), panel: 'friends', count: props.friends?.length, guestHidden: true },
            { icon: <UserPlus className="w-5 h-5" />, label: t('Following'), panel: 'following', guestHidden: true },
            { icon: <Shield className="w-5 h-5" />, label: t('My Complaints'), panel: 'myComplaints', guestHidden: true },
            { icon: <HelpCircle className="w-5 h-5" />, label: t('My Problem Reports'), panel: 'myProblemReports', guestHidden: true },
            { icon: <Users className="w-5 h-5" />, label: t('Site Users'), panel: 'siteUsers' },
            { icon: <Bell className="w-5 h-5" />, label: t('Notifications'), panel: 'notifications', badge: props.notificationUnreadCount },
            { icon: <MessageCircle className="w-5 h-5" />, label: t('Direct Messages'), action: () => window.dispatchEvent(new CustomEvent('openDMCard')), badge: props.dmUnreadTotal, guestHidden: true },
            { icon: <Home className="w-5 h-5" />, label: t('Rooms'), panel: 'rooms', dividerAfter: true },
            { icon: <Settings className="w-5 h-5" />, label: t('Settings'), panel: 'settings' },
            { icon: <FileText className="w-5 h-5" />, label: t('Media & Files'), panel: 'mediaFiles' },
            { icon: <Pin className="w-5 h-5" />, label: t('Pinned Messages'), panel: 'pinnedMessages', badge: props.pinnedMessages.length || undefined, dividerAfter: true },
            { icon: <HelpCircle className="w-5 h-5" />, label: t('Help / FAQ'), panel: 'help' },
            { icon: <AlertTriangle className="w-5 h-5" />, label: t('Report a Problem'), panel: 'report' },
            { icon: <Shield className="w-5 h-5" />, label: t('Terms & Privacy Policy'), panel: 'terms' },
            { icon: <Info className="w-5 h-5" />, label: t('About'), panel: 'about', dividerAfter: true },
            ...(!props.isGuest ? [{ icon: <Ban className="w-5 h-5" />, label: 'My Room Appeals', panel: 'myRoomAppeals' as PanelType }] : []),
            ...(canManageProblemReports
                ? [
                    { icon: <ClipboardList className="w-5 h-5" />, label: t('Problem Reports Management'), panel: 'problemReportsAdmin' as PanelType },
                ]
                : []),
            ...(canReviewAppeals ? [{ icon: <Shield className="w-5 h-5" />, label: 'Ban Appeals', panel: 'banAppeals' as PanelType }] : []),
            ...(canAccessModerationReports
                ? [
                    { icon: <Shield className="w-5 h-5" />, label: t('Moderation Reports'), panel: 'moderationReports' as PanelType },
                    { icon: <ScrollText className="w-5 h-5" />, label: t('Moderation Logs'), panel: 'moderationLogs' as PanelType },
                ]
                : []),
            ...(canAccessDeletedMessageLogs
                ? [
                    { icon: <Trash2 className="w-5 h-5" />, label: t('Deleted Messages Logs'), panel: 'deletedMessageLogs' as PanelType },
                ]
                : []),
            { icon: <LogOut className="w-5 h-5" />, label: t('Logout'), action: handleLogout, danger: true },
        ];

    const filteredMenuItems = menuItems.filter(item => !(item.guestHidden && props.isGuest));

    // ─── Panels ────────────────────────────────────────────────
    const renderPanel = () => {
        // The current user's profile must use the same editable panel regardless of entry point.
        switch (activePanel === 'viewUserProfile' && viewingProfileUsername === props.username ? 'profile' : activePanel) {
            case 'profile':
                return (
                    <ProfileCard
                        username={props.username}
                        isOwnProfile={true}
                        isGuest={props.isGuest}
                        onUpdateProfile={props.onUpdateProfile}
                        onAvatarUpload={props.onAvatarUpload}
                        onCoverUpload={props.onCoverUpload}
                        roomModeration={props.roomModeration}
                        fallbackData={{
                            displayName: props.displayName,
                            avatar: props.avatar,
                            bio: props.bio,
                            age: props.age,
                            country: props.country,
                            gender: props.gender,
                            status: props.status,
                            globalRole: props.currentUserGlobalRole || props.currentUserRole,
                            role: props.currentUserRole
                        }}
                    />
                );

            case 'viewUserProfile':
                const siteUser = props.allSiteUsers?.find(u => u.name === viewingProfileUsername || u.username === viewingProfileUsername);
                return (
                    <ProfileCard
                        username={viewingProfileUsername}
                        reportOnOpen={reportOnOpen}
                        onReportOpened={() => setReportOnOpen(false)}
                        isOwnProfile={viewingProfileUsername === props.username}
                        isGuest={props.isGuest}
                        onStartDM={handleStartDM}
                        onSendFriendRequest={props.onSendFriendRequest}
                        onBlockUser={props.onBlockUser}
                        onUnblockUser={props.onUnblockUser}
                        onReportProfile={props.onReportProfile}
                        onInviteToRoom={props.onInviteToRoom}
                        roomModeration={props.roomModeration}
                        fallbackData={siteUser ? {
                            displayName: siteUser.displayName || siteUser.name || siteUser.username,
                            avatar: siteUser.avatar,
                            gender: siteUser.gender,
                            country: siteUser.country,
                            status: siteUser.status,
                            globalRole: siteUser.globalRole,
                            role: siteUser.role // room-specific role if available
                        } : undefined}
                    />
                );

            case 'friends':
                return renderFriendsPanel();

            case 'following':
                return (
                    <FollowingPanel
                        onViewProfile={username => {
                            setViewingProfileUsername(username);
                            setActivePanel('viewUserProfile');
                        }}
                    />
                );

            case 'myRoomAppeals':
                return !props.isGuest ? <RoomAppeals /> : null;
            case 'banAppeals':
                return canReviewAppeals ? <BanAppeals /> : null;

            case 'moderationReports':
                return <ModerationReportsPanel roomName={props.currentRoom} />;

            case 'moderationLogs':
                return <ModerationLogsPanel roomName={props.currentRoom} />;

            case 'deletedMessageLogs':
                return canAccessDeletedMessageLogs ? <DeletedMessageLogsPanel /> : null;

            case 'myComplaints':
                return <MyComplaintsPanel />;

            case 'myProblemReports':
                return <MyProblemReportsPanel />;

            case 'problemReportsAdmin':
                return canManageProblemReports ? <ProblemReportsAdminPanel /> : null;

            case 'siteUsers':
                return renderSiteUsersPanel();

            case 'notifications':
                return (
                    <NotificationCenter
                        username={props.username}
                        onUnreadCountChange={props.onNotificationUnreadCountChange}
                        inline={true}
                    />
                );

            case 'directMessages':
                return (
                    <DirectMessages
                        currentUser={props.username}
                        currentDisplayName={props.displayName}
                        conversations={props.dmConversations}
                        onStartDM={handleStartDM}
                        onSendDMMessage={props.onSendDMMessage}
                        onDeleteDM={props.onDeleteDM}
                        onMarkDMAsRead={props.onMarkDMAsRead}
                        onLoadDMMessages={props.onLoadDMMessages}
                        activeDMConversation={props.activeDMConversation}
                        dmMessages={props.dmMessages}
                        onViewProfile={props.onViewProfile}
                    />
                );

            case 'rooms':
                return (
                    <RoomManager
                        onRoomAppearance={props.onRoomAppearance}
                        rooms={props.rooms}
                        currentRoom={props.currentRoom}
                        currentUser={props.username}
                        userRole={props.currentUserGlobalRole as any} // use global role for admin/global_mod checks
                        isGuest={props.isGuest}
                        roomCountInfo={props.roomCountInfo}
                        roomBans={props.roomBans}
                        onCreateRoom={props.onCreateRoom}
                        onJoinRoom={props.onJoinRoom}
                        onLeaveRoom={props.onLeaveRoom}
                        onDeleteRoom={props.onDeleteRoom}
                        onUpdateRoom={props.onUpdateRoom}
                        onCreateInvite={props.onCreateInvite}
                        onSwitchRoom={props.onSwitchRoom}
                        onUnbanUser={props.onUnbanUser}
                        onGetRoomBans={props.onGetRoomBans}
                    />
                );

            case 'settings':
                return renderSettingsPanel();

            case 'mediaFiles':
                return renderMediaFilesPanel();

            case 'pinnedMessages':
                return renderPinnedPanel();

            case 'help':
                return <HelpPanel />;

            case 'report':
                return <ReportProblemPanel isGuest={props.isGuest} onOpenMyReports={() => setActivePanel('myProblemReports')} />;

            case 'terms':
                return <TermsPrivacyPanel />;

            case 'about':
                return <AboutPanel />;

            default:
                return null;
        }
    };

    // ─── Site Users Panel ──────────────────────────────────────
    const renderSiteUsersPanel = () => {
        const filteredAll = (props.allSiteUsers || []).filter((u: any) =>
            (u.name || u.username || '').toLowerCase().includes(siteUserSearch.toLowerCase())
        );
        const filteredBlocked = (props.blockedUsers || []).filter((username: string) =>
            username.toLowerCase().includes(blockedUserSearch.toLowerCase())
        );

        return (
            <div className="space-y-3">
                <div className="flex rounded-lg overflow-hidden border" style={{ borderColor: 'var(--border-color)' }}>
                    {(['all', 'blocked'] as SiteUsersTab[]).map(tab => (
                        <button
                            key={tab}
                            onClick={() => { setSiteUsersTab(tab); setSiteUserSearch(''); setBlockedUserSearch(''); }}
                            className="flex-1 py-2.5 text-sm font-medium transition-colors"
                            style={{
                                backgroundColor: siteUsersTab === tab ? 'var(--accent-color)' : 'var(--bg-secondary)',
                                color: siteUsersTab === tab ? 'white' : 'var(--text-primary)'
                            }}
                        >
                            {tab === 'all' ? (
                                <span className="flex items-center justify-center gap-1.5"><Eye className="w-4 h-4" /> {t('View All')}</span>
                            ) : (
                                <span className="flex items-center justify-center gap-1.5"><Ban className="w-4 h-4" /> {t('Blocked')}</span>
                            )}
                        </button>
                    ))}
                </div>

                {/* Search bar */}
                <div className="relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4" style={{ color: 'var(--text-muted)' }} />
                    <input
                        type="text"
                        value={siteUsersTab === 'all' ? siteUserSearch : blockedUserSearch}
                        onChange={(e) => siteUsersTab === 'all' ? setSiteUserSearch(e.target.value) : setBlockedUserSearch(e.target.value)}
                        placeholder={t(siteUsersTab === 'all' ? 'Search users...' : 'Search blocked users...')}
                        className="w-full pl-10 pr-4 py-2.5 rounded-lg border text-sm outline-none focus:ring-2 focus:ring-blue-500"
                        style={{ backgroundColor: 'var(--bg-secondary)', borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
                    />
                </div>

                {siteUsersTab === 'all' ? (
                    <div className="space-y-2">
                        {filteredAll.length > 0
                            ? filteredAll.map((u: any) => (
                                <div key={u.name || u.username} className="flex items-center justify-between p-3 rounded-lg border cursor-pointer hover:opacity-90 transition" style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-primary)' }}
                                    onClick={() => { setViewingProfileUsername(u.name || u.username); setActivePanel('viewUserProfile'); }}>
                                    <div className="flex items-center gap-3">
                                        {u.avatar ? (
                                            <img src={u.avatar} alt={u.name || u.username} className="w-9 h-9 rounded-full object-cover" />
                                        ) : (
                                            <div className="w-9 h-9 rounded-full flex items-center justify-center text-sm font-medium" style={{ backgroundColor: 'var(--accent-color)', color: 'white' }}>
                                                {(u.name || u.username || '?').charAt(0).toUpperCase()}
                                            </div>
                                        )}
                                        <span className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>{u.name || u.username}</span>
                                    </div>
                                    <ChevronRight className="w-4 h-4" style={{ color: 'var(--text-muted)' }} />
                                </div>
                            ))
                            : (
                                <p className="text-sm text-center py-6" style={{ color: 'var(--text-muted)' }}>
                                    {siteUserSearch ? t('No users found') : t('No registered users found')}
                                </p>
                            )
                        }
                    </div>
                ) : (
                    <div className="space-y-2">
                        {filteredBlocked.length > 0
                            ? filteredBlocked.map((username: string) => (
                                <div key={username} className="flex items-center justify-between p-3 rounded-lg border" style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-primary)' }}>
                                    <div className="flex items-center gap-3">
                                        <div className="w-9 h-9 rounded-full flex items-center justify-center text-sm font-medium bg-red-100 text-red-600 dark:bg-red-900/30 dark:text-red-400">
                                            {username.charAt(0).toUpperCase()}
                                        </div>
                                        <span className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>{username}</span>
                                    </div>
                                    {props.onUnblockUser && (
                                        <button
                                            onClick={() => props.onUnblockUser!(username)}
                                            className="text-xs px-3 py-1.5 rounded-lg font-medium transition-colors bg-green-100 text-green-700 hover:bg-green-200 dark:bg-green-900/20 dark:text-green-400 dark:hover:bg-green-900/40"
                                        >
                                            {t('Unblock')}
                                        </button>
                                    )}
                                </div>
                            ))
                            : (
                                <p className="text-sm text-center py-6" style={{ color: 'var(--text-muted)' }}>
                                    {t(blockedUserSearch ? 'No blocked users found' : 'No blocked users')}
                                </p>
                            )
                        }
                    </div>
                )}
            </div>
        );
    };

    // ─── Friends Panel ─────────────────────────────────────────
    const renderFriendsPanel = () => {
        const friendsList = props.friends || [];
        const requestsList = props.friendRequests || [];

        return (
            <div className="space-y-3">
                {/* Tabs */}
                <div className="flex rounded-lg overflow-hidden border" style={{ borderColor: 'var(--border-color)' }}>
                    <button
                        onClick={() => setFriendsTab('list')}
                        className="flex-1 py-2.5 text-sm font-medium transition-colors"
                        style={{
                            backgroundColor: friendsTab === 'list' ? 'var(--accent-color)' : 'var(--bg-secondary)',
                            color: friendsTab === 'list' ? 'white' : 'var(--text-primary)',
                        }}
                    >
                        <span className="flex items-center justify-center gap-1.5">
                            <Users className="w-4 h-4" /> {t('My Friends')} {props.friends != null && `(${friendsList.length})`}
                        </span>
                    </button>
                    <button
                        onClick={() => setFriendsTab('requests')}
                        className="flex-1 py-2.5 text-sm font-medium transition-colors relative"
                        style={{
                            backgroundColor: friendsTab === 'requests' ? 'var(--accent-color)' : 'var(--bg-secondary)',
                            color: friendsTab === 'requests' ? 'white' : 'var(--text-primary)',
                        }}
                    >
                        <span className="flex items-center justify-center gap-1.5">
                            <Bell className="w-4 h-4" /> {t('Requests')}
                            {requestsList.length > 0 && (
                                <span className="px-1.5 py-0.5 text-[10px] font-bold rounded-full bg-red-500 text-white">{requestsList.length}</span>
                            )}
                        </span>
                    </button>
                </div>

                {friendsTab === 'list' ? (
                    <div className="space-y-2">
                        {props.friends == null ? (
                            <p className="py-6 text-center text-sm" style={{ color: 'var(--text-muted)' }}>{t('Loading friends...')}</p>
                        ) : friendsList.length > 0 ? (
                            friendsList.map((friend: any) => (
                                <div key={friend.username} className="flex items-center justify-between p-3 rounded-lg border" style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-primary)' }}>
                                    <div
                                        className="flex items-center gap-3 cursor-pointer"
                                        onClick={() => { setViewingProfileUsername(friend.username); setActivePanel('viewUserProfile'); }}
                                    >
                                        {friend.avatar ? (
                                            <img src={friend.avatar} alt={friend.username} className="w-10 h-10 rounded-full object-cover" />
                                        ) : (
                                            <div className="w-10 h-10 rounded-full flex items-center justify-center text-sm font-medium" style={{ backgroundColor: 'var(--accent-color)', color: 'white' }}>
                                                {friend.username.charAt(0).toUpperCase()}
                                            </div>
                                        )}
                                        <div>
                                            <span className="text-sm font-medium block" style={{ color: 'var(--text-primary)' }}>
                                                {friend.displayName || friend.username}
                                            </span>
                                            <span className="text-xs capitalize" style={{ color: friend.status === 'online' ? '#22c55e' : 'var(--text-muted)' }}>
                                                {t(friend.status || 'offline')}
                                            </span>
                                        </div>
                                    </div>
                                    <div className="flex items-center gap-1.5">
                                        {!props.isGuest && props.onStartDM && (
                                            <button
                                                onClick={() => handleStartDM(friend.username)}
                                                className="p-2 rounded-lg transition-colors hover:opacity-80"
                                                style={{ backgroundColor: 'var(--bg-secondary)' }}
                                                title={t('Send Message')}
                                            >
                                                <MessageCircle className="w-4 h-4" style={{ color: 'var(--accent-color)' }} />
                                            </button>
                                        )}
                                        {props.onRemoveFriend && (
                                            <button
                                                onClick={() => props.onRemoveFriend!(friend.username)}
                                                className="p-2 rounded-lg transition-colors hover:opacity-80 text-red-500"
                                                style={{ backgroundColor: 'var(--bg-secondary)' }}
                                                title={t('Remove Friend')}
                                            >
                                                <X className="w-4 h-4" />
                                            </button>
                                        )}
                                    </div>
                                </div>
                            ))
                        ) : (
                            <div className="flex flex-col items-center justify-center py-12 opacity-50">
                                <UserPlus className="w-16 h-16 mb-3" style={{ color: 'var(--text-muted)' }} />
                                <p className="text-base font-medium" style={{ color: 'var(--text-muted)' }}>{t('No friends yet')}</p>
                                <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>{t('Click on a user and send a friend request!')}</p>
                            </div>
                        )}
                    </div>
                ) : (
                    <div className="space-y-2">
                        {requestsList.length > 0 ? (
                            requestsList.map((req: any) => (
                                <div key={req._id} className="flex items-center justify-between p-3 rounded-lg border" style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-primary)' }}>
                                    <div
                                        className="flex items-center gap-3 cursor-pointer"
                                        onClick={() => { setViewingProfileUsername(req.from); setActivePanel('viewUserProfile'); }}
                                    >
                                        {req.fromUser?.avatar ? (
                                            <img src={req.fromUser.avatar} alt={req.from} className="w-10 h-10 rounded-full object-cover" />
                                        ) : (
                                            <div className="w-10 h-10 rounded-full flex items-center justify-center text-sm font-medium" style={{ backgroundColor: 'var(--accent-color)', color: 'white' }}>
                                                {req.from.charAt(0).toUpperCase()}
                                            </div>
                                        )}
                                        <div>
                                            <span className="text-sm font-medium block" style={{ color: 'var(--text-primary)' }}>
                                                {req.fromUser?.displayName || req.from}
                                            </span>
                                            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>{t('wants to be friends')}</span>
                                        </div>
                                    </div>
                                    <div className="flex items-center gap-1.5">
                                        {props.onRespondFriendRequest && (
                                            <>
                                                <button
                                                    onClick={() => props.onRespondFriendRequest!(req._id, 'accept')}
                                                    className="px-3 py-1.5 rounded-lg text-xs font-medium text-white transition-colors hover:opacity-90"
                                                    style={{ backgroundColor: '#22c55e' }}
                                                >
                                                    {t('Accept')}
                                                </button>
                                                <button
                                                    onClick={() => props.onRespondFriendRequest!(req._id, 'reject')}
                                                    className="px-3 py-1.5 rounded-lg text-xs font-medium transition-colors hover:opacity-90"
                                                    style={{ backgroundColor: 'var(--bg-secondary)', color: 'var(--text-muted)' }}
                                                >
                                                    {t('Decline')}
                                                </button>
                                            </>
                                        )}
                                    </div>
                                </div>
                            ))
                        ) : (
                            <div className="flex flex-col items-center justify-center py-12 opacity-50">
                                <Bell className="w-16 h-16 mb-3" style={{ color: 'var(--text-muted)' }} />
                                <p className="text-base font-medium" style={{ color: 'var(--text-muted)' }}>{t('No pending requests')}</p>
                            </div>
                        )}
                    </div>
                )}
            </div>
        );
    };

    // ─── Settings Panel ─────────────────────────────────────────
    const settingsItems: Array<{ key: SettingsTab; icon: React.ReactNode; label: string }> = [
        { key: 'account', icon: <User className="w-5 h-5" />, label: t('Account Settings') },
        { key: 'privacy', icon: <Lock className="w-5 h-5" />, label: t('Privacy') },
        { key: 'notifications', icon: <Bell className="w-5 h-5" />, label: t('Notifications') },
        { key: 'appearance', icon: <Palette className="w-5 h-5" />, label: t('Appearance') },
        { key: 'languageRegion', icon: <Globe className="w-5 h-5" />, label: t('Language & Region') },
    ];

    const renderSettingsPanel = () => {
        if (!settingsTab) {
            return (
                <div className="space-y-1">
                    {settingsItems.map(item => (
                        <button
                            key={item.key}
                            onClick={() => setSettingsTab(item.key)}
                            className="w-full flex items-center justify-between p-3.5 rounded-lg transition-colors hover:opacity-90"
                            style={{ backgroundColor: 'var(--bg-secondary)' }}
                        >
                            <div className="flex items-center gap-3">
                                <span style={{ color: 'var(--text-secondary)' }}>{item.icon}</span>
                                <span className="text-base font-medium" style={{ color: 'var(--text-primary)' }}>{item.label}</span>
                            </div>
                            <ChevronRight className="w-4 h-4" style={{ color: 'var(--text-muted)' }} />
                        </button>
                    ))}
                </div>
            );
        }

        return (
            <div className="space-y-4">
                <button
                    onClick={() => setSettingsTab(null)}
                    className="flex items-center gap-2 text-base font-medium transition-colors"
                    style={{ color: 'var(--accent-color)' }}
                >
                    <ChevronLeft className="w-4 h-4" /> {t('Back to Settings')}
                </button>

                {settingsTab === 'account' && (
                    <div className="space-y-3">
                        <h4 className="text-lg font-semibold" style={{ color: 'var(--text-primary)' }}>{t('Account Settings')}</h4>
                        <AccountSettings
                            isGuest={props.isGuest}
                            onUsernameChanged={props.onAccountUsernameChanged}
                            onDisplayNameChanged={(displayName) => {
                                props.onUpdateProfile?.({ displayName });
                                props.onAccountDisplayNameChanged?.(displayName);
                            }}
                        />
                    </div>
                )}

                {settingsTab === 'privacy' && (
                    <div className="space-y-3">
                        <h4 className="text-lg font-semibold" style={{ color: 'var(--text-primary)' }}>{t('Privacy')}</h4>
                        <PrivacySettings
                            isGuest={props.isGuest}
                            blockedUsers={props.blockedUsers}
                            onUnblockUser={props.onUnblockUser}
                        />
                    </div>
                )}

                {settingsTab === 'notifications' && (
                    <div className="space-y-3">
                        <h4 className="text-lg font-semibold" style={{ color: 'var(--text-primary)' }}>{t('Notification Preferences')}</h4>
                        <NotificationSettings
                            isGuest={props.isGuest}
                            onModeChange={props.onNotificationModeChange || (() => undefined)}
                        />
                    </div>
                )}

                {settingsTab === 'appearance' && (
                    <div className="space-y-4">
                        <h4 className="text-lg font-semibold" style={{ color: 'var(--text-primary)' }}>{t('Appearance')}</h4>
                        <div
                            className="flex items-center justify-between p-4 rounded-xl border"
                            style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-secondary)' }}
                        >
                            <div className="flex items-center gap-3">
                                {darkMode ? <Moon className="w-5 h-5 text-indigo-400" /> : <Sun className="w-5 h-5 text-yellow-500" />}
                                <div>
                                    <span className="text-base font-medium" style={{ color: 'var(--text-primary)' }}>
                                        {darkMode ? t('Dark Mode') : t('Light Mode')}
                                    </span>
                                    <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                                        {darkMode ? 'Easy on the eyes' : 'Bright and clean'}
                                    </p>
                                </div>
                            </div>
                            <button
                                type="button" role="switch" aria-checked={darkMode} aria-label={t('Dark Mode')}
                                onClick={toggleDarkMode}
                                className={`relative inline-flex h-7 w-14 items-center rounded-full transition-colors focus:outline-none ${darkMode ? 'bg-indigo-500' : 'bg-gray-300'}`}
                            >
                                <span
                                    className={`inline-block h-5 w-5 rounded-full bg-white shadow-md transform transition-transform ${darkMode ? 'translate-x-8' : 'translate-x-1'}`}
                                />
                            </button>
                        </div>
                    </div>
                )}

                {settingsTab === 'languageRegion' && (
                    <div className="space-y-3">
                        <h4 className="text-lg font-semibold" style={{ color: 'var(--text-primary)' }}>{t('Language & Region')}</h4>
                        <LanguageRegionSettings isGuest={props.isGuest} />
                    </div>
                )}
            </div>
        );
    };

    // ─── Media & Files Panel ─────────────────────────────────────
    const renderMediaFilesPanel = () => {
        const mediaMessages = props.messages.filter(
            (m) => m.messageType === 'file' || m.messageType === 'image' || m.messageType === 'voice'
        );
        return (
            <div className="space-y-3">
                {mediaMessages.length > 0 ? (
                    mediaMessages.map((m, i) => (
                        <div key={m._id || i} className="p-3 rounded-lg border" style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-primary)' }}>
                            <div className="flex items-center gap-3">
                                <FileText className="w-5 h-5 shrink-0" style={{ color: 'var(--accent-color)' }} />
                                <div className="min-w-0 flex-1">
                                    <p className="text-sm font-medium truncate" style={{ color: 'var(--text-primary)' }}>
                                        {m.fileData?.originalName || m.fileData?.filename || t('Media file')}
                                    </p>
                                    <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                                        {t('Shared by')} {m.sender}
                                    </p>
                                </div>
                            </div>
                        </div>
                    ))
                ) : (
                    <div className="flex flex-col items-center justify-center py-12 opacity-50">
                        <FileText className="w-16 h-16 mb-3" style={{ color: 'var(--text-muted)' }} />
                        <p className="text-base font-medium" style={{ color: 'var(--text-muted)' }}>{t('No media or files shared yet')}</p>
                    </div>
                )}
            </div>
        );
    };

    // ─── Pinned Messages Panel ──────────────────────────────────
    const renderPinnedPanel = () => (
        <div className="space-y-3">
            {props.pinnedMessages.length > 0 ? (
                props.pinnedMessages.map((m, i) => (
                    <div key={m._id || i} className="p-3 rounded-lg border" style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-primary)' }}>
                        <div className="flex items-start gap-2">
                            <Pin className="w-4 h-4 mt-0.5 shrink-0 text-yellow-500" />
                            <div className="min-w-0 flex-1">
                                <p className="text-xs font-semibold mb-1" style={{ color: 'var(--accent-color)' }}>{m.sender}</p>
                                <p className="text-sm" style={{ color: 'var(--text-primary)' }}>{m.message}</p>
                            </div>
                        </div>
                    </div>
                ))
            ) : (
                <div className="flex flex-col items-center justify-center py-12 opacity-50">
                    <Pin className="w-16 h-16 mb-3" style={{ color: 'var(--text-muted)' }} />
                    <p className="text-base font-medium" style={{ color: 'var(--text-muted)' }}>{t('No pinned messages')}</p>
                </div>
            )}
        </div>
    );

    // ─── Render ─────────────────────────────────────────────────
    const panelTitle = activePanel
        ? (activePanel === 'viewUserProfile' ? viewingProfileUsername + "'s Profile" : menuItems.find(m => m.panel === activePanel)?.label || '')
        : '';

    return (
        <div ref={drawer} tabIndex={-1} className={`orbit-screen flex ${activePanel === 'viewUserProfile' ? 'z-[95]' : 'z-50'}`} role="dialog" aria-modal="true" aria-label="Main menu">
            {/* Backdrop */}
            <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={props.onClose} />

            {/* Drawer */}
            <div
                className="orbit-drawer relative w-full sm:max-w-[440px] h-full shadow-2xl flex flex-col"
                style={{ backgroundColor: 'var(--bg-primary)' }}
            >
                {/* Header */}
                <div
                    className="p-2 sm:p-3 flex gap-2 items-center justify-between shrink-0"
                    style={{ borderBottom: '1px solid var(--border-color)', backgroundColor: 'var(--bg-secondary)' }}
                >
                    {activePanel ? (
                        <button
                            onClick={() => { setActivePanel(null); setSettingsTab(null); }}
                            className="flex min-w-0 min-h-11 items-center gap-2 text-left text-base font-semibold transition-colors"
                            style={{ color: 'var(--text-primary)' }}
                            aria-label="Go back"
                        >
                            <ChevronLeft className="w-5 h-5" />
                            <span className="truncate">{panelTitle}</span>
                        </button>
                    ) : (
                        <div className="flex min-w-0 items-center gap-3">
                            {props.avatar ? (
                                <img src={props.avatar} alt={props.username} className="w-10 h-10 rounded-full object-cover border-2" style={{ borderColor: 'var(--accent-color)' }} />
                            ) : (
                                <div className="w-10 h-10 rounded-full flex items-center justify-center text-white font-semibold bg-gradient-to-br from-blue-500 to-purple-600">
                                    {props.username.charAt(0).toUpperCase()}
                                </div>
                            )}
                            <div className="min-w-0">
                                <p className="font-semibold text-base truncate" style={{ color: 'var(--text-primary)' }}>
                                    {props.displayName || props.username}
                                </p>
                                <p className="text-xs capitalize" style={{ color: 'var(--text-muted)' }}>
                                    {props.status || 'Online'}
                                </p>
                            </div>
                        </div>
                    )}
                    <button
                        onClick={props.onClose}
                        className="grid size-11 shrink-0 place-items-center rounded-lg transition-colors hover-bg-menu"
                        style={{ color: 'var(--text-muted)' }}
                        aria-label="Close menu"
                    >
                        <X className="w-5 h-5" />
                    </button>
                </div>

                {/* Content */}
                <div data-panel-content className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-2 sm:p-4">
                    {activePanel ? (
                        renderPanel()
                    ) : (
                        <nav aria-label={t('Main menu')} className="space-y-1">
                            {filteredMenuItems.map((item) => (
                                <div key={item.panel || item.label}>
                                    <button
                                        onClick={() => {
                                            if (item.action) {
                                                item.action();
                                                props.onClose();
                                            } else if (item.panel) {
                                                setActivePanel(item.panel);
                                            }
                                        }}
                                        className={`w-full flex items-center justify-between px-4 py-3.5 rounded-xl transition-all duration-150 group ${item.danger ? 'hover:bg-red-500/10' : 'hover-bg-secondary'}`}
                                        style={{ backgroundColor: 'transparent' }}
                                    >
                                        <div className="flex items-center gap-3">
                                            <span
                                                className="transition-colors"
                                                style={{ color: item.danger ? '#ef4444' : 'var(--text-secondary)' }}
                                            >
                                                {item.icon}
                                            </span>
                                            <span
                                                className="text-base font-medium"
                                                style={{ color: item.danger ? '#ef4444' : 'var(--text-primary)' }}
                                            >
                                                {item.label}
                                            </span>
                                        </div>
                                        <div className="flex items-center gap-2">
                                            {item.count !== undefined && (
                                                <span className="min-w-[1.25rem] text-center text-sm" style={{ color: 'var(--text-secondary)' }}>
                                                    {item.count}
                                                </span>
                                            )}
                                            {item.badge && item.badge > 0 && (
                                                <span className="px-2 py-0.5 text-xs font-bold rounded-full bg-red-500 text-white min-w-[20px] text-center">
                                                    {item.badge > 99 ? '99+' : item.badge}
                                                </span>
                                            )}
                                            {item.panel && (
                                                <ChevronRight className="w-4 h-4 opacity-75 group-hover:opacity-100 transition-opacity" style={{ color: 'var(--text-muted)' }} />
                                            )}
                                        </div>
                                    </button>
                                    {item.dividerAfter && (
                                        <div className="my-2 border-t" style={{ borderColor: 'var(--border-color)' }} />
                                    )}
                                </div>
                            ))}
                        </nav>
                    )}
                </div>
            </div>
        </div>
    );
}



type PendingAppeal = {
    banType: 'room' | 'platform'; roomName?: string; banLogId?: string; banReason?: string;
    canReview: boolean; blocked?: string; expiresAt?: string; stale?: boolean;
    _id: string; username: string; bannedBy: string; reason: string; createdAt: string };

function BanAppeals() {
    const [items, setItems] = useState<PendingAppeal[]>([]);
    const [busy, setBusy] = useState(true);
    const [error, setError] = useState('');
    const load = async () => {
        setError('');
        setBusy(true);
        try { setItems(await appealRequest('?status=pending')); }
        catch (e) { setError(e instanceof Error ? e.message : 'Unable to load appeals.'); }
        finally { setBusy(false); }
    };
    useEffect(() => { void load(); }, []);

    const decide = async (item: PendingAppeal, decision: 'approved' | 'rejected') => {
        const action = decision === 'approved' ? 'Approve and unban' : 'Reject appeal for';
        const adminNote = window.prompt(action + ' @' + item.username + (item.roomName ? ' in ' + item.roomName : ' on the platform') + '? Optional message visible to the applicant.');
        if (adminNote === null) return;
        if (adminNote.length > 2000) return setError('Use up to 2,000 characters.');
        setBusy(true);
        setError('');
        try {
            await appealRequest('/' + encodeURIComponent(item._id) + '/review', 'PATCH', { decision, adminNote });
            setItems(previous => previous.filter(row => row._id !== item._id));
        } catch (e) { setError(e instanceof Error ? e.message : 'Unable to review this appeal.'); }
        finally { setBusy(false); }
    };

    return <section className="space-y-4 p-4 text-sm">
        <button type="button" className="underline" disabled={busy} onClick={load}>{busy ? 'Please wait…' : 'Refresh pending appeals'}</button>
        {error && <p role="alert" className="break-words text-red-500">{error}</p>}
        {!busy && !error && !items.length && <p>No pending appeals.</p>}
        {items.map(item => <article className="space-y-3 rounded-xl border p-4" key={item._id}>
            <strong>{item.banType === 'room' ? 'Room · ' + item.roomName : 'Platform'} · @{item.username}</strong>
            <p className="break-all text-xs">Ban record {item.banLogId || 'unavailable'}</p>
            {item.banReason && <p className="break-words">Ban reason — {item.banReason}</p>}
            {item.expiresAt && <p>Expires {new Date(item.expiresAt).toLocaleString()}</p>}
            <p className="text-xs">Banned by {item.bannedBy} · Appealed {new Date(item.createdAt).toLocaleDateString()}</p>
            <p className="whitespace-pre-wrap break-words">{item.reason}</p>
            {item.canReview ? <div className="flex flex-wrap gap-3">
                <button type="button" disabled={busy} className="rounded-lg bg-blue-600 px-3 py-2 text-white" onClick={() => decide(item, 'approved')}>Approve and unban</button>
                <button type="button" disabled={busy} className="rounded-lg border px-3 py-2" onClick={() => decide(item, 'rejected')}>Reject</button>
            </div> : <p role="status">{item.blocked}</p>}
        </article>)}
    </section>;
}
