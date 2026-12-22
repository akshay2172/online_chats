// Platform owner identity.
//
// Preferred configuration: OWNER_USER_ID (the immutable database _id of the
// owner account). At startup the owner's username is read from that account so
// the existing username-based checks keep working and a new account can never
// claim ownership by registering the owner's username.
// OWNER_ID (username) is still supported as a fallback for older deployments.

let resolvedOwnerUsername: string | undefined;
let resolvedOwnerUserId: string | undefined;

export async function initPlatformOwner(userModel: any): Promise<void> {
  const ownerUserId = process.env.OWNER_USER_ID;
  if (!ownerUserId) return;
  try {
    const query = userModel.findById(ownerUserId).select('username');
    const owner = query && typeof query.lean === 'function'
      ? await query.lean().exec()
      : await query.exec();
    if (owner && owner.username) {
      resolvedOwnerUsername = owner.username;
      resolvedOwnerUserId = String(owner._id || ownerUserId);
      return;
    }
    console.warn('OWNER_USER_ID does not match a user account. Owner checks are disabled until it does.');
  } catch (error) {
    console.warn('Could not resolve the platform owner account from OWNER_USER_ID.');
  }
}

export function getOwnerUsername(): string | undefined {
  return resolvedOwnerUsername || process.env.OWNER_ID || undefined;
}

export function isOwnerUsername(username?: string | null): boolean {
  const owner = getOwnerUsername();
  return !!owner && typeof username === 'string' && username === owner;
}

export function isOwnerUserId(userId?: string | null): boolean {
  return !!resolvedOwnerUserId && !!userId && String(userId) === resolvedOwnerUserId;
}

export function resetResolvedOwnerForTests(): void {
  resolvedOwnerUsername = undefined;
  resolvedOwnerUserId = undefined;
}
