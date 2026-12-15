// Single source of truth for About and What's New.
// The version is injected at build time from frontend/package.json (see next.config.js).
export const APP_INFO = {
  name: 'Online Hangout',
  version: process.env.NEXT_PUBLIC_APP_VERSION || '1.0.0',
  buildTime: process.env.NEXT_PUBLIC_BUILD_TIME || '',
  description:
    'A real-time chat application built with Next.js and NestJS. Join public and private rooms, send direct messages, share files, and stay connected with friends.',
  developer: 'Online Hangout development team',
  repositoryUrl: 'https://github.com/akshay2172/online_chats',
  supportUrl: 'https://github.com/akshay2172/online_chats/issues',
  copyrightHolder: 'Online Hangout',
};

export interface ChangelogEntry {
  version: string;
  date: string;
  changes: string[];
}

// Add new entries at the top. Keep dates in YYYY-MM-DD and describe changes that
// were actually shipped in this repository.
export const CHANGELOG: ChangelogEntry[] = [
  {
    version: '1.0.0',
    date: '2026-12-15',
    changes: [
      'New Help / FAQ center with search, categories, and expandable answers.',
      'New Report a Problem form with screenshots, diagnostic details, and a dedicated My Problem Reports history.',
      'New Problem Reports Management panel for platform administrators with status tracking, internal notes, public responses, duplicate links, and audit history.',
      'New Terms/Privacy/Community Guidelines and About pages with a What\'s New changelog.',
    ],
  },
  {
    version: '1.0.0',
    date: '2026-12-01',
    changes: [
      'Message reporting from room and direct-message menus. Message complaints now appear in My Complaints and in Moderation Reports.',
      'Advanced message search with filters and jump-to-message links on desktop and mobile.',
      'Improved mobile search navigation with restored filters and results when using Back.',
    ],
  },
  {
    version: '1.0.0',
    date: '2026-11-20',
    changes: [
      'Platform moderation reports, banned and suspended user management, and moderation logs.',
      'Profile reporting and the My Complaints history.',
      'Rooms, direct messages, replies, forwards, message editing, pinning, and reactions.',
    ],
  },
];
