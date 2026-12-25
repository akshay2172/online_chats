function banScope(record) {
  if (!record) return 'platform';
  if (record.recordKind === 'platform') return 'platform';
  if (record.roomName && record.roomName !== 'PLATFORM') return 'room';
  return 'platform';
}

function isGuestPlatformBan(record) {
  return banScope(record) === 'platform' && record?.targetType === 'guest' && !!record.targetId;
}

function bannedUserUnbanPath(record, isBanned = true) {
  if (!isBanned) {
    return `/suspended-users/${encodeURIComponent(record.username)}/unsuspend`;
  }
  if (banScope(record) === 'room') {
    return `/room-bans/${encodeURIComponent(record.roomName)}/${encodeURIComponent(record.username)}/unban`;
  }
  if (isGuestPlatformBan(record)) {
    return `/banned-users/guests/${encodeURIComponent(record.targetId)}/unban`;
  }
  return `/banned-users/${encodeURIComponent(record.username)}/unban`;
}

module.exports = { banScope, isGuestPlatformBan, bannedUserUnbanPath };
