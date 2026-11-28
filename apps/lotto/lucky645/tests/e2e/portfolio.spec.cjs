'use strict';

const { test, expect } = require('@playwright/test');

const urls = (process.env.LUCKY645_URLS || 'https://auto-one-lucky645.vercel.app,https://lucky645-seven.vercel.app')
  .split(',').map(value => value.trim()).filter(Boolean);

for (const baseURL of urls) {
  test(`LUCKY 645 portfolio simulation executes and renders comparison: ${baseURL}`, async ({ page }) => {
    test.setTimeout(60_000);
    await page.goto(baseURL, { waitUntil: 'domcontentloaded' });
    await page.locator('#sideNav button[data-page="analytics"]').click();

    const button = page.locator('#runPortfolioSimulationBtn');
    const output = page.locator('#portfolioSimulationOutput');
    await expect(button).toBeVisible();
    await expect(button).toBeEnabled();
    await page.locator('#portfolioSimulationCount').selectOption('1000');
    await button.click();

    await expect(output).toContainText('1,000회', { timeout: 30_000 });
    await expect(output).toContainText('무작위 평균 커버리지');
    await expect(output).toContainText('분산형 평균 커버리지');
    await expect(output).toContainText('3개 이상 일치 조합 존재');
    await expect(output).toContainText('4개 이상 일치 조합 존재');
    await expect(output).toContainText('5개 이상 일치 조합 존재');
    await expect(output.locator('table tbody tr')).toHaveCount(5);
    await expect(button).toBeEnabled();
    await expect(output).not.toContainText('오류');
  });
}
