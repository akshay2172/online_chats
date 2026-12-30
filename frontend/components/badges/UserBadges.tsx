import { useState } from 'react';
import type { BadgeInfo, BadgeProfile } from '../../utils/badge-api';

interface Props {
  profile?: BadgeProfile | null;
  displayLimit?: number;
  onViewAll?: () => void;
  showRoomBadges?: boolean;
  className?: string;
}

export default function UserBadges({
  profile,
  displayLimit = 3,
  onViewAll,
  showRoomBadges = true,
  className = '',
}: Props) {
  const [activeCode, setActiveCode] = useState<string | null>(null);
  if (!profile) return null;

  const featured = profile.featuredBadges || [];
  const shownFeatured = featured.slice(0, displayLimit);
  const roomBadges = showRoomBadges ? (profile.roomBadges || []) : [];
  const shownRoom = roomBadges.slice(0, 2);
  const overflow = Math.max(0, featured.length - shownFeatured.length) + Math.max(0, roomBadges.length - shownRoom.length);
  const items: Array<{ badge: BadgeInfo; room: boolean }> = [
    ...shownFeatured.map(badge => ({ badge, room: false })),
    ...shownRoom.map(badge => ({ badge, room: true })),
  ];
  if (!items.length) return null;

  return (
    <span
      className={`inline-flex items-center gap-0.5 align-middle ${className}`}
      data-badge-strip={profile.username}
      onClick={(event) => event.stopPropagation()}
    >
      {items.map(({ badge, room }) => (
        <span key={`${room ? 'room' : 'global'}-${badge.code}-${room ? badge.roomName || '' : ''}`} className="relative inline-flex">
          <button
            type="button"
            title={`${badge.icon} ${badge.name}${room && badge.roomName ? ` (${badge.roomName})` : ''} — ${badge.description}`}
            aria-label={`${badge.name}${room && badge.roomName ? ` in ${badge.roomName}` : ''}: ${badge.description}`}
            data-testid={`badge-${badge.code}${room ? `-${badge.roomName || 'room'}` : ''}`}
            onClick={(event) => {
              event.stopPropagation();
              setActiveCode(previous => previous === `${badge.code}:${room}` ? null : `${badge.code}:${room}`);
            }}
            className="inline-flex h-5 min-w-[1.15rem] items-center justify-center rounded-full px-0.5 text-sm leading-none transition-transform hover:scale-110 focus:outline-none focus:ring-2 focus:ring-blue-400"
          >
            {badge.icon}
          </button>
          {activeCode === `${badge.code}:${room}` && (
            <span
              role="tooltip"
              className="absolute bottom-full left-1/2 z-[120] mb-1 w-52 -translate-x-1/2 rounded-lg border p-2 text-left text-[11px] shadow-xl"
              style={{ backgroundColor: 'var(--bg-primary)', borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
            >
              <strong className="block text-xs">{badge.icon} {badge.name}</strong>
              <span className="mt-0.5 block" style={{ color: 'var(--text-secondary)' }}>{badge.description}</span>
              <span className="mt-1 block text-[10px] capitalize" style={{ color: 'var(--text-muted)' }}>
                {room && badge.roomName ? `Room: ${badge.roomName}` : `Global${badge.rarity ? ` · ${badge.rarity}` : ''}`}
              </span>
            </span>
          )}
        </span>
      ))}
      {overflow > 0 && (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            if (onViewAll) return onViewAll();
            window.dispatchEvent(new CustomEvent('openBadgeCollection', { detail: { username: profile.username } }));
          }}
          className="rounded-full px-1 text-[10px] font-semibold leading-none transition-colors hover:underline"
          style={{ color: 'var(--text-secondary)' }}
          aria-label={`View all badges for ${profile.username}`}
          title={`View all badges for ${profile.username}`}
        >
          +{overflow}
        </button>
      )}
    </span>
  );
}
