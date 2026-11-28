'use strict';

const { test, expect } = require('@playwright/test');

const urls = (process.env.LUCKY645_URLS || 'https://auto-one-lucky645.vercel.app,https://lucky645-seven.vercel.app')
  .split(',').map(value => value.trim()).filter(Boolean);

for (const baseURL of urls) {
  test(`LUCKY 645 backtest and financial history integrity: ${baseURL}`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto(baseURL, { waitUntil: 'domcontentloaded' });
    await page.locator('#sideNav button[data-page="generator"]').click();
    await page.locator('#quantity').selectOption('1');
    await page.locator('#generateBtn').click();
    await expect(page.locator('#results .result-row')).toHaveCount(1);
    await page.locator('#saveAllResultsBtn').click();
    await expect(page.locator('#saveAllResultsBtn')).toBeDisabled();

    const status = page.locator('#dataStatus');
    await expect.poll(async () => (await status.innerText()).trim(), { timeout: 90_000 }).not.toContain('연결 중');
    const statusText = await status.innerText();
    const statusDetail = await status.getAttribute('title');
    expect(statusText, statusDetail || 'historical data is incomplete').toMatch(/회 전체/);

    const financialAudit = await page.evaluate(() => {
      const cached = JSON.parse(localStorage.getItem('lucky645_draws_cache_v1') || '[]');
      return {
        count: cached.length,
        missingSales: cached.filter(draw => draw.totalSales == null).length,
        missingPayout: cached.filter(draw => draw.totalPrizePayout == null).length
      };
    });
    expect(financialAudit.count).toBeGreaterThanOrEqual(1000);
    expect(financialAudit.missingSales).toBe(0);
    expect(financialAudit.missingPayout).toBe(0);

    await page.locator('#sideNav button[data-page="saved"]').click();
    await page.locator('#savedBacktestRange').selectOption('100');
    await page.locator('#runSavedBacktestBtn').click();
    await expect(page.locator('#savedBacktestOutput')).toContainText('100건', { timeout: 15_000 });
    const firstResult = await page.locator('#savedBacktestOutput').innerText();
    expect(firstResult).toContain('최근 100회');

    await page.locator('#savedBacktestRange').selectOption('250');
    await page.locator('#runSavedBacktestBtn').click();
    await expect(page.locator('#savedBacktestOutput')).toContainText('250건', { timeout: 15_000 });
    const secondResult = await page.locator('#savedBacktestOutput').innerText();
    expect(secondResult).toContain('최근 250회');
    expect(secondResult).not.toEqual(firstResult);
  });
}
