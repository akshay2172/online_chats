// Phase 2 browser tests: two independent Chromium contexts, real app, real backend.
// Run: npx playwright test
import { test, expect, request, Browser, BrowserContext, Page } from '@playwright/test';

const fs = require('fs');
const path = require('path');

function readOwnerUsername(): string {
  if (process.env.OWNER_ID) return process.env.OWNER_ID;
  try {
    const envPath = path.join(__dirname, '..', 'backend', '.env');
    const match = fs.readFileSync(envPath, 'utf8').match(/^OWNER_ID=(.+)$/m);
    if (match && match[1].trim()) return match[1].trim();
  } catch {
    /* fall back to the QA seed default */
  }
  return 'chatroom345';
}
const OWNER_USERNAME = readOwnerUsername();
const SCREENSHOT_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEklEQVR4nGMQqbjzHxkzkC4AAAJHJnEr9zAEAAAAAElFTkSuQmCC';
let createdReportId = '';
let createdReportTitle = '';

const API_URL = process.env.E2E_API_URL || 'http://localhost:3001';
const ALICE = { email: 'qaalice@qa.test', password: 'Passw0rd!2345', username: 'qaalice', displayName: 'Alice' };
const BOB = { email: 'qabob@qa.test', password: 'Passw0rd!2345', username: 'qabob', displayName: 'Bob' };

let aliceContext: BrowserContext;
let bobContext: BrowserContext;
let alice: Page;
let bob: Page;

// Sign in through the API, then seed the same cookie + localStorage state the
// login form writes. The UI login is covered by the Phase 1 browser check.
async function signIn(
  browser: Browser,
  user: { email: string; password: string; username: string; displayName: string },
) {
  const api = await request.newContext({ baseURL: API_URL });
  const res = await api.post('/api/auth/login', { data: { email: user.email, password: user.password } });
  if (!res.ok()) throw new Error(`API login failed for ${user.username}: ${res.status()}`);
  const state = await api.storageState();
  await api.dispose();

  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await context.addCookies(state.cookies);
  await context.addInitScript(
    ([username, displayName]) => {
      localStorage.setItem('username', username);
      localStorage.setItem('displayName', displayName);
      localStorage.setItem('gender', 'other');
      localStorage.setItem('country', 'QA');
      localStorage.setItem('isVerified', 'true');
    },
    [user.username, user.displayName],
  );
  const page = await context.newPage();
  await page.goto('/room/general');
  await expect(page.getByPlaceholder(/Type a message/)).toBeEnabled({ timeout: 30_000 });
  return { context, page };
}

function messageInput(page: Page) {
  return page.getByPlaceholder(/Type a message/);
}

async function send(page: Page, text: string) {
  const input = messageInput(page);
  await input.fill(text);
  await input.press('Enter');
}

async function openMenu(page: Page, text: string) {
  const row = page.getByText(text, { exact: true }).first();
  await row.hover();
  await row.locator('xpath=ancestor::*[@data-message-id]').getByRole('button', { name: 'Message options' }).click();
}

test.beforeAll(async ({ browser }) => {
  ({ context: aliceContext, page: alice } = await signIn(browser, ALICE));
  ({ context: bobContext, page: bob } = await signIn(browser, BOB));
  await expect(alice).toHaveURL(/\/room\/general/);
  await expect(bob).toHaveURL(/\/room\/general/);
});

test.afterAll(async () => {
  await aliceContext?.close();
  await bobContext?.close();
});

test('a new browser context restores the registered session from HttpOnly cookies', async ({ browser }) => {
  const api = await request.newContext({ baseURL: API_URL });
  const loginResponse = await api.post('/api/auth/login', {
    data: { email: ALICE.email, password: ALICE.password },
  });
  expect(loginResponse.ok()).toBeTruthy();
  const savedCookies = (await api.storageState()).cookies;
  await api.dispose();

  const reopenedContext = await browser.newContext();
  await reopenedContext.addCookies(savedCookies);
  const reopenedPage = await reopenedContext.newPage();
  await reopenedPage.goto('/');
  await reopenedPage.waitForFunction((expectedUsername) =>
    localStorage.getItem('username') === expectedUsername &&
    localStorage.getItem('registeredSession') === 'true', ALICE.username,
  );
  await reopenedPage.goto('/room/general');
  await expect(messageInput(reopenedPage)).toBeEnabled({ timeout: 30_000 });
  await reopenedContext.close();
});

test('both users join the general room and see each other', async () => {
  await expect(alice.getByText('general', { exact: false }).first()).toBeVisible();
  const users = bob.getByRole('button', { name: 'Toggle user list' });
  if (await users.getAttribute('aria-expanded') !== 'true') await users.click();
  // The user list shows the display name, not the login name.
  await expect(bob.getByText('Alice', { exact: false }).first()).toBeVisible({ timeout: 20_000 });
});

