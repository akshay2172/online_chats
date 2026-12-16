import { useEffect, useState } from 'react';
import socket from '../../utils/socket';
import { notifyBadgesChanged, type BadgeInfo } from '../../utils/badge-api';
import AchievementsSection from './AchievementsSection';

interface ToastBadge extends BadgeInfo {
  recipientUsername?: string;
}

export function AchievementUnlockedToast() {
  const [badges, setBadges] = useState<ToastBadge[]>([]);

  useEffect(() => {
    const onUnlocked = (badge: ToastBadge) => {
      if (!badge?.code) return;
      setBadges(previous => previous.some(b => b.code === badge.code && b.roomId === badge.roomId)
        ? previous
        : [...previous, badge]);
      notifyBadgesChanged();
      window.dispatchEvent(new Event('notificationCreated'));
      window.setTimeout(() => {
        setBadges(previous => previous.filter(b => !(b.code === badge.code && b.roomId === badge.roomId)));
      }, 8000);
    };
    const onRevoked = () => {
      notifyBadgesChanged();
      window.dispatchEvent(new Event('notificationCreated'));
    };
    const onProfileUpdated = (payload: any) => {
      if (payload?.updates?.badgesChanged || payload?.updates?.featuredBadges) {
        notifyBadgesChanged();
      }
    };
    const onRealtimeRefresh = () => notifyBadgesChanged();

    socket.on('badgeUnlocked', onUnlocked);
    socket.on('badgeRevoked', onRevoked);
    socket.on('badgeProfileUpdated', onProfileUpdated);
    socket.on('userProfileUpdated', onProfileUpdated);
    socket.on('notificationCreated', onRealtimeRefresh);
    return () => {
      socket.off('badgeUnlocked', onUnlocked);
      socket.off('badgeRevoked', onRevoked);
      socket.off('badgeProfileUpdated', onProfileUpdated);
      socket.off('userProfileUpdated', onProfileUpdated);
      socket.off('notificationCreated', onRealtimeRefresh);
    };
  }, []);

  if (!badges.length) return null;

  return (
    <div className="pointer-events-none fixed right-4 top-4 z-[250] flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2" role="status" aria-live="polite">
      {badges.map((badge, index) => (
        <div
          key={`${badge.code}-${badge.roomId || 'global'}-${index}`}
          className="pointer-events-auto rounded-xl border p-3 shadow-2xl"
          style={{ backgroundColor: 'var(--bg-primary)', borderColor: 'var(--border-color)' }}
          data-testid="badge-unlocked-toast"
        >
          <div className="flex items-start gap-3">
            <span className="text-3xl">{badge.icon}</span>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--accent-color)' }}>
                Achievement Unlocked!
              </p>
              <p className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>{badge.name}</p>
              <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>{badge.description}</p>
              {badge.roomName && (
                <p className="mt-0.5 text-[10px]" style={{ color: 'var(--text-muted)' }}>Room: {badge.roomName}</p>
              )}
            </div>
            <button
              type="button"
              aria-label="Dismiss achievement notification"
              onClick={() => setBadges(previous => previous.filter((_, i) => i !== index))}
              className="text-xs"
              style={{ color: 'var(--text-muted)' }}
            >
              ✕
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

export function BadgeCollectionModal() {
  const [username, setUsername] = useState<string | null>(null);
  const [ownUsername, setOwnUsername] = useState('');

  useEffect(() => {
    const onOpen = (event: Event) => {
      const detail = (event as CustomEvent<{ username?: string }>).detail;
      if (detail?.username) setUsername(detail.username);
    };
    window.addEventListener('openBadgeCollection', onOpen);
    setOwnUsername(localStorage.getItem('username') || '');
    return () => window.removeEventListener('openBadgeCollection', onOpen);
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setUsername(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (!username) return null;
  return (
    <div
      className="fixed inset-0 z-[240] flex items-center justify-center bg-black/60 p-3"
      role="dialog"
      aria-modal="true"
      aria-label={`Badges for ${username}`}
      onClick={() => setUsername(null)}
    >
      <div
        className="max-h-[88vh] w-full max-w-2xl overflow-y-auto rounded-2xl border p-4 shadow-2xl"
        style={{ backgroundColor: 'var(--bg-primary)', borderColor: 'var(--border-color)' }}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mb-2 flex items-center justify-between">
          <div>
            <h2 className="text-lg font-bold" style={{ color: 'var(--text-primary)' }}>{username}&apos;s Badges</h2>
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Global and room achievements.</p>
          </div>
          <button
            type="button"
            onClick={() => setUsername(null)}
            className="rounded-lg border px-2.5 py-1 text-sm"
            style={{ borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
          >
            Close
          </button>
        </div>
        <AchievementsSection username={username} isOwnProfile={username === ownUsername} compact />
      </div>
    </div>
  );
}
