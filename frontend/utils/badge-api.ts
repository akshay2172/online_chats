import { useEffect, useState } from 'react';

export interface BadgeInfo {
  code: string;
  name: string;
  description: string;
  icon: string;
  category: string;
  rarity: string;
  scope: 'global' | 'room';
  hint?: string;
  isSecret?: boolean;
  earnedAt?: string;
  awardedBy?: string;
  awardedByUsername?: string;
  reason?: string;
  roomId?: string | null;
  roomName?: string | null;
  isDisplayed?: boolean;
  progress?: { current: number; target: number; percent: number };
}

export interface BadgeProfile {
  username: string;
  featuredBadges: BadgeInfo[];
  totalFeatured: number;
  roomBadges: BadgeInfo[];
}

export interface AchievementsData {
  userId: string;
  username: string;
  featuredBadges: BadgeInfo[];
  featuredBadgeCodes: string[];
  earned: BadgeInfo[];
  inProgress: BadgeInfo[];
  locked: BadgeInfo[];
  categories: Array<{ category: string; earned: BadgeInfo[]; inProgress: BadgeInfo[]; locked: BadgeInfo[] }>;
  stats?: Record<string, any>;
}

export interface ChallengeInfo {
  code: string;
  name: string;
  icon: string;
  description: string;
  questions: Array<{ id: string; prompt: string; options: string[] }>;
}

export const API_BASE = (
  process.env.NEXT_PUBLIC_API_URL ||
  process.env.NEXT_PUBLIC_SOCKET_URL ||
  'http://localhost:3001'
).replace(/\/+$/, '');

function authHeaders(): Record<string, string> {
  if (typeof window === 'undefined') return {};
  const token = localStorage.getItem('accessToken');
  return token ? { Authorization: `Bearer ${token}` } : {};
}

const cache = new Map<string, { at: number; data: Record<string, BadgeProfile> }>();
const CACHE_TTL = 30_000;

export function invalidateBadgeCache(): void {
  cache.clear();
}

export function notifyBadgesChanged(): void {
  if (typeof window !== 'undefined') {
    invalidateBadgeCache();
    window.dispatchEvent(new CustomEvent('badgesChanged'));
  }
}

export async function fetchBadgeProfiles(
  usernames: string[],
  roomId?: string,
): Promise<Record<string, BadgeProfile>> {
  const names = Array.from(new Set(
    (usernames || []).filter(name => typeof name === 'string' && name && !name.startsWith('Guest_')),
  )).sort();
  if (!names.length) return {};
  const key = `${roomId || ''}:${names.join(',')}`;
  const cached = cache.get(key);
  if (cached && Date.now() - cached.at < CACHE_TTL) return cached.data;
  try {
    const params = new URLSearchParams({ usernames: names.slice(0, 100).join(',') });
    if (roomId) params.set('roomId', roomId);
    const response = await fetch(`${API_BASE}/api/badges/profiles?${params.toString()}`, {
      credentials: 'include',
      cache: 'no-store',
      headers: authHeaders(),
    });
    if (!response.ok) return cached?.data || {};
    const data = await response.json();
    const result = data && typeof data === 'object' ? data as Record<string, BadgeProfile> : {};
    cache.set(key, { at: Date.now(), data: result });
    return result;
  } catch {
    return cached?.data || {};
  }
}

export function useBadgeProfiles(usernames: string[], roomId?: string): Record<string, BadgeProfile> {
  const [profiles, setProfiles] = useState<Record<string, BadgeProfile>>({});
  const namesKey = Array.from(new Set((usernames || []).filter(Boolean))).sort().join(',');

  useEffect(() => {
    let active = true;
    const load = () => {
      if (!namesKey) {
        setProfiles({});
        return;
      }
      void fetchBadgeProfiles(namesKey.split(','), roomId).then(result => {
        if (active) setProfiles(result);
      });
    };
    const timer = window.setTimeout(load, 40);
    const onChanged = () => {
      invalidateBadgeCache();
      load();
    };
    window.addEventListener('badgesChanged', onChanged);
    return () => {
      active = false;
      window.clearTimeout(timer);
      window.removeEventListener('badgesChanged', onChanged);
    };
  }, [namesKey, roomId]);

  return profiles;
}

export async function fetchAchievements(username: string): Promise<AchievementsData> {
  const response = await fetch(`${API_BASE}/api/users/${encodeURIComponent(username)}/achievements`, {
    credentials: 'include',
    cache: 'no-store',
    headers: authHeaders(),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401) throw new Error('Please log in or sign up to view achievements.');
    throw new Error(data.message || 'Could not load achievements.');
  }
  return data as AchievementsData;
}

export async function updateFeaturedBadges(badgeCodes: string[]): Promise<any> {
  const response = await fetch(`${API_BASE}/api/users/me/featured-badges`, {
    method: 'PUT',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...authHeaders() },
    body: JSON.stringify({ badgeCodes }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || 'Could not update featured badges.');
  notifyBadgesChanged();
  return data;
}

export async function fetchChallenge(code: string): Promise<ChallengeInfo> {
  const response = await fetch(`${API_BASE}/api/badges/challenges/${encodeURIComponent(code)}`, {
    credentials: 'include',
    cache: 'no-store',
    headers: authHeaders(),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || 'Could not load challenge.');
  return data as ChallengeInfo;
}

export async function completeChallenge(code: string, answers: number[]): Promise<any> {
  const response = await fetch(`${API_BASE}/api/badges/challenges/${encodeURIComponent(code)}/complete`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...authHeaders() },
    body: JSON.stringify({ answers }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || 'Challenge answers are not correct.');
  notifyBadgesChanged();
  return data;
}