test('a message from one user appears for the other in real time', async () => {
  const text = `p2 hello ${Date.now()}`;
  await send(alice, text);
  await expect(alice.getByText(text)).toBeVisible();
  await expect(bob.getByText(text)).toBeVisible({ timeout: 15_000 });
});

test('typing indicator is shown to the other user', async () => {
  await messageInput(alice).fill('typing now');
  await expect(bob.getByText(`${ALICE.username} is typing...`)).toBeVisible({ timeout: 15_000 });
  await messageInput(alice).fill('');
});

test('reply carries the quoted original to the other user', async () => {
  const original = `p2 reply target ${Date.now()}`;
  await send(alice, original);
  await expect(bob.getByText(original)).toBeVisible();

  await openMenu(bob, original);
  await bob.getByRole('button', { name: 'Reply', exact: true }).click();
  const reply = `p2 reply body ${Date.now()}`;
  await send(bob, reply);
  await expect(alice.getByText(reply)).toBeVisible({ timeout: 15_000 });
  await expect(alice.getByText(original).first()).toBeVisible();
});

test('an edit is visible to the other user', async () => {
  const text = `p2 edit me ${Date.now()}`;
  await send(alice, text);
  await expect(bob.getByText(text)).toBeVisible();

  await openMenu(alice, text);
  await alice.getByRole('button', { name: 'Edit', exact: true }).click();
  const editedText = `p2 edited ${Date.now()}`;
  const editBox = alice.locator('textarea').first();
  await editBox.fill(editedText);
  await alice.getByRole('button', { name: /save|update/i }).click();
  await expect(bob.getByText(editedText).first()).toBeVisible({ timeout: 15_000 });
  await expect(bob.getByText(text, { exact: true })).toHaveCount(0);
});

test('a reaction reaches the other user', async () => {
  const text = `p2 react ${Date.now()}`;
  await send(bob, text);
  await expect(alice.getByText(text)).toBeVisible();

  await openMenu(alice, text);
  const menu = alice.locator('div').filter({ has: alice.getByRole('button', { name: 'Reply', exact: true }) }).last();
  await menu.getByRole('button', { name: '👍' }).click();
  await expect(bob.getByText('👍').first()).toBeVisible({ timeout: 15_000 });
});

test('a deleted message is removed for the other user', async () => {
  const text = `p2 delete me ${Date.now()}`;
  await send(alice, text);
  await expect(bob.getByText(text)).toBeVisible();

  await openMenu(alice, text);
  await alice.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(bob.getByText(text, { exact: true })).toHaveCount(0, { timeout: 15_000 });
});

test('messages stay in the same order for both users', async () => {
  // Let the 5 messages / 10 s flood window from earlier tests clear.
  await alice.waitForTimeout(11_000);
  const stamp = Date.now();
  const lines = [`p2 order A ${stamp}`, `p2 order B ${stamp}`, `p2 order C ${stamp}`];
  for (const line of lines) {
    await send(alice, line);
    await alice.waitForTimeout(1200);
  }
  for (const line of lines) {
    await expect(bob.getByText(line)).toBeVisible({ timeout: 15_000 });
  }
  const bobText = await bob.locator('body').innerText();
  const positions = lines.map((line) => bobText.indexOf(line));
  expect(positions[0]).toBeGreaterThan(-1);
  expect(positions[0]).toBeLessThan(positions[1]);
  expect(positions[1]).toBeLessThan(positions[2]);
});

test('a user who reconnects receives new messages again', async () => {
  await aliceContext.setOffline(true);
  await alice.waitForTimeout(2000);
  await aliceContext.setOffline(false);
  await alice.waitForTimeout(5000);

  const text = `p2 after reconnect ${Date.now()}`;
  await send(alice, text);
  await expect(bob.getByText(text)).toBeVisible({ timeout: 20_000 });

  const back = `p2 back online ${Date.now()}`;
  await send(bob, back);
  await expect(alice.getByText(back)).toBeVisible({ timeout: 25_000 });
  await alice.screenshot({ path: 'qa-p2-multi-user.png', fullPage: false });
});

