export function getInviteLink(code: string): string {
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || window.location.origin;
  return `${appUrl.replace(/\/+$/, '')}/invite/${encodeURIComponent(code)}`;
}

export function isLocalInviteLink(link: string): boolean {
  const hostname = new URL(link).hostname;
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
}
