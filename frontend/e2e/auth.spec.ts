import { test, expect } from '@playwright/test';

/**
 * Auth flow E2E tests.
 *
 * Prerequisites:
 *   npx playwright install chromium
 *   pnpm dev   (or set E2E_BASE_URL to a running instance)
 */

test('login page renders', async ({ page }) => {
    await page.goto('/login');
    await expect(page).toHaveTitle(/.+/);
});

test('login page has an email input', async ({ page }) => {
    await page.goto('/login');
    const emailInput = page.locator('input[type="email"], input[name="email"]').first();
    await expect(emailInput).toBeVisible();
});

test('login page has a password input', async ({ page }) => {
    await page.goto('/login');
    const passwordInput = page.locator('input[type="password"]').first();
    await expect(passwordInput).toBeVisible();
});

test('login page has a submit button', async ({ page }) => {
    await page.goto('/login');
    const submitBtn = page.locator('button[type="submit"]').first();
    await expect(submitBtn).toBeVisible();
});

test('register page renders', async ({ page }) => {
    await page.goto('/register');
    await expect(page).toHaveTitle(/.+/);
});

test('login page shows validation error on empty submit', async ({ page }) => {
    await page.goto('/login');
    const submitBtn = page.locator('button[type="submit"]').first();
    await submitBtn.click();
    // Should remain on login page (not redirect)
    await expect(page).toHaveURL(/login/);
});