test('the forward dialog sends a message with a caption', async () => {
  const text = `p3 forward source ${Date.now()}`;
  await send(alice, text);
  await expect(bob.getByText(text)).toBeVisible({ timeout: 15_000 });

  await openMenu(alice, text);
  await alice.getByRole('button', { name: 'Forward', exact: true }).click();
  const dialog = alice.getByRole('dialog', { name: 'Forward message' });
  await expect(dialog).toBeVisible();

  const generalChoice = dialog.locator('label').filter({ hasText: /^general$/i }).first().locator('input');
  await generalChoice.check();
  const caption = `p3 forward caption ${Date.now()}`;
  await dialog.getByPlaceholder('Add a message (optional)').fill(caption);
  await dialog.getByRole('button', { name: 'Forward', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(bob.getByText(caption)).toBeVisible({ timeout: 15_000 });
});

test('the message menu stays inside a narrow viewport and closes with Escape', async () => {
  await alice.setViewportSize({ width: 390, height: 700 });
  const text = `p3 narrow menu ${Date.now()}`;
  await send(alice, text);
  const row = alice.getByText(text, { exact: true }).first();
  await row.scrollIntoViewIfNeeded();
  await row.hover();
  await row.locator('xpath=ancestor::*[@data-message-id]').getByRole('button', { name: 'Message options' }).click();
  await expect(alice.getByRole('button', { name: 'Reply', exact: true })).toBeVisible();
  const box = await alice.getByRole('button', { name: 'Reply', exact: true }).boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(391);
  await alice.keyboard.press('Escape');
  await expect(alice.getByRole('button', { name: 'Reply', exact: true })).toHaveCount(0);
  await alice.setViewportSize({ width: 1280, height: 800 });
});

test('Report Profile opens the dialog and submits a report', async () => {
  const marker = `p3 report marker ${Date.now()}`;
  await send(bob, marker);
  await expect(alice.getByText(marker)).toBeVisible({ timeout: 15_000 });

  const users = alice.getByRole('button', { name: 'Toggle user list' });
  if (await users.getAttribute('aria-expanded') !== 'true') await users.click();
  const bobRow = alice
    .getByRole('button', { name: `Message ${BOB.username}` })
    .locator('xpath=ancestor::div[contains(@class,"cursor-pointer")]');
  await bobRow
    .getByText(BOB.username, { exact: true })
    .evaluate((el) => (el as HTMLElement).click());
  await alice.getByRole('button', { name: 'Profile options' }).click({ timeout: 15_000 });
  await alice.getByRole('button', { name: 'Report Profile' }).click();
  const dialog = alice.getByRole('dialog', { name: /Report Profile/ });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText(`@${BOB.username}`)).toBeVisible();
  await alice.getByLabel('Additional details (optional)').fill(`browser report ${Date.now()}`);
  await dialog.getByRole('button', { name: 'Submit report' }).click();
  await expect(alice.getByText(`Reported ${BOB.username} to moderators.`)).toBeVisible({ timeout: 15_000 });
});

test('desktop advanced search opens as a split panel and jumps without closing', async () => {
  await alice.keyboard.press('Escape');
  await expect(alice.getByRole('dialog', { name: 'Main menu' })).toHaveCount(0);
  await alice.setViewportSize({ width: 1280, height: 800 });
  const stamp = Date.now();
  const first = `p4 desktop search first ${stamp}`;
  const second = `p4 desktop search second ${stamp}`;
  await send(alice, first);
  await expect(alice.getByText(first)).toBeVisible({ timeout: 15_000 });
  await send(alice, second);
  await expect(alice.getByText(second)).toBeVisible({ timeout: 15_000 });

  const chatColumn = alice.locator('.orbit-conversation');
  const beforeBox = await chatColumn.boundingBox();
  expect(beforeBox).not.toBeNull();

  await alice.getByRole('button', { name: 'Advanced filters' }).click();
  const panel = alice.getByRole('complementary', { name: 'Advanced Filters' });
  await expect(panel).toBeVisible();
  const afterBox = await chatColumn.boundingBox();
  const panelBox = await panel.boundingBox();
  expect(afterBox).not.toBeNull();
  expect(panelBox).not.toBeNull();
  expect(afterBox!.width).toBeLessThan(beforeBox!.width - 50);
  expect(afterBox!.x + afterBox!.width).toBeLessThanOrEqual(panelBox!.x + 2);

  const searchInput = panel.getByLabel('Filter messages...');
  await searchInput.fill(`desktop search second ${stamp}`);
  await panel.getByRole('button', { name: 'Search', exact: true }).click();
  const result = panel.locator('[data-result-id]').filter({ hasText: second }).first();
  await expect(result).toBeVisible({ timeout: 15_000 });
  const messageId = await result.getAttribute('data-result-id');
  expect(messageId).toBeTruthy();
  await result.click();
  await expect(alice.locator(`[data-message-id="${messageId}"]`).locator('..')).toHaveClass(/animate-message-highlight/, { timeout: 10_000 });
  await expect(panel).toBeVisible();
  await expect(searchInput).toHaveValue(`desktop search second ${stamp}`);

  await panel.getByRole('button', { name: 'Close search' }).click();
  await expect(alice.getByRole('complementary', { name: 'Advanced Filters' })).toHaveCount(0);
  const restoredBox = await chatColumn.boundingBox();
  expect(restoredBox).not.toBeNull();
  expect(Math.abs(restoredBox!.width - beforeBox!.width)).toBeLessThan(4);
});

test('mobile advanced search is full screen and Back restores the filters and results', async () => {
  await alice.setViewportSize({ width: 390, height: 844 });
  const stamp = Date.now();
  // The preceding ordering, forwarding and search journeys share this account.
  // Let their ten-second message window expire before starting a new search.
  await alice.waitForTimeout(11_000);
  const target = `p4 mobile search target ${stamp}`;
  await send(alice, target);
  await expect(alice.getByText(target)).toBeVisible({ timeout: 15_000 });

  await alice.getByRole('button', { name: 'Advanced filters' }).click();
  const panel = alice.getByRole('complementary', { name: 'Advanced Filters' });
  await expect(panel).toBeVisible();
  const panelBox = await panel.boundingBox();
  expect(panelBox).not.toBeNull();
  expect(Math.abs(panelBox!.x)).toBeLessThan(2);
  expect(Math.abs(panelBox!.y)).toBeLessThan(2);
  expect(panelBox!.width).toBeGreaterThanOrEqual(388);
  expect(panelBox!.height).toBeGreaterThanOrEqual(840);
  const overflow = await alice.evaluate(() => ({
    doc: document.documentElement.scrollWidth - window.innerWidth,
    panel: (() => {
      const el = document.querySelector('aside[aria-label="Advanced Filters"]') as HTMLElement | null;
      return el ? el.scrollWidth - el.clientWidth : 0;
    })(),
  }));
  expect(overflow.doc).toBeLessThanOrEqual(1);
  expect(overflow.panel).toBeLessThanOrEqual(1);

  const searchInput = panel.getByLabel('Filter messages...');
  await searchInput.fill(`mobile search target ${stamp}`);
  await panel.getByRole('button', { name: 'Search', exact: true }).click();
  const result = panel.locator('[data-result-id]').filter({ hasText: target }).first();
  await expect(result).toBeVisible({ timeout: 15_000 });

  await panel.getByRole('button', { name: /^After:/ }).click();
  await panel.locator('input[type="date"]').fill('2020-01-01');
  await expect(panel.locator('[data-result-id]').filter({ hasText: target }).first()).toBeVisible({ timeout: 15_000 });

  const messageId = await result.getAttribute('data-result-id');
  await result.click();
  await expect(alice.getByRole('complementary', { name: 'Advanced Filters' })).toHaveCount(0);
  await expect(alice).toHaveURL(/message=/);
  await expect(alice.locator(`[data-message-id="${messageId}"]`).locator('..')).toHaveClass(/animate-message-highlight/, { timeout: 10_000 });
  await expect(alice.locator(`[data-message-id="${messageId}"]`)).toBeInViewport();
  const targetBox = await alice.locator(`[data-message-id="${messageId}"]`).boundingBox();
  expect(targetBox).not.toBeNull();
  expect(targetBox!.y).toBeGreaterThanOrEqual(0);
  expect(targetBox!.y).toBeLessThan(844);

  await alice.goBack();
  const restored = alice.getByRole('complementary', { name: 'Advanced Filters' });
  await expect(restored).toBeVisible({ timeout: 15_000 });
  await expect(restored.getByLabel('Filter messages...')).toHaveValue(`mobile search target ${stamp}`);
  await expect(restored.getByRole('button', { name: /^After:/ })).toContainText('2020-01-01');
  await expect(restored.locator('[data-result-id]').filter({ hasText: target }).first()).toBeVisible();
  await restored.getByRole('button', { name: 'Close search' }).click();
  await alice.setViewportSize({ width: 1280, height: 800 });
});

test('reporting a message from the menu shows the complaint in My Complaints after refresh', async () => {
  const text = `p4 report me ${Date.now()}`;
  await send(bob, text);
  await expect(alice.getByText(text)).toBeVisible({ timeout: 15_000 });

  await openMenu(alice, text);
  await alice.getByRole('button', { name: 'Report', exact: true }).click();
  const dialog = alice.getByRole('dialog', { name: /Report message/ });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText(text)).toBeVisible();
  await expect(dialog.getByText(/@qabob/)).toBeVisible();
  const submit = dialog.getByRole('button', { name: 'Submit Report' });
  await expect(submit).toBeDisabled();
  await dialog.getByLabel('Reason').selectOption('harassment');
  await expect(submit).toBeEnabled();
  await dialog.getByLabel('Additional details (optional)').fill(`details ${Date.now()}`);
  await submit.click();
  await expect(dialog.getByRole('status')).toContainText(/reported/i, { timeout: 15_000 });
  await dialog.getByRole('button', { name: 'Close', exact: true }).first().click();
  await expect(dialog).toHaveCount(0);

  // Reporting the same message again gives a clear duplicate response.
  await alice.reload();
  await expect(messageInput(alice)).toBeEnabled({ timeout: 30_000 });
  await expect(alice.getByText(text)).toBeVisible({ timeout: 15_000 });
  await openMenu(alice, text);
  await alice.getByRole('button', { name: 'Report', exact: true }).click();
  const duplicateDialog = alice.getByRole('dialog', { name: /Report message/ });
  await duplicateDialog.getByLabel('Reason').selectOption('harassment');
  await duplicateDialog.getByRole('button', { name: 'Submit Report' }).click();
  await expect(duplicateDialog.getByRole('status')).toContainText(/already reported/i, { timeout: 15_000 });
  await duplicateDialog.getByRole('button', { name: 'Close', exact: true }).first().click();

  // The complaint is still in My Complaints after a refresh and shows its context.
  await alice.reload();
  await expect(messageInput(alice)).toBeEnabled({ timeout: 30_000 });
  await alice.getByRole('button', { name: 'Open menu' }).click();
  await alice.getByRole('button', { name: 'My Complaints' }).click();
  const complaintButton = alice.locator('button').filter({ hasText: text }).first();
  await expect(complaintButton).toBeVisible({ timeout: 15_000 });
  await expect(complaintButton).toContainText(/Harassment or bullying/i);
  await expect(complaintButton).toContainText(/Room: general/i);
  await complaintButton.click();
  await expect(alice.getByText('Reported message')).toBeVisible();
  const detailSection = alice.locator('section').filter({ hasText: 'Reported message' }).first();
  await expect(detailSection.getByText(text, { exact: true })).toBeVisible();
});

