import { BadgeCategory, BadgeCriteria, BadgeRarity, BadgeScope } from '../schemas/badge.schema';

export interface BadgeDefinitionSeed {
  code: string;
  name: string;
  description: string;
  icon: string;
  category: BadgeCategory;
  rarity: BadgeRarity;
  scope: BadgeScope;
  criteria: BadgeCriteria;
  hint?: string;
  isSecret?: boolean;
  sortOrder: number;
}

export function getDefaultBadgeDefinitions(): BadgeDefinitionSeed[] {
  const ogCutoff = process.env.OG_MEMBER_CUTOFF || '2026-12-31T23:59:59.999Z';
  return [
    {
      code: 'night_owl', name: 'Night Owl', icon: '🦉', category: 'personality', rarity: 'rare', scope: 'global',
      description: 'Frequently active during late-night hours',
      criteria: { type: 'late_night_activity', threshold: 20, period: 'days', hours: [0, 5] },
      hint: 'Be active between midnight and 5 AM on 20 different days.', sortOrder: 10,
    },
    {
      code: 'pure_soul', name: 'Pure Soul', icon: '😇', category: 'personality', rarity: 'rare', scope: 'global',
      description: 'Earned through a fun community challenge',
      criteria: {
        type: 'challenge', challengeId: 'pure_soul',
        questions: [
          { id: 'q1', prompt: 'A new member joins the room. What do you do?', options: ['Say hello and help them settle in', 'Ignore them', 'Make fun of them'] },
          { id: 'q2', prompt: 'Someone shares a mistake. What is the kind response?', options: ['Blame them publicly', 'Help them fix it politely', 'Report them for fun'] },
          { id: 'q3', prompt: 'How do you handle a disagreement?', options: ['Use insults', 'Listen and look for a fair solution', 'Spread rumours'] },
        ],
        correctAnswers: [0, 1, 1],
      },
      hint: 'Complete the Pure Soul community challenge.', sortOrder: 20,
    },
    {
      code: 'class_clown', name: 'Class Clown', icon: '😂', category: 'personality', rarity: 'common', scope: 'global',
      description: 'Frequently receives positive funny-message reactions',
      criteria: { type: 'reaction_count', threshold: 10, statKey: 'funnyReactionsReceived' },
      hint: 'Receive 10 funny reactions (😂 🤣 😆 😹) on your messages.', sortOrder: 30,
    },
    {
      code: 'chatterbox', name: 'Chatterbox', icon: '💬', category: 'chat_activity', rarity: 'epic', scope: 'global',
      description: 'Sends 1,000 qualifying messages',
      criteria: { type: 'message_count', threshold: 1000, statKey: 'totalMessagesSent' },
      hint: 'Send 1,000 qualifying room or direct messages.', sortOrder: 40,
    },
    {
      code: 'talkative', name: 'Talkative', icon: '🗣️', category: 'chat_activity', rarity: 'rare', scope: 'global',
      description: 'Sends 100 qualifying messages in one day',
      criteria: { type: 'daily_message_count', threshold: 100 },
      hint: 'Send 100 qualifying messages in a single day.', sortOrder: 50,
    },
    {
      code: 'on_fire', name: 'On Fire', icon: '🔥', category: 'chat_activity', rarity: 'epic', scope: 'global',
      description: 'Maintains a 7-day activity streak',
      criteria: { type: 'streak_days', threshold: 7 },
      hint: 'Be active for 7 consecutive days.', sortOrder: 60,
    },
    {
      code: 'social_butterfly', name: 'Social Butterfly', icon: '🦋', category: 'social', rarity: 'rare', scope: 'global',
      description: 'Interacts with many different users',
      criteria: { type: 'unique_interactions', threshold: 10 },
      hint: 'Interact with 10 different users through messages, replies or mentions.', sortOrder: 70,
    },
    {
      code: 'peacemaker', name: 'Peacemaker', icon: '🤝', category: 'social', rarity: 'epic', scope: 'global',
      description: 'Receives a community appreciation award',
      criteria: { type: 'manual' },
      hint: 'Awarded by a platform administrator for community appreciation.', sortOrder: 80,
    },
    {
      code: 'party_starter', name: 'Party Starter', icon: '🎉', category: 'social', rarity: 'rare', scope: 'global',
      description: 'Creates five rooms',
      criteria: { type: 'rooms_created', threshold: 5 },
      hint: 'Create 5 rooms.', sortOrder: 90,
    },
    {
      code: 'og_member', name: 'OG Member', icon: '👑', category: 'special', rarity: 'epic', scope: 'global',
      description: 'Joined during the platform early days',
      criteria: { type: 'joined_before', cutoff: ogCutoff },
      hint: 'An early member of the platform.', sortOrder: 100,
    },
    {
      code: 'veteran', name: 'Veteran', icon: '🎂', category: 'special', rarity: 'epic', scope: 'global',
      description: 'Reaches one year of membership',
      criteria: { type: 'membership_days', threshold: 365 },
      hint: 'Be a member for 365 days.', sortOrder: 110,
    },
    {
      code: 'community_guardian', name: 'Community Guardian', icon: '🛡️', category: 'special', rarity: 'epic', scope: 'global',
      description: 'Recognized for helping maintain community safety',
      criteria: { type: 'manual' },
      hint: 'Awarded by a platform administrator for helping keep the community safe.', sortOrder: 120,
    },
    {
      code: 'legendary', name: 'Legendary', icon: '💎', category: 'special', rarity: 'legendary', scope: 'global',
      description: 'Completes a collection of difficult achievements',
      criteria: { type: 'badge_collection', threshold: 8 },
      hint: 'Earn 8 other global badges.', isSecret: true, sortOrder: 130,
    },
    {
      code: 'room_champion', name: 'Room Champion', icon: '🏆', category: 'room_achievements', rarity: 'rare', scope: 'room',
      description: 'Wins a room competition',
      criteria: { type: 'manual' },
      hint: 'Awarded by a room owner, moderator or platform administrator.', sortOrder: 210,
    },
    {
      code: 'mvp', name: 'MVP', icon: '🎤', category: 'room_achievements', rarity: 'rare', scope: 'room',
      description: 'Receives recognition for contributions in a room',
      criteria: { type: 'manual' },
      hint: 'Awarded by a room owner, moderator or platform administrator.', sortOrder: 220,
    },
    {
      code: 'room_guardian', name: 'Room Guardian', icon: '🛡️', category: 'room_achievements', rarity: 'rare', scope: 'room',
      description: 'Helps maintain a particular room',
      criteria: { type: 'manual' },
      hint: 'Awarded by a room owner, moderator or platform administrator.', sortOrder: 230,
    },
    {
      code: 'party_host', name: 'Party Host', icon: '🎉', category: 'room_achievements', rarity: 'rare', scope: 'room',
      description: 'Organizes room events',
      criteria: { type: 'manual' },
      hint: 'Awarded by a room owner, moderator or platform administrator.', sortOrder: 240,
    },
    {
      code: 'room_chatterbox', name: 'Room Chatterbox', icon: '💬', category: 'room_achievements', rarity: 'common', scope: 'room',
      description: 'Reaches a room-specific message milestone',
      criteria: { type: 'room_message_count', threshold: 100 },
      hint: 'Send 100 qualifying messages in one room.', sortOrder: 250,
    },
  ];
}

export const FUNNY_EMOJIS = new Set(['😂', '🤣', '😆', '😹', '😄']);
export const CATEGORY_ORDER: BadgeCategory[] = ['personality', 'chat_activity', 'social', 'special', 'room_achievements'];
