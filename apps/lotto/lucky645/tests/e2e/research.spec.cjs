'use strict';

const { test, expect } = require('@playwright/test');

const urls = (process.env.LUCKY645_URLS || 'https://auto-one-lucky645.vercel.app,https://lucky645-seven.vercel.app')
  .split(',').map(value => value.trim()).filter(Boolean);

for (const baseURL of urls) {
  test(`LUCKY 645 research execution and persistence: ${baseURL}`, async ({ page }) => {
    test.setTimeout(180_000);
    await page.goto(baseURL, { waitUntil: 'domcontentloaded' });
    await page.locator('#sideNav button[data-page="research"]').click();

    await expect(page.locator('#researchDataStatus')).toHaveText('전체 연속 데이터 확인', { timeout: 90_000 });
    await expect(page.locator('#researchDrawCount')).not.toHaveText('-', { timeout: 10_000 });
    await expect(page.locator('#runResearchBtn')).toBeEnabled();

    await page.locator('#runResearchBtn').click();
    await expect(page.locator('#researchProgressWrap')).toBeVisible();
    await expect(page.locator('#researchRunMessage')).toContainText('연구 완료', { timeout: 150_000 });
    await expect(page.locator('#researchProgressPct')).toHaveText('100%');
    await expect(page.locator('#researchProgressLabel')).toHaveText('연구 완료');
    await expect(page.locator('#researchStrategySummary')).toContainText('100개 전략');
    await expect(page.locator('#researchStrategyResults tbody tr')).toHaveCount(100);
    await expect(page.locator('#researchMonteCarloSummary')).toHaveText('1,000,000회 완료');

    const stored = await page.evaluate(() => ({
      report: JSON.parse(localStorage.getItem('lucky645_research_report_v1::local') || 'null'),
      history: JSON.parse(localStorage.getItem('lucky645_research_history_v1::local') || '[]'),
      candidates: JSON.parse(localStorage.getItem('lucky645_research_candidates_v1::local') || '[]')
    }));
    expect(stored.report).not.toBeNull();
    expect(stored.report.strategyCount).toBe(100);
    expect(stored.report.simulationCount).toBe(1_000_000);
    expect(stored.report.monteCarlo.attempts).toBe(1_000_000);
    expect(stored.report.evaluation.strategies).toHaveLength(100);
    expect(stored.history).toHaveLength(1);
    expect(stored.history[0].runId).toBe(stored.report.runId);
    expect(Array.isArray(stored.candidates)).toBeTruthy();

    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('#sideNav button[data-page="research"]').click();
    await expect(page.locator('#researchStrategySummary')).toContainText('100개 전략', { timeout: 15_000 });
    await expect(page.locator('#researchMonteCarloSummary')).toHaveText('1,000,000회 완료');
    await expect(page.locator('#researchRunMessage')).toContainText('연구 완료');
  });
}
