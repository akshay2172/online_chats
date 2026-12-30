import { useOverlay } from '../utils/useOverlay';
// frontend/components/RoomManager.tsx - ENHANCED WITH FULL ROOM MANAGEMENT
import { useState, useEffect, useRef } from 'react';
import {
  Lock,
  Globe,
  Plus,
  X,
  Users,
  Settings,
  Trash2,
  LogOut,
  UserPlus,
  Shield,
  Crown,
  UserCheck,
  Search,
  ChevronDown,
  ChevronUp,
  MessageSquare,
  Link2,
  Eye,
  EyeOff,
  Ban,
  UserX,
  Clock,
  AlertTriangle,
  Palette,
  Pencil,
  Upload,
} from 'lucide-react';
import { useDarkMode, useLanguageRegion } from '../pages/_app';
import { resolveMediaUrl } from '../utils/media-url';

interface Room {
  id: string;
  name: string;
  displayName?: string;
  description?: string;
  isPrivate: boolean;
  type: 'public' | 'private' | 'direct';
  members: string[];
  moderators: string[];
  owner?: string;
  isSystemRoom?: boolean;
  memberCount: number;
  createdAt?: string;
  avatar?: string;
}

interface RoomBan {
  _id: string;
  roomName: string;
  username: string;
  bannedBy: string;
  reason?: string;
  banType: 'temporary' | 'permanent';
  expiresAt?: string;
  createdAt: string;
}

interface Props {
  rooms: Room[];
  currentRoom?: string;
  onRoomAppearance?: () => void;
  currentUser?: string;
  userRole?: 'owner' | 'admin' | 'global_mod' | 'moderator' | 'member';
  onCreateRoom: (roomData: { name: string; description: string; type: 'public' | 'private' }) => Promise<void>;
  onJoinRoom: (roomId: string) => void;
  onLeaveRoom: (roomId: string) => void;
  onDeleteRoom: (roomId: string) => void;
  onCreateInvite?: (roomName: string) => Promise<string | null>;
  onUpdateRoom?: (roomId: string, updates: { displayName?: string; description?: string; avatar?: string }) => Promise<void>;
  onAddMember?: (roomId: string, username: string) => void;
  onRemoveMember?: (roomId: string, username: string) => void;
  onPromoteMember?: (roomId: string, username: string, role: 'moderator' | 'admin') => void;
  onSwitchRoom: (roomId: string) => void;
  onUnbanUser?: (room: string, username: string) => void;
  onGetRoomBans?: (room: string) => void;
  isGuest?: boolean;
  roomCountInfo?: { created: number; limit: number };
  roomBans?: RoomBan[];
}