async function openSidebar(page: Page) {
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Open menu' }).click();
  const menu = page.getByRole('dialog', { name: 'Main menu' });
  await expect(menu).toBeVisible();
  // The sidebar keeps its last panel across close/open. Return to the menu first.
  const back = menu.getByRole('button', { name: 'Go back' });
  if (await back.count()) await back.click();
  return menu;
}

test('Help / FAQ, Terms & Privacy, and About sidebar panels work on desktop', async () => {
  await alice.setViewportSize({ width: 1280, height: 800 });
  const menu = await openSidebar(alice);

  // Help / FAQ: search, expand/collapse, category filter, empty state.
  await menu.getByRole('button', { name: 'Help / FAQ' }).click();
  const search = menu.getByLabel('Search help questions');
  await expect(search).toBeVisible();
  await search.fill('create a room');
  const roomQuestion = menu.getByRole('button', { name: /How do I create a room\?/ });
  await expect(roomQuestion).toBeVisible();
  await expect(menu.getByRole('button', { name: /How do I update my profile picture\?/ })).toHaveCount(0);
  await roomQuestion.click();
  await expect(roomQuestion).toHaveAttribute('aria-expanded', 'true');
  await expect(menu.getByText(/Open Rooms from the main menu and click Create Room/)).toBeVisible();
  await roomQuestion.click();
  await expect(roomQuestion).toHaveAttribute('aria-expanded', 'false');
  await search.fill('');
  await menu.getByRole('button', { name: 'Troubleshooting', exact: true }).click();
  await expect(menu.getByRole('button', { name: /Why are my messages not loading\?/ })).toBeVisible();
  await search.fill('zzzz-no-match');
  await expect(menu.getByText('No questions match your search')).toBeVisible();
  await menu.getByRole('button', { name: 'Show all questions' }).click();
  await expect(menu.getByRole('button', { name: /How do I create a room\?/ })).toBeVisible();
  await menu.getByRole('button', { name: 'Go back' }).click();

  // Terms & Privacy Policy.
  await menu.getByRole('button', { name: 'Terms & Privacy Policy' }).click();
  await expect(menu.getByRole('heading', { name: 'Terms of Service' })).toBeVisible();
  await expect(menu.getByRole('heading', { name: 'Privacy Policy' })).toBeVisible();
  await expect(menu.getByRole('heading', { name: 'Community Guidelines' })).toBeVisible();
  await expect(menu.getByText(/Last updated: \d{4}-\d{2}-\d{2}/)).toBeVisible();
  await expect(menu.getByText(/Review by the application owner or legal counsel/i).first()).toBeVisible();
  await menu.getByRole('button', { name: 'Go back' }).click();

  // About and What's New.
  await menu.getByRole('button', { name: 'About', exact: true }).click();
  await expect(menu.getByRole('heading', { name: 'Orbit' })).toBeVisible();
  await expect(menu.getByText(/Version \d+\.\d+\.\d+/).first()).toBeVisible();
  await expect(menu.getByRole('heading', { name: "What's New" })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'GitHub repository' })).toHaveAttribute('href', /github\.com\/akshay2172\/online_chats/);
  await menu.getByRole('button', { name: 'Go back' }).click();

  // Report a Problem panel opens too.
  await menu.getByRole('button', { name: 'Report a Problem' }).click();
  await expect(menu.getByLabel('Problem category')).toBeVisible();
  await menu.getByRole('button', { name: 'Go back' }).click();
  await menu.getByRole('button', { name: 'Close menu' }).click();
});

