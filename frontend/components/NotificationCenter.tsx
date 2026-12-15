// frontend/components/NotificationCenter.tsx
// Based on Product Decisions:
// - Types: Mentions + Room Invites + System Alerts
// - Persistence: MongoDB (survives page reloads)
// - UI: Dropdown panel
import { useState, useEffect, useRef } from 'react';
import {
  Bell,
  X,
  Check,
  CheckCheck,
  Trash2,
  AtSign,
  Mail,
  Shield,
  AlertCircle,
  UserX,
  Crown,
  MessageSquare,
  UserPlus,
  UserCheck,
  Ban
} from 'lucide-react';
import { useDarkMode, useLanguageRegion } from '../pages/_app';

interface Notification {
  _id: string;
  type: 'mention' | 'room_invite' | 'kicked' | 'banned' | 'unbanned' | 'muted' | 'unmuted' | 'promoted' | 'system_error' | 'friend_request' | 'friend_accepted' | 'dm_received' | 'platform_banned' | 'platform_suspended' | 'platform_warning' | 'platform_unbanned' | 'platform_unsuspended' | 'report_resolved' | 'problem_report_update';
  title: string;
  message: string;
  data?: any;
  isRead: boolean;
  createdAt: string;
  actionUrl?: string;
}

interface Props {
  username: string;
  onNotificationClick?: (notification: Notification) => void;
  onUnreadCountChange?: (count: number) => void;
  inline?: boolean; // Render directly into Sidebar without dropdown wrapper
}

const getNotificationIcon = (type: Notification['type']) => {
  switch (type) {
    case 'mention':
      return <AtSign className="w-5 h-5 text-blue-500" />;
    case 'room_invite':
      return <Mail className="w-5 h-5 text-green-500" />;
    case 'kicked':
      return <UserX className="w-5 h-5 text-orange-500" />;
    case 'banned':
    case 'platform_banned':
      return <Ban className="w-5 h-5 text-red-500" />;
    case 'platform_suspended':
      return <Shield className="w-5 h-5 text-orange-500" />;
    case 'platform_warning':
      return <AlertCircle className="w-5 h-5 text-orange-400" />;
    case 'report_resolved':
      return <UserCheck className="w-5 h-5 text-green-500" />;
    case 'problem_report_update':
      return <AlertCircle className="w-5 h-5 text-blue-500" />;
    case 'platform_unbanned':
    case 'platform_unsuspended':
      return <Shield className="w-5 h-5 text-green-500" />;
    case 'unbanned':
    case 'unmuted':
      return <Shield className="w-5 h-5 text-green-500" />;
    case 'muted':
      return <AlertCircle className="w-5 h-5 text-orange-400" />;
    case 'promoted':
      return <Crown className="w-5 h-5 text-yellow-500" />;
    case 'system_error':
      return <AlertCircle className="w-5 h-5 text-red-500" />;
    case 'friend_request':
      return <UserPlus className="w-5 h-5 text-blue-400" />;
    case 'friend_accepted':
      return <UserCheck className="w-5 h-5 text-green-500" />;
    case 'dm_received':
      return <MessageSquare className="w-5 h-5 text-indigo-500" />;
    default:
      return <Bell className="w-5 h-5 text-gray-500" />;
  }
};

