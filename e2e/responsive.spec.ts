import { expect, test, type Locator } from '@playwright/test';

const viewports = [
  [320, 568], [360, 800], [390, 844], [430, 932], [768, 1024],
  [1024, 768], [1366, 768], [1440, 900], [1920, 1080],
  [568, 320], [844, 390], [1180, 820],
];

async function expectInside(control: Locator) {
  await expect(control).toBeVisible();
  await expect.poll(() => control.evaluate(el => {
    const box = el.getBoundingClientRect();
    return box.left >= -1 && box.right <= innerWidth + 1 &&
      box.top >= -1 && box.bottom <= innerHeight + 1;
  })).toBe(true);
}

test.use({ hasTouch: true, isMobile: true, viewport: { width: 320, height: 568 } });

test('guest room controls and emoji picker fit on touch screens', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Continue as guest' }).first().tap();
  await page.locator('#guest-username').fill('visitor' + Date.now().toString(36));
  await page.getByRole('group').getByRole('button', { name: /other/i }).tap();
  await page.locator('#guest-country').selectOption({ index: 1 });
  await page.getByRole('button', { name: /Join Chat Room/ }).tap();
  await expect(page).toHaveURL(/\/room\/general$/);
  const composer = page.getByPlaceholder(/Type a message/);
  await expect(composer).toBeEnabled();
  await composer.fill('Unsent draft');
  for (const [width, height] of viewports) {
    await page.setViewportSize({ width, height });
    await expectInside(composer);
    await expectInside(page.getByRole('button', { name: 'Send message', exact: true }));
    await expectInside(page.getByRole('button', { name: 'Open menu', exact: true }));
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  }
  await page.setViewportSize({ width: 320, height: 568 });
  await expect(page.getByLabel('Room history options')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Open direct messages' })).toHaveCount(0);
  await page.getByTitle('Add emoji').tap();
  await expectInside(page.locator('.EmojiPickerReact'));
  await page.keyboard.press('Escape');
  await expect(page.locator('.EmojiPickerReact')).toBeHidden();
  await expect(composer).toHaveValue('Unsent draft');
});

test('an unavailable invite can be retried or left using the keyboard', async ({ page }) => {
  await page.goto('/invite/nonexistent-qa-invite');
  await expect(page.getByRole('main').getByRole('alert')).toBeVisible();
  const retry = page.getByRole('button', { name: 'Try again' });
  await expectInside(retry);
  const response = page.waitForResponse(r => r.url().endsWith('/api/invites/nonexistent-qa-invite'));
  await retry.press('Enter');
  expect((await response).status()).toBe(404);
  await page.getByRole('link', { name: 'Back to Orbit' }).press('Enter');
  await expect(page.getByRole('button', { name: 'Continue as guest' }).first()).toBeVisible();
});
