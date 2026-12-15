// Maintainable content for Help / FAQ and Terms & Privacy Policy.
// Add, remove, or edit entries here without changing component code.

export interface FaqCategory {
  id: string;
  label: string;
}

export interface FaqItem {
  id: string;
  category: string;
  question: string;
  answer: string;
}

export const FAQ_CATEGORIES: FaqCategory[] = [
  { id: 'account', label: 'Account & Profile' },
  { id: 'friends', label: 'Friends & Friend Requests' },
  { id: 'direct-messages', label: 'Direct Messages' },
  { id: 'rooms', label: 'Rooms & Communities' },
  { id: 'messaging', label: 'Messaging Features' },
  { id: 'privacy', label: 'Privacy & Security' },
  { id: 'reporting', label: 'Reporting & Moderation' },
  { id: 'notifications', label: 'Notifications' },
  { id: 'troubleshooting', label: 'Troubleshooting' },
];

export const FAQ_ITEMS: FaqItem[] = [
  {
    id: 'account-username',
    category: 'account',
    question: 'How do I change my username?',
    answer:
      'Open the main menu and go to Settings > Account Settings. Enter your new username and confirm it with your current password. Your username must be 3 to 30 characters and can use letters, numbers, underscores, and hyphens.',
  },
  {
    id: 'account-picture',
    category: 'account',
    question: 'How do I update my profile picture?',
    answer:
      'Open the main menu and choose Profile. Click your avatar and pick a JPEG, PNG, GIF, or WebP image. You can also update your display name, bio, and cover photo from the same Profile panel.',
  },
  {
    id: 'account-settings',
    category: 'account',
    question: 'How do I manage my account settings?',
    answer:
      'Use the main menu. Settings contains Account Settings, Privacy, Notifications, Appearance (dark mode), and Language & Region. You can delete your account permanently from Account Settings after entering your password.',
  },
  {
    id: 'friends-send',
    category: 'friends',
    question: 'How do I send a friend request?',
    answer:
      'Open Site Users or view a user profile, then use the friend request option. The other user can accept or decline the request from Friends > Requests. Accepted friends appear in Friends > My Friends.',
  },
  {
    id: 'friends-remove',
    category: 'friends',
    question: 'How do I remove a friend?',
    answer:
      'Open the main menu, go to Friends, and click the remove button next to the friend you want to remove. They will no longer appear in your friends list.',
  },
  {
    id: 'dm-start',
    category: 'direct-messages',
    question: 'How do I start a conversation?',
    answer:
      'Open Site Users, a user profile, or your Friends list and click the message button. You can also open Direct Messages from the main menu and choose a user to start a conversation.',
  },
  {
    id: 'dm-pin',
    category: 'direct-messages',
    question: 'How do I pin or unpin a conversation?',
    answer:
      'Conversations themselves cannot be pinned. You can pin or unpin individual messages inside a room or direct conversation from the message options menu, and open the pinned list from the conversation header (or Pinned Messages in the main menu for rooms).',
  },
  {
    id: 'dm-block',
    category: 'direct-messages',
    question: 'How do I block someone?',
    answer:
      'Open the user profile and choose Block. You can review and unblock people from Site Users > Blocked or from Settings > Privacy.',
  },
  {
    id: 'dm-who',
    category: 'direct-messages',
    question: 'How do I manage who can send me messages?',
    answer:
      'Open Settings > Privacy and change the option for who can send you direct messages. You can allow everyone, only friends, or nobody.',
  },
  {
    id: 'rooms-create',
    category: 'rooms',
    question: 'How do I create a room?',
    answer:
      'Open Rooms from the main menu and click Create Room. Enter a name that is 3 to 50 characters, add an optional description, and choose Public or Private. Normal accounts can create up to 3 rooms.',
  },
  {
    id: 'rooms-join',
    category: 'rooms',
    question: 'How do I join a public room?',
    answer:
      'Open Rooms from the main menu, find a public room in the list, and select Join. The General room is available to all users.',
  },
  {
    id: 'rooms-private',
    category: 'rooms',
    question: 'How do private rooms work?',
    answer:
      'Private rooms do not appear in the public room list for other users. You can invite people by username or share an invite link. Only members can read and send messages in a private room.',
  },
  {
    id: 'rooms-leave',
    category: 'rooms',
    question: 'How do I leave a room?',
    answer:
      'Open Rooms from the main menu, find the room you are in, and select Leave. You can join a public room again later.',
  },
  {
    id: 'msg-reply',
    category: 'messaging',
    question: 'How do I reply to a message?',
    answer:
      'Open the message options menu (the menu button on the message) and choose Reply. Your next message shows the quoted message it replies to.',
  },
  {
    id: 'msg-forward',
    category: 'messaging',
    question: 'How do I forward a message?',
    answer:
      'Open the message options menu and choose Forward. Pick one or more destination rooms or conversations, add an optional caption, and confirm.',
  },
  {
    id: 'msg-edit-delete',
    category: 'messaging',
    question: 'How do I edit or delete a message?',
    answer:
      'Open the message options menu on your own message. Choose Edit to change the text (edited messages show an edited marker) or Delete to remove the message for everyone.',
  },
  {
    id: 'msg-reactions',
    category: 'messaging',
    question: 'How do message reactions work?',
    answer:
      'Open the message options menu and pick a reaction, such as 👍 or ❤️. Click the same reaction again to remove it. Reactions update for everyone in the conversation in real time.',
  },
  {
    id: 'privacy-settings',
    category: 'privacy',
    question: 'How do I control my privacy settings?',
    answer:
      'Open Settings > Privacy. You can choose who can send you direct messages, who can invite you to rooms, whether your online status is shown, and who can see your last seen time.',
  },
  {
    id: 'privacy-blocked',
    category: 'privacy',
    question: 'How do I see who I have blocked?',
    answer:
      'Open Site Users > Blocked, or Settings > Privacy. Blocked users are listed there and can be unblocked at any time.',
  },
  {
    id: 'report-message',
    category: 'reporting',
    question: 'How do I report a message?',
    answer:
      'Open the message options menu and choose Report. Pick a reason, add optional details, and submit. The report is sent to moderators and appears in My Complaints.',
  },
  {
    id: 'report-user',
    category: 'reporting',
    question: 'How do I report a user?',
    answer:
      'Open the user profile, choose Profile options > Report Profile, select a reason, and submit. You can follow the report in My Complaints.',
  },
  {
    id: 'report-problem',
    category: 'reporting',
    question: 'How do I report a bug or technical problem?',
    answer:
      'Open the main menu and choose Report a Problem. Pick a category, add a title and description, and attach screenshots if they help. You can follow your report in My Problem Reports.',
  },
  {
    id: 'report-status',
    category: 'reporting',
    question: 'How do I check the status of my complaints?',
    answer:
      'Open My Complaints from the main menu to see your profile and message complaints, their status, and any moderator response. For application problems, open My Problem Reports to see your report status and public responses.',
  },
  {
    id: 'notifications-settings',
    category: 'notifications',
    question: 'How do I manage my notifications?',
    answer:
      'Open Settings > Notifications to choose which notifications you receive. Open Notifications from the main menu to see unread notifications; you can mark them as read or delete them there.',
  },
  {
    id: 'notifications-browser',
    category: 'notifications',
    question: 'Why do I not see browser notifications?',
    answer:
      'Browser notifications appear only when the tab is hidden and your browser has granted notification permission for this site. Check your browser site settings and allow notifications, then make sure notifications are enabled in Settings > Notifications.',
  },
  {
    id: 'trouble-loading',
    category: 'troubleshooting',
    question: 'Why are my messages not loading?',
    answer:
      'Check your internet connection and reload the page. If a room is private, confirm you are still a member. If the problem continues, report it with Report a Problem and include the page address.',
  },
  {
    id: 'trouble-sending',
    category: 'troubleshooting',
    question: 'Why am I unable to send messages?',
    answer:
      'Messages can fail if you are disconnected, muted, or banned from the room, or if you send messages too quickly and the spam limit is reached. Wait a few seconds, check for a notification about your account or room status, and try again.',
  },
  {
    id: 'trouble-disconnected',
    category: 'troubleshooting',
    question: 'Why am I getting disconnected?',
    answer:
      'The app needs a stable connection to the chat server. It reconnects automatically after short network drops. If you are disconnected for a long time, reload the page. If it keeps happening, report it with details about your network and browser.',
  },
  {
    id: 'trouble-upload',
    category: 'troubleshooting',
    question: 'What should I do if an upload fails?',
    answer:
      'Check that the file type is supported and that the file is not too large (uploads are limited to 30 MB, and avatars to 5 MB). Try a smaller file or another browser, then retry. If the upload still fails, submit a Report a Problem with the file type and size.',
  },
];