test('a problem report validates, survives a backend failure, and appears in My Problem Reports', async () => {
  createdReportTitle = `Messages are not loading in DMs ${Date.now()}`;
  await alice.setViewportSize({ width: 1280, height: 800 });
  const menu = await openSidebar(alice);
  await menu.getByRole('button', { name: 'Report a Problem' }).click();

  // Empty required fields are rejected.
  await menu.getByRole('button', { name: 'Submit Problem Report' }).click();
  await expect(menu.getByRole('alert')).toContainText('Select a problem category.');

  await menu.getByLabel('Problem category').selectOption('bug_technical');
  await menu.getByLabel('Problem title').fill(createdReportTitle);
  await menu.getByLabel('Problem description').fill('After I refresh the page, my direct messages do not load at all.');
  await menu.getByLabel('Steps to reproduce (optional)').fill('1. Open a direct conversation\n2. Send a message\n3. Refresh the page');
  await menu.getByLabel('Expected behaviour (optional)').fill('Messages should appear.');
  await menu.getByLabel('Actual behaviour (optional)').fill('The list is empty.');
  await menu.locator('#problem-screenshots').setInputFiles({
    name: 'bug.png',
    mimeType: 'image/png',
    buffer: Buffer.from(SCREENSHOT_PNG_BASE64, 'base64'),
  });
  await expect(menu.getByText('bug.png')).toBeVisible();
  await expect(menu.getByText(/Diagnostic information sent with this report/)).toBeVisible();

  // The first submit fails; no false success and all data stays in the form.
  let failOnce = true;
  await alice.route('**/api/problem-reports', async (route) => {
    if (route.request().method() === 'POST' && failOnce) {
      failOnce = false;
      await route.abort('failed');
    } else {
      await route.continue();
    }
  });
  const submit = menu.getByRole('button', { name: 'Submit Problem Report' });
  await submit.click();
  await expect(menu.getByRole('alert')).toContainText(/Failed to fetch|Could not submit/i);
  await expect(menu.getByLabel('Problem title')).toHaveValue(createdReportTitle);
  await expect(menu.getByLabel('Problem description')).toHaveValue(/direct messages do not load/);
  await expect(menu.getByText('bug.png')).toBeVisible();
  await expect(menu.getByText('Report submitted')).toHaveCount(0);

  // Retry after the backend is reachable again.
  await submit.click();
  await expect(menu.getByText('Report submitted')).toBeVisible({ timeout: 15_000 });
  createdReportId = (await menu.locator('.font-mono').innerText()).trim();
  expect(createdReportId).toMatch(/^PR-\d{8}-[A-F0-9]{6}$/);
  await alice.unroute('**/api/problem-reports');

  await menu.getByRole('button', { name: 'View My Problem Reports' }).click();
  await expect(menu.getByText(createdReportId)).toBeVisible({ timeout: 15_000 });
  const reportButton = menu.locator('button').filter({ hasText: createdReportTitle }).first();
  await expect(reportButton).toContainText('Pending');
  await reportButton.click();
  await expect(menu.getByRole('heading', { name: createdReportTitle })).toBeVisible();
  await expect(menu.getByText(/After I refresh the page, my direct messages do not load at all\./)).toBeVisible();
  await expect(menu.getByText('No public response yet.')).toBeVisible();
  await expect(menu.getByRole('img', { name: 'bug.png' })).toBeVisible({ timeout: 15_000 });
  await menu.getByRole('button', { name: 'Back to my reports' }).click();
  await expect(menu.getByText(createdReportId)).toBeVisible();
  await menu.getByRole('button', { name: 'Close menu' }).click();
});

