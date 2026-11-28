'use strict';

const { test, expect } = require('@playwright/test');

const urls = (process.env.LUCKY645_URLS || 'https://auto-one-lucky645.vercel.app,https://lucky645-seven.vercel.app')
  .split(',')
  .map(value => value.trim())
  .filter(Boolean);

for (const baseURL of urls) {
  test.describe(`LUCKY 645 live smoke: ${baseURL}`, () => {
    test('loads the app shell and all nine navigation destinations', async ({ page }) => {
      const response = await page.goto(baseURL, { waitUntil: 'domcontentloaded' });
      expect(response, 'the homepage must return a document response').not.toBeNull();
      expect(response.status(), 'homepage HTTP status').toBeLessThan(400);
      await expect(page).toHaveTitle(/LUCKY 645/i);
      await expect(page.locator('#dataStatus')).toBeVisible();

      const nav = page.locator('#sideNav');
      await expect(nav.locator('button[data-page]')).toHaveCount(9);
      for (const button of await nav.locator('button[data-page]').all()) {
        const target = await button.getAttribute('data-page');
        await expect(page.locator(`#page-${target}`), `page container for ${target}`).toHaveCount(1);
      }
    });

    test('opens number generation and exposes bulk-save controls', async ({ page }) => {
      await page.goto(baseURL, { waitUntil: 'domcontentloaded' });
      await page.locator('#sideNav button[data-page="generator"]').click();
      await expect(page.locator('#page-generator')).toHaveClass(/active/);
      await expect(page.locator('#generateBtn')).toBeVisible();
      await expect(page.locator('#saveAllResultsBtn')).toBeVisible();
      await expect(page.locator('#quantity')).toBeVisible();
    });

    test('opens research and simulation sections without a navigation error', async ({ page }) => {
      await page.goto(baseURL, { waitUntil: 'domcontentloaded' });
      for (const target of ['simulation', 'research', 'analytics', 'saved', 'checker', 'history']) {
        await page.locator(`#sideNav button[data-page="${target}"]`).click();
        await expect(page.locator(`#page-${target}`), `${target} section should activate`).toHaveClass(/active/);
      }
    });
  });
}
