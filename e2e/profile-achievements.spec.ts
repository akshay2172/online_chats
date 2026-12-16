import { test, expect, request, Browser, BrowserContext, Page } from '@playwright/test';

const API_URL = process.env.E2E_API_URL || 'http://localhost:3001';
const ALICE = { email: 'qaalice@qa.test', password: 'Passw0rd!2345', username: 'qaalice', displayName: 'Alice' };
const BOB = { email: 'qabob@qa.test', password: 'Passw0rd!2345', username: 'qabob', displayName: 'Bob' };

let aliceContext: BrowserContext;
let alice: Page;

const earnedBadge = {
  code: 'night_owl',
  name: 'Night Owl',
  description: 'Active late at night.',
  icon: '🦉',
  category: 'chat_activity',
  rarity: 'common',
  scope: 'global',
  earnedAt: new Date().toISOString(),
};
const inProgressBadge = {
  code: 'message_streak',
  name: 'Message Streak',
  description: 'Keep chatting to complete this badge.',
  icon: '💬',
  category: 'chat_activity',
  rarity: 'common',
  scope: 'global',
  progress: { current: 3, target: 10, percent: 30 },
};
const lockedBadge = {
  code: 'early_bird',
  name: 'Early Bird',
  description: 'Unlock this badge by being active early.',
  icon: '🌅',
  category: 'chat_activity',
  rarity: 'rare',
  scope: 'global',
  hint: 'Be active in the morning.',
};

async function signIn(browser: Browser) {
  const api = await request.newContext({ baseURL: API_URL });
  const response = await api.post('/api/auth/login', {
    data: { email: ALICE.email, password: ALICE.password },
  });
  if (!response.ok()) throw new Error(`API login failed: ${response.status()}`);
  const state = await api.storageState();
  await api.dispose();

  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.addCookies(state.cookies);
  await context.addInitScript(([username, displayName]) => {
    localStorage.setItem('username', username);
    localStorage.setItem('displayName', displayName);
    localStorage.setItem('gender', 'other');
    localStorage.setItem('country', 'QA');
    localStorage.setItem('isVerified', 'true');
  }, [ALICE.username, ALICE.displayName]);
  const page = await context.newPage();
  await page.goto('/room/general');
  await expect(page.getByPlaceholder(/Type a message/)).toBeEnabled({ timeout: 30_000 });
  return { context, page };
}

async function mockAchievements(page: Page, username = ALICE.username) {
  await page.route('**/api/badges/profiles**', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      [username]: {
        username,
        featuredBadges: [earnedBadge, { ...earnedBadge, code: 'helper', name: 'Helpful' }, { ...earnedBadge, code: 'social', name: 'Social' }, { ...earnedBadge, code: 'veteran', name: 'Veteran' }],
        totalFeatured: 4,
        roomBadges: [],
      },
    }),
  }));
  await page.route('**/api/users/*/achievements', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      userId: `id-${username}`,
      username,
      featuredBadges: [earnedBadge],
      featuredBadgeCodes: ['night_owl'],
      earned: [earnedBadge],
      inProgress: [inProgressBadge],
      locked: [lockedBadge],
      categories: [],
      stats: { totalMessagesSent: 42, currentStreak: 3 },
    }),
  }));
}

async function openSidebar(page: Page) {
  await page.getByRole('button', { name: 'Open menu' }).click();
  const menu = page.getByRole('dialog', { name: 'Main menu' });
  await expect(menu).toBeVisible();
  return menu;
}

test.beforeAll(async ({ browser }) => {
  ({ context: aliceContext, page: alice } = await signIn(browser));
});

test.afterAll(async () => {
  await aliceContext?.close();
});

test.beforeEach(async () => {
  await alice.goto('/room/general');
  await expect(alice.getByPlaceholder(/Type a message/)).toBeEnabled({ timeout: 30_000 });
});

test('sidebar profile shows earned, in-progress, locked achievements and owner controls', async () => {
  await mockAchievements(alice);
  const menu = await openSidebar(alice);
  await menu.getByRole('button', { name: 'Profile', exact: true }).click();

  const section = alice.getByTestId('achievements-section');
  await expect(section).toBeVisible();
  await expect(section.getByTestId('earned-badge-night_owl')).toBeVisible();
  await expect(section.getByTestId('progress-badge-message_streak')).toBeVisible();
  await expect(section.getByTestId('locked-badge-early_bird')).toBeVisible();
  await expect(section.getByText('Featured badges')).toBeVisible();
  await expect(section.getByRole('button', { name: 'Save featured' })).toBeVisible();

  await alice.route('**/api/users/me/featured-badges', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ success: true }),
  }));
  await section.locator('button').filter({ hasText: 'Night Owl' }).first().click();
  await section.getByRole('button', { name: 'Save featured' }).click();
  await expect(section.getByText('Featured badges updated.')).toBeVisible();
});

test('another user can view achievements but cannot edit featured badges', async () => {
  await mockAchievements(alice, BOB.username);
  const menu = await openSidebar(alice);
  await alice.evaluate(username => {
    window.dispatchEvent(new CustomEvent('viewProfileInSidebar', { detail: username }));
  }, BOB.username);

  const section = alice.getByTestId('achievements-section');
  await expect(section).toBeVisible();
  await expect(section.getByTestId('earned-badge-night_owl')).toBeVisible();
  await expect(section.getByText('Featured badges')).toHaveCount(0);
  await expect(section.getByRole('button', { name: 'Save featured' })).toHaveCount(0);
  await expect(menu).toBeVisible();
});

test('clicking the +N badge indicator scrolls to the complete achievements collection', async () => {
  await mockAchievements(alice);
  const menu = await openSidebar(alice);
  await menu.getByRole('button', { name: 'Profile', exact: true }).click();

  const overflowButton = alice.getByRole('button', { name: `View all badges for ${ALICE.username}` });
  await expect(overflowButton).toBeVisible();
  await overflowButton.click();

  const anchor = alice.getByTestId('profile-achievements-anchor');
  await expect(anchor).toBeFocused();
  await expect(anchor.getByTestId('achievements-section')).toBeVisible();
});

test('an achievements API failure displays an error without breaking the profile', async () => {
  await alice.route('**/api/users/*/achievements', route => route.fulfill({
    status: 503,
    contentType: 'application/json',
    body: JSON.stringify({ message: 'Achievements are temporarily unavailable.' }),
  }));
  const menu = await openSidebar(alice);
  await menu.getByRole('button', { name: 'Profile', exact: true }).click();

  await expect(alice.getByText('Achievements are temporarily unavailable.')).toBeVisible();
  await expect(alice.getByText('Details', { exact: true })).toBeVisible();
});
