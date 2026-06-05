import { test, expect } from '@playwright/test';

/**
 * Home page E2E tests.
 *
 * Prerequisites:
 *   npx playwright install chromium
 *   pnpm dev   (or set E2E_BASE_URL to a running instance)
 */

test('homepage loads and has a non-empty title', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveTitle(/.+/);
});

test('homepage responds with 200', async ({ page }) => {
    const response = await page.goto('/');
    expect(response?.status()).toBe(200);
});

test('flash-sale navigation link is present', async ({ page }) => {
    await page.goto('/');
    // The nav contains a link to /flash-sale
    const flashSaleLink = page.locator('a[href*="flash-sale"]').first();
    await expect(flashSaleLink).toBeVisible();
});

test('flash-sale listing page loads', async ({ page }) => {
    await page.goto('/flash-sale');
    await expect(page).toHaveTitle(/.+/);
});
