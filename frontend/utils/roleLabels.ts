export type RoleBadge = {
  key: string;
  label: string;
  scope: 'platform' | 'room' | 'member';
};

export type EffectiveGlobalRole = 'owner' | 'admin' | 'global_mod' | 'user';

/** Platform Owner identity wins over stale database or room-list role values. */
export function resolveEffectiveGlobalRole(...roles: Array<string | undefined>): EffectiveGlobalRole {
  if (roles.includes('owner')) return 'owner';
  const validRole = roles.find(role => role === 'admin' || role === 'global_mod');
  return validRole === 'admin' || validRole === 'global_mod' ? validRole : 'user';
}

export function canModerateProfileTarget(
  targetGlobalRole: string | undefined,
  isSelf: boolean,
  actorWeight: number,
  targetWeight: number,
): boolean {
  return targetGlobalRole !== 'owner' && !isSelf && actorWeight > 0 && actorWeight > targetWeight;
}

/** Returns platform and room roles independently so neither hides the other. */
export function getUserRoleBadges(globalRole?: string, roomRole?: string): RoleBadge[] {
  const badges: RoleBadge[] = [];

  if (globalRole === 'owner') badges.push({ key: 'platform-owner', label: 'Platform Owner', scope: 'platform' });
  else if (globalRole === 'admin') badges.push({ key: 'global-admin', label: 'Global Admin', scope: 'platform' });
  else if (globalRole === 'global_mod') badges.push({ key: 'global-moderator', label: 'Global Moderator', scope: 'platform' });

  if (roomRole === 'owner') badges.push({ key: 'room-admin', label: 'Room Admin', scope: 'room' });
  else if (roomRole === 'moderator') badges.push({ key: 'room-moderator', label: 'Room Moderator', scope: 'room' });
  else if (roomRole === 'member' || (!roomRole && (!globalRole || globalRole === 'user'))) {
    badges.push({ key: 'member', label: 'Member', scope: 'member' });
  }

  return badges;
}