test('a platform administrator investigates a report and the reporter sees only the public update', async ({ browser }) => {
  const internalNote = `INTERNAL-${Date.now()}`;
  const publicReply = `PUBLIC-${Date.now()}`;
  const adminUser = {
    username: OWNER_USERNAME,
    email: `${OWNER_USERNAME}@qa.test`,
    password: 'Passw0rd!2345',
    displayName: 'Owner',
  };
  const adminSession = await signIn(browser, adminUser);
  const admin = adminSession.page;
  try {
    const menu = await openSidebar(admin);
    await expect(menu.getByRole('button', { name: 'Problem Reports Management' })).toBeVisible();
    await menu.getByRole('button', { name: 'Problem Reports Management' }).click();
    await menu.getByLabel('Search reports').fill(createdReportId);
    const card = menu.locator('button').filter({ hasText: createdReportId }).first();
    await expect(card).toBeVisible({ timeout: 15_000 });
    await card.click();
    await expect(menu.getByText(/After I refresh the page, my direct messages do not load at all\./)).toBeVisible();
    await menu.getByLabel('Status', { exact: true }).selectOption('under_review');
    await menu.getByLabel('Assigned platform administrator (username)').fill(adminUser.username);
    await menu.getByLabel('Add internal investigation note').fill(internalNote);
    await menu.getByLabel('Add public response to reporter').fill(publicReply);
    await menu.getByRole('button', { name: 'Save changes' }).click();
    await expect(menu.getByRole('status')).toContainText('Report updated.');
    await expect(menu.getByText(internalNote).first()).toBeVisible();
    await expect(menu.getByText(/status changed/i).first()).toBeVisible();
  } finally {
    await adminSession.context.close();
  }

  await alice.reload();
  await expect(messageInput(alice)).toBeEnabled({ timeout: 30_000 });
  const menu = await openSidebar(alice);
  await menu.getByRole('button', { name: 'My Problem Reports' }).click();
  const reportButton = menu.locator('button').filter({ hasText: createdReportTitle }).first();
  await expect(reportButton).toContainText('Under Review', { timeout: 15_000 });
  await reportButton.click();
  await expect(menu.getByText(publicReply)).toBeVisible({ timeout: 15_000 });
  await expect(menu.getByText('INTERNAL-')).toHaveCount(0);
  await menu.getByRole('button', { name: 'Close menu' }).click();
});