export interface ContentSection {
  id: string;
  title: string;
  paragraphs?: string[];
  bullets?: string[];
  reviewNote?: string;
}

export interface ContentPart {
  id: string;
  title: string;
  sections: ContentSection[];
}

export const LEGAL_LAST_UPDATED = '2026-12-15';

export const LEGAL_PARTS: ContentPart[] = [
  {
    id: 'terms',
    title: 'Terms of Service',
    sections: [
      {
        id: 'terms-acceptance',
        title: 'Acceptance of terms',
        paragraphs: [
          'By creating an account or using Online Hangout, you agree to these Terms of Service. If you do not agree, do not use the service.',
        ],
      },
      {
        id: 'terms-accounts',
        title: 'Account responsibilities',
        paragraphs: [
          'You are responsible for the activity on your account and for keeping your password safe. Do not share your account or impersonate another person or the platform team. You must meet the minimum age shown in the account settings when you register.',
        ],
      },
      {
        id: 'terms-acceptable-use',
        title: 'Acceptable use',
        paragraphs: [
          'Use Online Hangout for personal communication and community chat. Do not use it to break the law, attack the service, or harm other users.',
        ],
      },
      {
        id: 'terms-prohibited',
        title: 'Prohibited behaviour',
        bullets: [
          'Harassment, bullying, threats, or hate speech.',
          'Spam, repeated unsolicited messages, or automated flooding.',
          'Scams, phishing, or malicious links and files.',
          'Impersonation of other users, moderators, or staff.',
          'Sharing illegal content, or content that violates another person\'s rights.',
          'Attempting to access other users\' accounts, private messages, or private attachments.',
        ],
      },
      {
        id: 'terms-content',
        title: 'User-generated content',
        paragraphs: [
          'You keep ownership of the content you share. You give the platform permission to store and display your content so the service can work. You are responsible for the content you share and must have the right to share it.',
        ],
      },
      {
        id: 'terms-moderation',
        title: 'Moderation and enforcement',
        paragraphs: [
          'Rooms can have their own room moderators and room admins. The platform also has global moderators, global admins, and the platform owner. Moderators can remove content, mute, kick, ban, or suspend accounts when rules are broken.',
          'Reports you submit are reviewed by the moderation team. Enforcement decisions can include warnings, suspensions, or permanent bans. You can appeal a permanent platform ban through the appeal process shown when your account is blocked.',
        ],
      },
      {
        id: 'terms-suspension',
        title: 'Account suspension and termination',
        paragraphs: [
          'We may suspend or terminate an account that breaks these terms or puts the service or its users at risk. You can delete your own account from Settings > Account Settings using your password.',
        ],
      },
      {
        id: 'terms-changes',
        title: 'Changes to terms',
        paragraphs: [
          'We may update these terms when the service or its rules change. The "Last updated" date on this page shows the latest revision. If you keep using the service after a change, the updated terms apply.',
        ],
        reviewNote: 'Review by the application owner or legal counsel is recommended before relying on this section.',
      },
      {
        id: 'terms-contact',
        title: 'Contact information',
        paragraphs: [
          'For questions about these terms, use the Report a Problem form inside the app or open an issue on the project repository.',
        ],
      },
    ],
  },
  {
    id: 'privacy',
    title: 'Privacy Policy',
    sections: [
      {
        id: 'privacy-collected',
        title: 'Information collected',
        paragraphs: [
          'Online Hangout collects the information needed to run your account and the chat service. This policy describes what the current application stores and how it is used.',
        ],
      },
      {
        id: 'privacy-account',
        title: 'Account and profile information',
        bullets: [
          'Username, email address, and a hashed password.',
          'Optional profile details you add: display name, avatar, cover photo, bio, age, gender, and country.',
          'Account preferences such as privacy settings, notification settings, theme, and language/region.',
          'Account status such as online/offline status, last seen time, blocks, and your friends and following lists.',
        ],
      },
      {
        id: 'privacy-messages',
        title: 'Message and communication data',
        paragraphs: [
          'Room messages and direct messages are stored in the application database so they can be delivered and shown in history. Messages may include replies, edits, reactions, pinned flags, and read state. Direct messages are visible only to the participants in the conversation.',
          'Moderators can see room content and content reported to them. Reported messages are stored with the report so moderators can review them.',
        ],
      },
      {
        id: 'privacy-files',
        title: 'Uploaded files and media',
        paragraphs: [
          'Avatars, room images, message attachments, and problem-report screenshots are stored on the server. Message files are served from the uploads folder. Problem-report screenshots are stored privately and can be downloaded only by the reporter and platform administrators.',
        ],
      },
      {
        id: 'privacy-technical',
        title: 'Technical and diagnostic information',
        paragraphs: [
          'The server keeps logs needed for security and troubleshooting, such as errors and moderation actions. Sessions use HTTP-only cookies and access tokens.',
          'When you submit a problem report, the form shows the diagnostic details that are collected before you submit: browser name and version, operating system, device type, application version, the current page, and the submission time. The form does not collect passwords, access or refresh tokens, cookies, or unrelated private messages.',
        ],
      },
      {
        id: 'privacy-use',
        title: 'How information is used',
        bullets: [
          'To create and secure your account and sign you in.',
          'To deliver messages, notifications, and friend requests.',
          'To run moderation, handle complaints, and process problem reports.',
          'To keep the service reliable and investigate errors.',
        ],
      },
      {
        id: 'privacy-storage',
        title: 'Data storage and protection',
        paragraphs: [
          'Data is stored in MongoDB and Redis and files are stored on the application server. Passwords are hashed, sessions use HTTP-only cookies, and administrative endpoints require authentication and authorization.',
          'No system is completely secure. We do not promise that the service will never be breached.',
        ],
        reviewNote: 'Review by the application owner or legal counsel is recommended to confirm hosting location, encryption, and security claims for your deployment.',
      },
      {
        id: 'privacy-retention',
        title: 'Data retention',
        paragraphs: [
          'Account data and messages stay in the database until you delete them or delete your account. Deleted messages and old notifications may be kept for a limited cleanup period. Some moderation records, reports, and logs can be kept after account deletion for safety and audit purposes.',
        ],
        reviewNote: 'Review by the application owner or legal counsel is recommended to set a formal retention schedule for your deployment.',
      },
      {
        id: 'privacy-third-parties',
        title: 'Third-party services',
        paragraphs: [
          'Depending on your server configuration, the app can use an email (SMTP) service for verification and password reset emails, and a GIF search provider if the GIF feature is enabled. Self-hosted deployments may not use any third-party service. We do not sell personal information.',
        ],
        reviewNote: 'Review by the application owner or legal counsel is recommended to list the actual third-party providers used in production.',
      },
      {
        id: 'privacy-rights',
        title: 'User privacy rights',
        paragraphs: [
          'You can view and change your profile, privacy settings, blocked users, and preferences in the app. You can hide complaints from your history, withdraw a pending complaint, and delete your account with your password.',
          'To ask about data access or correction, use the Report a Problem form. Local privacy laws may give you more rights depending on where you live.',
        ],
      },
      {
        id: 'privacy-deletion',
        title: 'Account deletion and data requests',
        paragraphs: [
          'Open Settings > Account Settings to delete your account permanently. You need to enter your current password. Account deletion removes your account data from the active database, with the moderation and safety exceptions described above.',
        ],
      },
      {
        id: 'privacy-contact',
        title: 'Contact information',
        paragraphs: [
          'For privacy questions or data requests, use Report a Problem in the app or the project issue tracker.',
        ],
      },
    ],
  },
  {
    id: 'guidelines',
    title: 'Community Guidelines',
    sections: [
      {
        id: 'guidelines-respect',
        title: 'Respectful communication',
        paragraphs: [
          'Treat other people with respect. Disagreements are fine; personal attacks are not.',
        ],
      },
      {
        id: 'guidelines-harassment',
        title: 'No harassment or threats',
        paragraphs: [
          'Do not harass, bully, stalk, or threaten anyone. Do not encourage other people to do so.',
        ],
      },
      {
        id: 'guidelines-spam',
        title: 'No spam or scams',
        paragraphs: [
          'Do not flood chats, send the same message repeatedly, or share scams, phishing links, or malicious files.',
        ],
      },
      {
        id: 'guidelines-impersonation',
        title: 'No impersonation',
        paragraphs: [
          'Do not pretend to be another user, a moderator, or staff. Do not use the same username or profile to confuse other people.',
        ],
      },
      {
        id: 'guidelines-content',
        title: 'No abusive content',
        paragraphs: [
          'Do not share hateful, sexually exploitative, violent, or illegal content. Do not upload files that are not allowed by the upload rules.',
        ],
      },
      {
        id: 'guidelines-reporting',
        title: 'Reporting inappropriate behaviour',
        paragraphs: [
          'Use the Report option on messages or profiles to tell moderators about rule violations. Use Report a Problem for bugs or technical issues. Include details and screenshots when they help.',
        ],
      },
      {
        id: 'guidelines-enforcement',
        title: 'Moderation and enforcement process',
        paragraphs: [
          'Moderators review reports and can warn, mute, kick, suspend, or ban accounts. Room-level moderators handle room rules; platform admins handle global rules. You can check complaint status in My Complaints and appeal a permanent platform ban from the blocked-account screen.',
        ],
      },
    ],
  },
];