export default function RoomManager({
  rooms,
  currentRoom,
  onRoomAppearance,
  currentUser,
  userRole = 'member',
  onCreateRoom,
  onJoinRoom,
  onLeaveRoom,
  onDeleteRoom,
  onCreateInvite,
  onUpdateRoom,
  onAddMember,
  onRemoveMember,
  onPromoteMember,
  onSwitchRoom,
  onUnbanUser,
  onGetRoomBans,
  isGuest = false,
  roomCountInfo,
  roomBans = [],
}: Props) {
  const [showCreate, setShowCreate] = useState(false);
  const [showBanManager, setShowBanManager] = useState<string | null>(null);
  const [deleteConfirmRoom, setDeleteConfirmRoom] = useState<Room | null>(null);
  const [editingRoom, setEditingRoom] = useState<Room | null>(null);
  const [editName, setEditName] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editAvatar, setEditAvatar] = useState('');
  const [isUploadingAvatar, setIsUploadingAvatar] = useState(false);
  const avatarFileInputRef = useRef<HTMLInputElement>(null);
  const API_BASE_URL = (
    process.env.NEXT_PUBLIC_API_URL ||
    process.env.NEXT_PUBLIC_SOCKET_URL ||
    'http://localhost:3001'
  ).replace(/\/+$/, '');
  const [editError, setEditError] = useState('');
  const [isSavingRoom, setIsSavingRoom] = useState(false);
  const [isDeletingRoom, setIsDeletingRoom] = useState(false);
  const [roomName, setRoomName] = useState('');
  const [roomDescription, setRoomDescription] = useState('');
  const [roomType, setRoomType] = useState<'public' | 'private'>('public');
  const [isCreating, setIsCreating] = useState(false);
  const [createError, setCreateError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const { darkMode } = useDarkMode();
  const { formatDate, t } = useLanguageRegion();
  const createDialog = useOverlay<HTMLDivElement>(showCreate, () => { if (!isCreating) setShowCreate(false); });
  const editDialog = useOverlay<HTMLDivElement>(!!editingRoom, () => { if (!isSavingRoom && !isUploadingAvatar) setEditingRoom(null); });
  const deleteDialog = useOverlay<HTMLDivElement>(!!deleteConfirmRoom, () => { if (!isDeletingRoom) setDeleteConfirmRoom(null); });

  const isLimitReached = roomCountInfo && roomCountInfo.created >= roomCountInfo.limit;
  const isRoomNameValid = /^[a-zA-Z0-9\s_-]{3,50}$/.test(roomName.trim());

  const handleCreate = async () => {
    if (!isRoomNameValid) {
      setCreateError(t('Room names must be 3-50 characters and use only letters, numbers, spaces, hyphens, or underscores.'));
      return;
    }
    if (isLimitReached || isCreating) return;

    setIsCreating(true);
    setCreateError('');
    try {
      await onCreateRoom({
        name: roomName.trim(),
        description: roomDescription.trim(),
        type: roomType,
      });
      setShowCreate(false);
      setRoomName('');
      setRoomDescription('');
      setRoomType('public');
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : t('Failed to create room. Please try again.'));
    } finally {
      setIsCreating(false);
    }
  };

  const handleDeleteRoom = () => {
    if (!deleteConfirmRoom || isDeletingRoom) return;
    if (window.prompt(`Type "${deleteConfirmRoom.name}" to delete this room for everyone.`) !== deleteConfirmRoom.name) return;
    setIsDeletingRoom(true);
    onDeleteRoom(deleteConfirmRoom.id);
    setDeleteConfirmRoom(null);
    setIsDeletingRoom(false);
  };

  const openEditRoom = (room: Room) => {
    setEditingRoom(room);
    setEditName(room.displayName || room.name);
    setEditDescription(room.description || '');
    setEditAvatar(room.avatar || '');
    setEditError('');
  };

  const handleRoomAvatarUpload = async (file: File) => {
    if (!file.type.startsWith('image/')) {
      setEditError(t('Please choose an image file.'));
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setEditError(t('Image must be smaller than 5MB.'));
      return;
    }
    setIsUploadingAvatar(true);
    setEditError('');
    try {
      const formData = new FormData();
      formData.append('file', file);
      const token = typeof window !== 'undefined' ? localStorage.getItem('accessToken') : null;
      const response = await fetch(`${API_BASE_URL}/api/upload`, {
        method: 'POST',
        body: formData,
        credentials: 'include',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!response.ok) throw new Error(t('Upload failed. Please try again.'));
      const data = await response.json();
      if (!data?.url) throw new Error(t('Upload failed. Please try again.'));
      setEditAvatar(data.url);
    } catch (error) {
      setEditError(error instanceof Error ? error.message : t('Upload failed. Please try again.'));
    } finally {
      setIsUploadingAvatar(false);
      if (avatarFileInputRef.current) avatarFileInputRef.current.value = '';
    }
  };

  const handleUpdateRoom = async () => {
    if (!editingRoom || !onUpdateRoom || isSavingRoom) return;
    if (!/^[a-zA-Z0-9\s_-]{3,50}$/.test(editName.trim())) {
      setEditError(t('Room names must be 3-50 characters and use only letters, numbers, spaces, hyphens, or underscores.'));
      return;
    }

    setIsSavingRoom(true);
    setEditError('');
    try {
      await onUpdateRoom(editingRoom.id, {
        displayName: editName.trim(),
        description: editDescription.trim(),
        avatar: editAvatar.trim(),
      });
      setEditingRoom(null);
    } catch (error) {
      setEditError(error instanceof Error ? error.message : t('Failed to update room. Please try again.'));
    } finally {
      setIsSavingRoom(false);
    }
  };

  const canDeleteRoom = (room: Room) => {
    if (!currentUser || isGuest) return false;
    if (room.isSystemRoom || /^general$/i.test(room.name)) return false;
    return userRole === 'owner' || room.owner === currentUser;
  };

  const canEditRoom = (room: Room) => {
    if (!currentUser || isGuest || !onUpdateRoom) return false;
    if (room.isSystemRoom || /^general$/i.test(room.name)) return userRole === 'admin' || userRole === 'owner';
    return canManageRoom(room);
  };

  const canManageRoom = (room: Room) => {
    if (!currentUser || isGuest) return false;
    if (userRole === 'owner') return true;
    if (room.owner === currentUser) return true;
    const isMember = room.members?.includes(currentUser);
    const hasRoomAdminRole = room.moderators?.includes(currentUser);
    const isPlatformStaff = userRole === 'admin' || userRole === 'global_mod';
    return !!isMember && (hasRoomAdminRole || isPlatformStaff);
  };

  const filteredRooms = rooms.filter(room =>
    (room.displayName || room.name).toLowerCase().includes(searchQuery.toLowerCase()) ||
    room.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
    room.description?.toLowerCase().includes(searchQuery.toLowerCase())
  );

  // Keep ownership, membership, and discoverability as separate categories:
  // a public room the user already joined belongs in Joined Rooms, not twice.
  const isSystemRoom = (room: Room) => !!room.isSystemRoom || /^general$/i.test(room.name);
  const defaultRooms = filteredRooms.filter(isSystemRoom);
  const myRooms = filteredRooms.filter(r => !isSystemRoom(r) && currentUser && r.owner === currentUser);
  const joinedRooms = filteredRooms.filter(
    r => !isSystemRoom(r) && currentUser && r.owner !== currentUser && r.members?.includes(currentUser),
  );
  const publicRooms = filteredRooms.filter(
    r => !isSystemRoom(r) && r.type === 'public' && r.owner !== currentUser && !r.members?.includes(currentUser || ''),
  );

  const getRoomTypeIcon = (type: string) => {
    switch (type) {
      case 'private': return <Lock className="w-4 h-4" style={{ opacity: 0.7 }} />;
      default: return <Globe className="w-4 h-4" style={{ opacity: 0.7 }} />;
    }
  };

  const getRoomTypeBadge = (type: string) => {
    switch (type) {
      case 'private': return '🔒 Private';
      default: return null;
    }
  };

  const renderRoomCard = (room: Room, showJoin = false) => (
    <div
      key={room.id}
      className={`p-3 rounded-lg border cursor-pointer transition-all ${currentRoom === room.name ? 'ring-2' : ''}`}
      style={{
        backgroundColor: currentRoom === room.name ? 'var(--accent-color)' : 'var(--bg-secondary)',
        borderColor: currentRoom === room.name ? 'var(--accent-color)' : 'var(--border-color)',
        color: currentRoom === room.name ? 'white' : 'var(--text-primary)'
      }}
      onClick={() => onSwitchRoom(room.name)}
    >
      <div className="flex items-center justify-between">
        <div className="flex items-center space-x-2">
          {room.avatar
            ? <img src={resolveMediaUrl(room.avatar)} alt="" className="h-5 w-5 rounded object-cover" />
            : getRoomTypeIcon(room.type)}
          <span className="font-medium">{room.displayName || room.name}</span>
          {room.type !== 'public' && (
            <span className="text-xs px-1.5 py-0.5 rounded" style={{
              backgroundColor: currentRoom === room.name ? 'rgba(255,255,255,0.2)' : 'var(--bg-tertiary)',
              fontSize: '0.65rem'
            }}>
              🔒
            </span>
          )}
        </div>
        <div className="flex items-center space-x-2">
          {showJoin ? (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onJoinRoom(room.name);
              }}
              className="px-3 py-1 text-sm rounded-lg transition-colors"
              style={{ backgroundColor: 'var(--accent-color)', color: 'white' }}
            >
              {t('Join')}
            </button>
          ) : (
            <>
              <span className="text-xs opacity-70">
                {room.memberCount !== undefined 
                  ? room.memberCount 
                  : (room.members?.length || 0)}
              </span>
              <Users className="w-3 h-3 opacity-70" />
              {canEditRoom(room) && (
                <button
                  type="button"
                  onClick={event => { event.stopPropagation(); openEditRoom(room); }}
                  className="rounded p-1 transition-opacity hover:opacity-80"
                  title={t('Edit room')}
                  aria-label={`${t('Edit room')} ${room.displayName || room.name}`}
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
              )}
              {canManageRoom(room) && (
                <>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      if (showBanManager === room.name) {
                        setShowBanManager(null);
                      } else {
                        setShowBanManager(room.name);
                        onGetRoomBans?.(room.name);
                      }
                    }}
                    className="p-1 rounded hover:opacity-80 transition-opacity"
                    title={t('Manage bans')}
                  >
                    <Shield className="w-3 h-3 opacity-70" />
                  </button>
                  {room.type === 'private' && onCreateInvite && (
                    <button
                      onClick={async (e) => {
                        e.stopPropagation();
                        const link = await onCreateInvite(room.name);
                        if (link) {
                          await navigator.clipboard?.writeText(link);
                          alert(t('Invite link copied to clipboard.'));
                        }
                      }}
                      className="p-1 rounded hover:opacity-80 transition-opacity"
                      title={t('Copy private room invite link')}
                    >
                      <Link2 className="w-3 h-3 opacity-70" />
                    </button>
                  )}
                  {!isSystemRoom(room) && canDeleteRoom(room) && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setDeleteConfirmRoom(room);
                      }}
                      className="p-1 rounded hover:opacity-80 transition-opacity text-red-500"
                      title={t('Delete room')}
                      aria-label={t('Delete room')}
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </>
              )}
            </>
          )}
        </div>
      </div>
      {room.description && (
        <p className="text-sm mt-1 opacity-70 line-clamp-1">{room.description}</p>
      )}

      {/* Ban Management Panel (inline) */}
      {showBanManager === room.name && canManageRoom(room) && (
        <div
          className="mt-2 pt-2 border-t space-y-2"
          style={{ borderColor: 'rgba(255,255,255,0.1)' }}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold flex items-center gap-1">
              <Ban className="w-3 h-3" /> {t('Banned Users')}
            </span>
            <button
              onClick={() => setShowBanManager(null)}
              className="p-0.5 rounded hover:opacity-80"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
          {roomBans.length === 0 ? (
            <p className="text-xs opacity-60">{t('No active bans')}</p>
          ) : (
            <div className="space-y-1 max-h-32 overflow-y-auto">
              {roomBans.map((ban) => (
                <div
                  key={ban._id}
                  className="flex items-center justify-between text-xs p-1.5 rounded"
                  style={{ backgroundColor: 'rgba(0,0,0,0.15)' }}
                >
                  <div>
                    <span className="font-medium">{ban.username}</span>
                    {ban.reason && <span className="opacity-60 ml-1">— {ban.reason}</span>}
                    {ban.banType === 'temporary' && ban.expiresAt && (
                      <span className="ml-1 flex items-center gap-0.5 opacity-60 inline-flex">
                        <Clock className="w-2.5 h-2.5" />
                        {formatDate(ban.expiresAt)}
                      </span>
                    )}
                  </div>
                  <button
                    onClick={() => onUnbanUser?.(room.name, ban.username)}
                    className="px-2 py-0.5 rounded text-xs transition-colors"
                    style={{ backgroundColor: 'var(--accent-color)', color: 'white' }}
                  >
                    {t('Unban')}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );

  const renderRoomSection = (title: string, roomList: Room[], showJoin = false) => {
    if (roomList.length === 0) return null;

    return (
      <div>
        <h4
          className="text-xs font-semibold uppercase tracking-wider mb-2"
          style={{ color: 'var(--text-muted)' }}
        >
          {t(title)} — {roomList.length}
        </h4>
        <div className="space-y-2">
          {roomList.map(room => renderRoomCard(room, showJoin))}
        </div>
      </div>
    );
  };

  return (
    <div
      className="h-full flex flex-col"
      style={{ backgroundColor: 'var(--bg-primary)' }}
    >
      {/* Header */}
      <div
        className="p-4 border-b flex items-center justify-between"
        style={{ borderColor: 'var(--border-color)' }}
      >
        <div className="flex items-center space-x-2">
          <MessageSquare className="w-5 h-5" style={{ color: 'var(--accent-color)' }} />
          <h3
            className="text-lg font-bold"
            style={{ color: 'var(--text-primary)' }}
          >
            {t('Rooms')}
          </h3>
        </div>
        {!isGuest && (
          <button
            onClick={() => {
              setCreateError('');
              setShowCreate(true);
            }}
            disabled={!!isLimitReached}
            className="p-2 rounded-lg transition-colors flex items-center space-x-1 disabled:opacity-50 disabled:cursor-not-allowed"
            style={{
              backgroundColor: isLimitReached ? 'var(--bg-tertiary)' : 'var(--accent-color)',
              color: 'white'
            }}
            title={isLimitReached ? `${t('Room limit reached')} (${roomCountInfo?.created}/${roomCountInfo?.limit})` : t('Create a new room')}
          >
            <Plus className="w-4 h-4" />
            <span className="text-sm hidden sm:inline">{t('Create')}</span>
          </button>
        )}
      </div>

      {/* Search */}
      <div className="p-4">
        <div
          className="flex items-center space-x-2 px-3 py-2 rounded-lg border"
          style={{
            backgroundColor: 'var(--bg-secondary)',
            borderColor: 'var(--border-color)'
          }}
        >
          <Search className="w-4 h-4" style={{ color: 'var(--text-muted)' }} />
          <input
            type="text"
            placeholder={t('Search rooms...')}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="flex-1 bg-transparent outline-none text-sm"
            style={{ color: 'var(--text-primary)' }}
          />
        </div>
      </div>

      {onRoomAppearance && (
        <button type="button" onClick={onRoomAppearance}
          className="mx-4 mb-3 flex items-center gap-3 rounded-xl p-3 text-sm font-medium"
          style={{ backgroundColor: 'var(--bg-secondary)', color: 'var(--text-primary)' }}>
          <Palette size={18} /> Chat Appearance
          <span className="ml-auto truncate text-xs opacity-75">{currentRoom}</span>
        </button>
      )}
      {/* Room List */}
      <div className="flex-1 overflow-y-auto px-1 sm:px-3 pb-4 space-y-4">
        {renderRoomSection('Default Rooms', defaultRooms)}
        {renderRoomSection('My Rooms', myRooms)}
        {renderRoomSection('Joined Rooms', joinedRooms)}
        {renderRoomSection('Public Rooms', publicRooms, true)}

        {filteredRooms.length === 0 && (
          <div className="text-center text-gray-500 dark:text-gray-400 py-8">
            {t('No rooms found matching')} "{searchQuery}"
          </div>
        )}
      </div>

      {deleteConfirmRoom && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50" ref={deleteDialog} role="dialog" aria-modal="true" aria-label={t('Delete this room?')}>
          <div className="orbit-dialog overflow-y-auto overscroll-contain rounded-xl shadow-xl p-4 sm:p-6 max-w-sm w-full" style={{ backgroundColor: 'var(--bg-primary)', border: '1px solid var(--border-color)' }} onClick={(e) => e.stopPropagation()}>
            <h3 className="text-lg font-bold mb-2" style={{ color: 'var(--text-primary)' }}>{t('Delete this room?')}</h3>
            <p className="text-sm mb-5" style={{ color: 'var(--text-secondary)' }}>
              {t('This will delete')} "{deleteConfirmRoom.name}" {t('for everyone. This cannot be undone.')}
            </p>
            <div className="flex gap-2">
              <button onClick={handleDeleteRoom} disabled={isDeletingRoom} className="flex-1 py-2 rounded-lg text-white disabled:opacity-50" style={{ backgroundColor: '#dc2626' }}>
                {t('Delete')}
              </button>
              <button data-initial-focus onClick={() => setDeleteConfirmRoom(null)} disabled={isDeletingRoom} className="flex-1 py-2 rounded-lg" style={{ backgroundColor: 'var(--bg-tertiary)', color: 'var(--text-primary)' }}>
                {t('Cancel')}
              </button>
            </div>
          </div>
        </div>
      )}

      {editingRoom && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" ref={editDialog} aria-labelledby="edit-room-title">
          <div className="orbit-dialog overflow-y-auto overscroll-contain w-full max-w-md rounded-xl p-4 sm:p-6 shadow-xl" style={{ backgroundColor: 'var(--bg-primary)', border: '1px solid var(--border-color)' }} onClick={event => event.stopPropagation()}>
            <div className="mb-4 flex items-center justify-between">
              <h3 id="edit-room-title" className="text-xl font-bold" style={{ color: 'var(--text-primary)' }}>{t('Edit room')}</h3>
              <button type="button" aria-label={t('Close')} onClick={() => setEditingRoom(null)} disabled={isSavingRoom} className="rounded p-2"><X className="h-5 w-5" style={{ color: 'var(--text-muted)' }} /></button>
            </div>
            <div className="space-y-4">
              <label className="block text-sm font-medium" style={{ color: 'var(--text-secondary)' }}>
                {t('Room Name')}
                <input value={editName} maxLength={50} onChange={event => setEditName(event.target.value)} className="mt-1 w-full rounded-lg border p-3 outline-none" style={{ backgroundColor: 'var(--bg-secondary)', borderColor: 'var(--border-color)', color: 'var(--text-primary)' }} />
              </label>
              <label className="block text-sm font-medium" style={{ color: 'var(--text-secondary)' }}>
                {t('Description')}
                <textarea value={editDescription} maxLength={500} onChange={event => setEditDescription(event.target.value)} rows={3} className="mt-1 w-full resize-none rounded-lg border p-3 outline-none" style={{ backgroundColor: 'var(--bg-secondary)', borderColor: 'var(--border-color)', color: 'var(--text-primary)' }} />
              </label>
              <div className="block text-sm font-medium" style={{ color: 'var(--text-secondary)' }}>
                {t('Room logo')}
                <div className="mt-1 flex items-center gap-3">
                  {editAvatar ? (
                    <img src={resolveMediaUrl(editAvatar)} alt="" className="h-12 w-12 rounded-lg object-cover border" style={{ borderColor: 'var(--border-color)' }} />
                  ) : (
                    <div className="h-12 w-12 rounded-lg border flex items-center justify-center" style={{ backgroundColor: 'var(--bg-secondary)', borderColor: 'var(--border-color)', color: 'var(--text-muted)' }}>
                      <Upload className="h-5 w-5" />
                    </div>
                  )}
                  <input
                    ref={avatarFileInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={event => {
                      const file = event.target.files?.[0];
                      if (file) void handleRoomAvatarUpload(file);
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => avatarFileInputRef.current?.click()}
                    disabled={isUploadingAvatar}
                    className="px-3 py-2 rounded-lg border text-sm font-medium disabled:opacity-50"
                    style={{ backgroundColor: 'var(--bg-secondary)', borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
                  >
                    {isUploadingAvatar ? t('Uploading...') : t('Upload image')}
                  </button>
                  {editAvatar && (
                    <button
                      type="button"
                      onClick={() => setEditAvatar('')}
                      disabled={isUploadingAvatar}
                      className="px-3 py-2 rounded-lg border text-sm font-medium disabled:opacity-50"
                      style={{ backgroundColor: 'var(--bg-secondary)', borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
                    >
                      {t('Remove')}
                    </button>
                  )}
                </div>
              </div>
              {editError && <p role="alert" className="text-sm text-red-500">{editError}</p>}
              <div className="flex gap-2">
                <button type="button" onClick={() => void handleUpdateRoom()} disabled={isSavingRoom || isUploadingAvatar} className="flex-1 rounded-lg py-2 font-semibold text-white disabled:opacity-50" style={{ backgroundColor: 'var(--accent-color)' }}>{isSavingRoom ? t('Saving...') : isUploadingAvatar ? t('Uploading...') : t('Save Changes')}</button>
                <button type="button" onClick={() => setEditingRoom(null)} disabled={isSavingRoom} className="flex-1 rounded-lg py-2" style={{ backgroundColor: 'var(--bg-tertiary)', color: 'var(--text-primary)' }}>{t('Cancel')}</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Create Room Modal */}
      {showCreate && (
        <div
          className="orbit-screen z-50 flex items-center justify-center p-4 bg-black/50"
          ref={createDialog} role="dialog" aria-modal="true" aria-label={t('Create New Room')}
          onClick={() => {
            if (!isCreating) setShowCreate(false);
          }}
        >
          <div
            className="orbit-dialog overflow-y-auto overscroll-contain rounded-xl shadow-xl p-4 sm:p-6 max-w-md w-full"
            style={{
              backgroundColor: 'var(--bg-primary)',
              border: '1px solid var(--border-color)'
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <h3
                className="text-xl font-bold"
                style={{ color: 'var(--text-primary)' }}
              >
                {t('Create New Room')}
              </h3>
              <button
                aria-label={t('Close')} onClick={() => setShowCreate(false)}
                disabled={isCreating}
                className="p-1 rounded transition-colors hover-bg-secondary"
              >
                <X className="w-5 h-5" style={{ color: 'var(--text-muted)' }} />
              </button>
            </div>

            {/* Room Creation Limit Info */}
            {roomCountInfo && (
              <div
                className="flex items-center space-x-2 p-2 rounded-lg mb-4 text-sm"
                style={{
                  backgroundColor: isLimitReached ? 'rgba(239,68,68,0.1)' : 'rgba(59,130,246,0.1)',
                  color: isLimitReached ? '#ef4444' : 'var(--accent-color)',
                  border: `1px solid ${isLimitReached ? 'rgba(239,68,68,0.2)' : 'rgba(59,130,246,0.2)'}`
                }}
              >
                {isLimitReached ? (
                  <AlertTriangle className="w-4 h-4 flex-shrink-0" />
                ) : (
                  <MessageSquare className="w-4 h-4 flex-shrink-0" />
                )}
                <span>
                  {isLimitReached
                    ? `You've exceeded your current plan limit (${roomCountInfo.created}/${roomCountInfo.limit} rooms). Existing rooms are kept.`
                    : `${roomCountInfo.created}/${roomCountInfo.limit} rooms created`
                  }
                </span>
              </div>
            )}

            <div className="space-y-4">
              <div>
                <label
                  className="block text-sm font-medium mb-1"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {t('Room Name')} *
                </label>
                <input
                  value={roomName}
                  maxLength={50}
                  onChange={(e) => {
                    setRoomName(e.target.value);
                    setCreateError('');
                  }}
                  disabled={isCreating}
                  placeholder={t('e.g., General Chat')}
                  className="w-full p-3 rounded-lg border outline-none focus:ring-2 focus:ring-blue-500 transition-all"
                  style={{
                    backgroundColor: 'var(--bg-secondary)',
                    borderColor: 'var(--border-color)',
                    color: 'var(--text-primary)'
                  }}
                />
                <p className="mt-1 text-xs" style={{ color: 'var(--text-muted)' }}>
                  {t('3-50 characters; letters, numbers, spaces, hyphens, and underscores.')}
                </p>
              </div>

              <div>
                <label
                  className="block text-sm font-medium mb-1"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {t('Description')}
                </label>
                <textarea
                  value={roomDescription}
                  maxLength={500}
                  onChange={(e) => setRoomDescription(e.target.value)}
                  disabled={isCreating}
                  placeholder={t("What's this room about?")}
                  rows={2}
                  className="w-full p-3 rounded-lg border outline-none focus:ring-2 focus:ring-blue-500 transition-all resize-none"
                  style={{
                    backgroundColor: 'var(--bg-secondary)',
                    borderColor: 'var(--border-color)',
                    color: 'var(--text-primary)'
                  }}
                />
              </div>

              <div>
                <label
                  className="block text-sm font-medium mb-2"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {t('Room Type')}
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {(['public', 'private'] as const).map((type) => {
                    const icons = { public: Globe, private: Lock };
                    const labels = { public: t('Public'), private: t('Private') };
                    const descriptions = {
                      public: t('Anyone can find & join'),
                      private: t('Join via link only')
                    };
                    const Icon = icons[type];
                    return (
                      <button
                        key={type}
                        onClick={() => {
                          if (isCreating) return;
                          setRoomType(type);
                        }}
                        disabled={isCreating}
                        className={`p-3 rounded-lg border flex flex-col items-center space-y-1 transition-all ${roomType === type ? 'ring-2 ring-blue-500' : ''}`}
                        style={{
                          backgroundColor: roomType === type ? 'var(--accent-color)' : 'var(--bg-secondary)',
                          borderColor: roomType === type ? 'var(--accent-color)' : 'var(--border-color)',
                          color: roomType === type ? 'white' : 'var(--text-primary)'
                        }}
                      >
                        <Icon className="w-4 h-4" />
                        <span className="text-sm font-medium">{labels[type]}</span>
                        <span className="text-xs opacity-70 text-center leading-tight">{descriptions[type]}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {createError && (
                <p className="text-sm text-red-500" role="alert">
                  {createError}
                </p>
              )}

              <div className="flex gap-2 pt-2">
                <button
                  onClick={handleCreate}
                  disabled={!isRoomNameValid || !!isLimitReached || isCreating}
                  className="flex-1 py-2 rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                  style={{
                    backgroundColor: 'var(--accent-color)',
                    color: 'white'
                  }}
                >
                  {isCreating ? t('Creating...') : t('Create Room')}
                </button>
                <button
                  onClick={() => setShowCreate(false)}
                  disabled={isCreating}
                  className="flex-1 py-2 rounded-lg transition-colors"
                  style={{
                    backgroundColor: 'var(--bg-tertiary)',
                    color: 'var(--text-primary)'
                  }}
                >
                  {t('Cancel')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