export default function NotificationCenter({
  username,
  onNotificationClick,
  onUnreadCountChange,
  inline = false,
}: Props) {
  const { formatTimeAgo, t } = useLanguageRegion();
  const [isOpen, setIsOpen] = useState(false);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const hasLoadedRef = useRef(false);
  const unreadCountRef = useRef(0);
  const isMarkingAllAsReadRef = useRef(false);
  const { darkMode } = useDarkMode();

  const apiUrl = (
    process.env.NEXT_PUBLIC_API_URL ||
    process.env.NEXT_PUBLIC_SOCKET_URL ||
    'http://localhost:3001'
  ).replace(/\/+$/, '');
  const updateUnreadCount = (count: number) => {
    const nextCount = Math.max(0, count);
    unreadCountRef.current = nextCount;
    setUnreadCount(nextCount);
    onUnreadCountChange?.(nextCount);
  };

  // Fetch notifications
  const fetchNotifications = async () => {
    if (!hasLoadedRef.current) setIsLoading(true);
    try {
      const response = await fetch(`${apiUrl}/api/notifications/${encodeURIComponent(username)}`, {
        credentials: 'include',
        cache: 'no-store',
      });
      if (!response.ok) throw new Error(`Notification request failed (${response.status})`);
      const data = await response.json();
      if (!Array.isArray(data.notifications)) throw new Error('Invalid notification response');
      setNotifications(data.notifications);
      updateUnreadCount(Number(data.unreadCount) || 0);
      setErrorMessage('');
    } catch (error) {
      console.error('Failed to fetch notifications:', error);
      setErrorMessage('Could not load notifications. Please sign in and try again.');
    } finally {
      hasLoadedRef.current = true;
      setIsLoading(false);
    }
  };

  // Load notifications on mount and when username changes
  useEffect(() => {
    if (username) {
      hasLoadedRef.current = false;
      fetchNotifications();

      // Poll for new notifications every 30 seconds
      const interval = setInterval(fetchNotifications, 30000);
      const onNotificationCreated = () => {
        void fetchNotifications();
      };
      window.addEventListener('notificationCreated', onNotificationCreated);
      return () => {
        clearInterval(interval);
        window.removeEventListener('notificationCreated', onNotificationCreated);
      };
    }
    setNotifications([]);
    updateUnreadCount(0);
    hasLoadedRef.current = false;
  }, [username]);

  // Mark notification as read
  const markAsRead = async (notificationId: string) => {
    try {
      const wasUnread = notifications.some(notification => notification._id === notificationId && !notification.isRead);
      const response = await fetch(`${apiUrl}/api/notifications/${notificationId}/read`, {
        method: 'POST',
        credentials: 'include',
      });
      if (!response.ok) throw new Error(`Mark notification read failed (${response.status})`);
      setNotifications(prev => prev.map(n => n._id === notificationId ? { ...n, isRead: true } : n));
      if (wasUnread) updateUnreadCount(unreadCountRef.current - 1);
      setErrorMessage('');
    } catch (error) {
      console.error('Failed to mark as read:', error);
      setErrorMessage('Could not update this notification. Please try again.');
    }
  };

  // Mark all as read
  const markAllAsRead = async () => {
    if (unreadCountRef.current === 0 || isMarkingAllAsReadRef.current) return;
    isMarkingAllAsReadRef.current = true;
    try {
      const response = await fetch(`${apiUrl}/api/notifications/${encodeURIComponent(username)}/read-all`, {
        method: 'POST',
        credentials: 'include',
      });
      if (!response.ok) throw new Error(`Mark all notifications read failed (${response.status})`);
      setNotifications(prev => prev.map(n => ({ ...n, isRead: true })));
      updateUnreadCount(0);
      setErrorMessage('');
    } catch (error) {
      console.error('Failed to mark all as read:', error);
      setErrorMessage('Could not update notifications. Please try again.');
    } finally {
      isMarkingAllAsReadRef.current = false;
    }
  };

  // Delete notification
  const deleteNotification = async (notificationId: string) => {
    try {
      const wasUnread = notifications.some(notification => notification._id === notificationId && !notification.isRead);
      const response = await fetch(`${apiUrl}/api/notifications/${notificationId}`, {
        method: 'DELETE',
        credentials: 'include',
      });
      if (!response.ok) throw new Error(`Delete notification failed (${response.status})`);
      setNotifications(prev => prev.filter(n => n._id !== notificationId));
      if (wasUnread) updateUnreadCount(unreadCountRef.current - 1);
      setErrorMessage('');
    } catch (error) {
      console.error('Failed to delete notification:', error);
      setErrorMessage('Could not delete this notification. Please try again.');
    }
  };

  // Handle notification click
  const handleNotificationClick = async (notification: Notification) => {
    await markAsRead(notification._id);

    if (onNotificationClick) {
      onNotificationClick(notification);
    }

    // Navigate to action URL if available
    if (notification.actionUrl) {
      window.location.href = notification.actionUrl;
    }

    setIsOpen(false);
  };

  // Shared notification panel content (used in both inline and dropdown modes)
  const notificationPanel = (
    <div
      className="rounded-lg shadow-2xl border overflow-hidden"
      style={{
        backgroundColor: 'var(--bg-primary)',
        borderColor: 'var(--border-color)'
      }}
    >
      {/* Header */}
      <div
        className="p-4 border-b flex items-center justify-between sticky top-0 z-10"
        style={{
          backgroundColor: 'var(--bg-primary)',
          borderColor: 'var(--border-color)'
        }}
      >
        <div className="flex items-center gap-2">
          <Bell className="w-5 h-5" style={{ color: 'var(--accent-color)' }} />
          <h3 className="font-bold" style={{ color: 'var(--text-primary)' }}>
            {t('Notifications')}
          </h3>
          {unreadCount > 0 && (
            <span
              className="px-2 py-0.5 text-xs rounded-full"
              style={{
                backgroundColor: 'var(--accent-color)',
                color: 'white'
              }}
            >
              {unreadCount}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          {unreadCount > 0 && (
            <button
              onClick={markAllAsRead}
              className="p-1.5 rounded-lg transition-colors hover-bg-secondary"
              title={t('Mark all as read')}
            >
              <CheckCheck className="w-4 h-4" style={{ color: 'var(--text-muted)' }} />
            </button>
          )}

          {/* Only show close button in dropdown mode */}
          {!inline && (
            <button
              onClick={() => setIsOpen(false)}
              className="p-1.5 rounded-lg transition-colors hover-bg-secondary"
            >
              <X className="w-4 h-4" style={{ color: 'var(--text-muted)' }} />
            </button>
          )}
        </div>
      </div>

      {/* Notifications List */}
      <div
        className="overflow-y-auto max-h-[400px]"
        onScroll={(event) => {
          const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
          if (scrollHeight - scrollTop - clientHeight <= 8) {
            void markAllAsRead();
          }
        }}
      >
        {errorMessage && (
          <p role="alert" className="px-4 pt-3 text-sm text-red-500">
            {errorMessage}
          </p>
        )}
        {isLoading ? (
          <div className="p-8 text-center" style={{ color: 'var(--text-muted)' }}>
            {t('Loading...')}
          </div>
        ) : errorMessage && notifications.length === 0 ? (
          <div className="p-8 text-center" style={{ color: 'var(--text-muted)' }}>
            {t('Notifications are temporarily unavailable.')}
          </div>
        ) : notifications.length === 0 ? (
          <div className="p-8 text-center">
            <Bell className="w-12 h-12 mx-auto mb-3 opacity-30" style={{ color: 'var(--text-muted)' }} />
            <p style={{ color: 'var(--text-muted)' }}>{t('No notifications')}</p>
            <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>
              {t("You're all caught up!")}
            </p>
          </div>
        ) : (
          <div className="divide-y" style={{ borderColor: 'var(--border-color)' }}>
            {notifications.map(notification => (
              <div
                key={notification._id}
                className="group relative"
              >
                  <button
                    onClick={() => handleNotificationClick(notification)}
                    className={`w-full p-4 text-left transition-colors hover-bg-tertiary ${notification.isRead ? '' : 'bg-secondary'}`}
                    style={{
                      backgroundColor: notification.isRead ? 'transparent' : 'var(--bg-secondary)',
                    }}
                  >
                  <div className="flex gap-3">
                    {/* Icon */}
                    <div className="shrink-0">
                      {getNotificationIcon(notification.type)}
                    </div>

                    {/* Content */}
                    <div className="flex-1 min-w-0">
                      <p className="font-medium text-sm" style={{ color: 'var(--text-primary)' }}>
                        {notification.title}
                      </p>
                      <p className="text-sm mt-1 line-clamp-2" style={{ color: 'var(--text-secondary)' }}>
                        {notification.message}
                      </p>
                      <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>
                        {formatTimeAgo(notification.createdAt)}
                      </p>
                    </div>

                    {/* Unread Indicator */}
                    {!notification.isRead && (
                      <div
                        className="shrink-0 w-2 h-2 rounded-full mt-2"
                        style={{ backgroundColor: 'var(--accent-color)' }}
                      />
                    )}
                  </div>
                </button>

                {/* Delete Button (on hover) */}
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      deleteNotification(notification._id);
                    }}
                    className="absolute top-2 right-2 p-1.5 rounded-lg opacity-0 group-hover:opacity-100 transition-all hover:bg-red-500/10"
                    style={{
                      backgroundColor: 'var(--bg-primary)',
                    }}
                  >
                  <Trash2 className="w-3.5 h-3.5 text-red-500" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );

  // Inline mode: render the panel directly (e.g. embedded in Sidebar)
  if (inline) return notificationPanel;

  // Default mode: bell button + dropdown
  return (
    <div className="relative">
      {/* Bell Icon Button */}
        <button
          onClick={() => setIsOpen(!isOpen)}
          className={`relative p-2 rounded-lg transition-colors ${isOpen ? '' : 'hover-bg-secondary'}`}
          style={{
            backgroundColor: isOpen ? 'var(--bg-secondary)' : 'transparent',
          }}
        >
        <Bell className="w-5 h-5" style={{ color: 'var(--text-primary)' }} />

        {/* Unread Badge */}
        {unreadCount > 0 && (
          <span
            className="absolute -top-1 -right-1 w-5 h-5 rounded-full text-xs flex items-center justify-center font-bold"
            style={{
              backgroundColor: 'var(--accent-color)',
              color: 'white'
            }}
          >
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {/* Dropdown Panel */}
      {isOpen && (
        <>
          {/* Backdrop */}
          <div
            className="fixed inset-0 z-40"
            onClick={() => setIsOpen(false)}
          />

          {/* Positioned panel */}
          <div className="absolute right-0 mt-2 w-96 max-h-[500px] z-50">
            {notificationPanel}
          </div>
        </>
      )}
    </div>
  );
}