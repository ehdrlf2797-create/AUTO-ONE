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


    test('generates distinct valid combinations, bulk-saves them, and restores them after reload', async ({ page }) => {
      await page.goto(baseURL, { waitUntil: 'domcontentloaded' });
      await page.locator('#sideNav button[data-page="generator"]').click();
      await page.locator('#quantity').selectOption('3');
      await page.locator('#generateBtn').click();

      const resultRows = page.locator('#results .result-row');
      await expect(resultRows).toHaveCount(3);
      const combinations = [];
      for (const row of await resultRows.all()) {
        const text = await row.locator('.result-balls').innerText();
        const numbers = text.match(/\d+/g).map(Number);
        expect(numbers).toHaveLength(6);
        expect(new Set(numbers).size).toBe(6);
        expect(numbers.every(number => Number.isInteger(number) && number >= 1 && number <= 45)).toBeTruthy();
        combinations.push([...numbers].sort((a, b) => a - b).join('-'));
      }
      expect(new Set(combinations).size).toBe(3);

      const saveAll = page.locator('#saveAllResultsBtn');
      await expect(saveAll).toBeEnabled();
      await saveAll.click();
      await expect(saveAll).toBeDisabled();

      const storedBeforeReload = await page.evaluate(() => JSON.parse(localStorage.getItem('lucky645_saved::local') || '[]'));
      expect(storedBeforeReload).toHaveLength(3);
      expect(storedBeforeReload.map(entry => entry.numbers.join('-')).sort()).toEqual([...combinations].sort());

      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.locator('#sideNav button[data-page="saved"]').click();
      await expect(page.locator('#savedCount')).toContainText('3 조합');
      await expect(page.locator('#savedList .result-row')).toHaveCount(3);
      const storedAfterReload = await page.evaluate(() => JSON.parse(localStorage.getItem('lucky645_saved::local') || '[]'));
      expect(storedAfterReload).toHaveLength(3);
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
