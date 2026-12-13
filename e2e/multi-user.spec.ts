// Phase 2 browser tests: two independent Chromium contexts, real app, real backend.
// Run: npx playwright test
import { test, expect, request, Browser, BrowserContext, Page } from '@playwright/test';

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
  await page.getByRole('button', { name: 'Message options' }).first().click();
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
  await bob.getByRole('button', { name: 'Toggle user list' }).click();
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
  await alice.getByRole('button', { name: 'Message options' }).first().click();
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

  await alice.getByRole('button', { name: 'Toggle user list' }).click();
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
