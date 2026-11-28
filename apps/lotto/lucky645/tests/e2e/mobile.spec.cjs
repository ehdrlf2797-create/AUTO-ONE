'use strict';

const { test, expect } = require('@playwright/test');

const urls = (process.env.LUCKY645_URLS || 'https://auto-one-lucky645.vercel.app,https://lucky645-seven.vercel.app')
  .split(',').map(value => value.trim()).filter(Boolean);

for (const baseURL of urls) {
  test(`LUCKY 645 mobile layout and primary actions: ${baseURL}`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(baseURL, { waitUntil: 'domcontentloaded' });

    await expect(page.locator('#mobileNav')).toBeVisible();
    await expect(page.locator('.sidebar')).toBeHidden();
    await expect(page.locator('#mobileNav button[data-page]')).toHaveCount(9);

    for (const target of ['home', 'generator', 'stats', 'analytics', 'simulation', 'research', 'checker', 'saved', 'history']) {
      await page.locator(`#mobileNav button[data-page="${target}"]`).click();
      await expect(page.locator(`#page-${target}`)).toHaveClass(/active/);
      const overflow = await page.evaluate(() => ({
        viewport: window.innerWidth,
        document: document.documentElement.scrollWidth,
        body: document.body.scrollWidth
      }));
      expect(overflow.document, `${target} page must not cause horizontal document overflow: ${JSON.stringify(overflow)}`).toBeLessThanOrEqual(overflow.viewport + 1);
      expect(overflow.body, `${target} page must not cause horizontal body overflow: ${JSON.stringify(overflow)}`).toBeLessThanOrEqual(overflow.viewport + 1);
    }

    await page.locator('#mobileNav button[data-page="generator"]').click();
    await page.locator('#quantity').selectOption('3');
    await page.locator('#generateBtn').click();
    await expect(page.locator('#results .result-row')).toHaveCount(3);
    await expect(page.locator('#saveAllResultsBtn')).toBeEnabled();

    await page.locator('#mobileNav button[data-page="analytics"]').click();
    await page.locator('#portfolioSimulationCount').selectOption('1000');
    await page.locator('#runPortfolioSimulationBtn').click();
    await expect(page.locator('#portfolioSimulationOutput')).toContainText('1,000회', { timeout: 30_000 });
    await expect(page.locator('#runPortfolioSimulationBtn')).toBeEnabled();
  });
}
