export type RoleBadge = {
  key: string;
  label: string;
  scope: 'platform' | 'room' | 'member';
};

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