test('problem report admin APIs reject normal users and report ownership is enforced', async ({ request: apiRequest }) => {
  const unauthAdmin = await apiRequest.get(`${API_URL}/api/problem-reports/admin`);
  expect(unauthAdmin.status()).toBe(401);
  const aliceAdmin = await aliceContext.request.get(`${API_URL}/api/problem-reports/admin`);
  expect(aliceAdmin.status()).toBe(403);
  const alicePatch = await aliceContext.request.patch(`${API_URL}/api/problem-reports/admin/${createdReportId}`, {
    data: { status: 'resolved' },
    headers: { Origin: 'http://localhost:3000' },
  });
  expect(alicePatch.status()).toBe(403);

  const bobTitle = `Bob API report ${Date.now()}`;
  const bobCreate = await bobContext.request.post(`${API_URL}/api/problem-reports`, {
    data: { category: 'bug_technical', title: bobTitle, description: 'Bob creates this report through the API.' },
    headers: { Origin: 'http://localhost:3000' },
  });
  expect(bobCreate.status()).toBe(201);
  const bobBody = await bobCreate.json();
  const bobId = bobBody.report.id;
  const aliceRead = await aliceContext.request.get(`${API_URL}/api/problem-reports/mine/${bobId}`);
  expect([403, 404]).toContain(aliceRead.status());
  const bobRead = await bobContext.request.get(`${API_URL}/api/problem-reports/mine/${bobId}`);
  expect(bobRead.status()).toBe(200);

  await alice.reload();
  await expect(messageInput(alice)).toBeEnabled({ timeout: 30_000 });
  const menu = await openSidebar(alice);
  await expect(menu.getByRole('button', { name: 'Problem Reports Management' })).toHaveCount(0);
  await expect(menu.getByRole('button', { name: 'My Problem Reports' })).toBeVisible();
  await menu.getByRole('button', { name: 'Close menu' }).click();
});

test('mobile sidebar help and problem reporting fit the viewport without horizontal overflow', async () => {
  await alice.setViewportSize({ width: 390, height: 844 });
  await alice.reload();
  await expect(messageInput(alice)).toBeEnabled({ timeout: 30_000 });
  const menu = await openSidebar(alice);
  await alice.keyboard.press('Escape');
  await alice.getByRole('button', { name: 'Open menu' }).click();
  await expect(menu).toBeVisible();

  const expectNoOverflow = async () => {
    const overflow = await alice.evaluate(() => ({
      doc: document.documentElement.scrollWidth - window.innerWidth,
      menu: (() => {
        const drawer = document.querySelector('div[role="dialog"][aria-label="Main menu"] > div:nth-child(2)') as HTMLElement | null;
        return drawer ? drawer.scrollWidth - drawer.clientWidth : 0;
      })(),
    }));
    expect(overflow.doc).toBeLessThanOrEqual(1);
    expect(overflow.menu).toBeLessThanOrEqual(1);
  };

  await expectNoOverflow();
  for (const label of ['Help / FAQ', 'Report a Problem', 'Terms & Privacy Policy', 'About']) {
    await menu.getByRole('button', { name: label, exact: true }).click();
    await expectNoOverflow();
    const back = menu.getByRole('button', { name: 'Go back' });
    await back.scrollIntoViewIfNeeded();
    await back.click();
    await expectNoOverflow();
  }

  const mobileTitle = `Mobile report ${Date.now()}`;
  await menu.getByRole('button', { name: 'Report a Problem' }).click();
  await menu.getByLabel('Problem category').selectOption('ui_design');
  await menu.getByLabel('Problem title').fill(mobileTitle);
  await menu.getByLabel('Problem description').fill('Buttons overlap on a narrow mobile screen.');
  await menu.getByRole('button', { name: 'Submit Problem Report' }).click();
  await expect(menu.getByText('Report submitted')).toBeVisible({ timeout: 15_000 });
  await menu.getByRole('button', { name: 'View My Problem Reports' }).click();
  const card = menu.locator('button').filter({ hasText: mobileTitle }).first();
  await expect(card).toBeVisible({ timeout: 15_000 });
  await card.click();
  await expect(menu.getByRole('heading', { name: mobileTitle })).toBeVisible();
  await expectNoOverflow();
  await menu.getByRole('button', { name: 'Back to my reports' }).click();
  await expect(menu.getByText(mobileTitle)).toBeVisible();
  await menu.getByRole('button', { name: 'Go back' }).click();
  await expect(menu.getByRole('button', { name: 'Help / FAQ' })).toBeVisible();
  await menu.getByRole('button', { name: 'Close menu' }).click();
  await alice.setViewportSize({ width: 1280, height: 800 });
});

