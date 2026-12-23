import { test, expect } from '@playwright/test';

test('registration password visibility is reversible without losing the value', async ({ page }) => {
    await page.goto('/');
    const create = page.locator('button:visible').filter({ hasText: /^Create account$/i }).first();
    await create.click();
    const password = page.locator('#signup-password');
    await expect(password).toHaveAttribute('type', 'password');
    await password.fill('example-password-123');
    await page.getByRole('button', { name: 'Show password' }).click();
    await expect(password).toHaveAttribute('type', 'text');
    await expect(password).toHaveValue('example-password-123');
    await page.getByRole('button', { name: 'Hide password' }).click();
    await expect(password).toHaveAttribute('type', 'password');
    await expect(password).toHaveValue('example-password-123');
    await expect(page.getByRole('heading', { name: 'Create Account' })).toBeVisible();
});