test('shared DM appearance previews locally, applies on desktop and resets on mobile', async () => {
  const picker = (page: Page) => page.getByRole('dialog', { name: 'Chat Appearance' });
  async function showPicker(page: Page) {
    await page.getByLabel('Conversation menu').click();
    await page.getByRole('button', { name: 'Chat Appearance' }).click();
    await expect(picker(page)).toBeVisible();
  }
  for (const [page, partner] of [[alice, BOB], [bob, ALICE]] as const) {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/room/general');
    await expect(messageInput(page)).toBeEnabled();
    await page.getByRole('button', { name: 'Message ' + partner.username, exact: true }).click();
    await expect(page.getByLabel('Conversation menu')).toBeVisible();
  }
  await bob.setViewportSize({ width: 375, height: 700 });
  const wallpaper = (page: Page) => page.locator('[style*="planet-01.webp"]:not(dialog *)');
  await showPicker(alice);
  await picker(alice).getByRole('button', { name: 'Galaxy', exact: true }).click();
  await picker(alice).getByRole('button', { name: 'Blue Orbit' }).click();
  await expect(wallpaper(bob)).toHaveCount(0);
  await picker(alice).getByText('Apply Background').click();
  for (const page of [alice, bob]) await expect(wallpaper(page)).toHaveCount(1);
  await showPicker(bob);
  await expect(picker(bob).getByRole('button', { name: 'Blue Orbit' })).toHaveAttribute('aria-pressed', 'true');
  await picker(bob).getByText('Reset to Default').click();
  await picker(bob).getByText('Apply Background').click();
  for (const page of [alice, bob]) await expect(wallpaper(page)).toHaveCount(0);
});

test('room appearance is restricted in Rooms and shared with ordinary viewers', async ({ browser }) => {
  const staff = await signIn(browser, { username: 'qadave', email: 'qadave@qa.test', password: ALICE.password, displayName: 'Dave' });
  try {
    for (const page of [alice, staff.page]) {
      await page.goto('/room/general');
      await expect(messageInput(page)).toBeEnabled();
      await page.getByRole('button', { name: 'Open menu' }).click();
      await page.getByRole('button', { name: 'Rooms', exact: true }).click();
    }
    await expect(alice.getByRole('button', { name: /Chat Appearance/ })).toHaveCount(0);
    const button = staff.page.getByRole('button', { name: /Chat Appearance/ });
    await button.click();
    const dialog = staff.page.getByRole('dialog', { name: 'Chat Appearance' });
    await dialog.getByRole('button', { name: 'Light Waves' }).click();
    await dialog.getByText('Apply Background').click();
    const background = alice.locator('[style*="waves-01.webp"]');
    await expect(background).toHaveCount(1);
    await alice.reload();
    await expect(background).toHaveCount(1);
    await button.click();
    await dialog.getByText('Reset to Default').click();
    await dialog.getByText('Apply Background').click();
    await expect(background).toHaveCount(0);
  } finally {
    await staff.context.close();
  }
});

test('a narrow DM can send, open more reactions, dismiss and return to the list', async () => {
  for (const [page, peer] of [[alice, BOB], [bob, ALICE]] as const) {
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto('/room/general');
    await expect(messageInput(page)).toBeEnabled();
    await page.getByRole('button', { name: 'Message ' + peer.username, exact: true }).click();
    await expect(page.getByRole('textbox', { name: 'Direct message', exact: true })).toBeVisible();
  }
  await alice.setViewportSize({ width: 320, height: 568 });
  const input = alice.getByRole('textbox', { name: 'Direct message', exact: true });
  const text = 'qa' + Date.now() + 'a'.repeat(110);
  await input.fill(text);
  await alice.getByRole('button', { name: 'Send direct message' }).click();
  await expect(bob.getByText(text, { exact: true }).first()).toBeVisible();
  const bubble = alice.locator('.orbit-dm-bubble').filter({ hasText: text }).last();
  await bubble.hover();
  await bubble.getByRole('button', { name: 'Direct message options' }).click();
  await alice.getByRole('button', { name: 'More reactions' }).click();
  const picker = alice.getByRole('dialog', { name: 'More reactions' });
  await expect(picker.locator('.EmojiPickerReact')).toBeVisible();
  await expect(picker).toBeInViewport({ ratio: 0.99 });
  await alice.keyboard.press('Escape');
  await expect(picker).toBeHidden();
  await input.fill('Unsent draft');
  await alice.setViewportSize({ width: 320, height: 312 });
  await expect(input).toBeInViewport({ ratio: 0.99 });
  await expect(input).toHaveValue('Unsent draft');
  await alice.getByRole('button', { name: 'Go back', exact: true }).click();
  await expect(alice.getByLabel('Search conversations')).toBeVisible();
});
