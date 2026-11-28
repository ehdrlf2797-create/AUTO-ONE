'use strict';

const { test, expect } = require('@playwright/test');

const urls = (process.env.LUCKY645_URLS || 'https://auto-one-lucky645.vercel.app,https://lucky645-seven.vercel.app')
  .split(',').map(value => value.trim()).filter(Boolean);

for (const baseURL of urls) {
  test(`LUCKY 645 backtest range recalculation: ${baseURL}`, async ({ page }) => {
    await page.goto(baseURL, { waitUntil: 'domcontentloaded' });
    const csvResponse = await page.request.get(baseURL + '/api/lotto?type=csv');
    const csvBody = await csvResponse.text();
    console.log('CSV proxy diagnostic:', csvResponse.status(), csvResponse.headers()['content-type'], csvBody.slice(0, 700));
    const csvAudit = await page.evaluate(csv => {
      const domain = window.Lucky645DataDomain.createDomain();
      const adapter = window.Lucky645DataSource.createAdapter({ normalizeDraw: domain.normalizeDraw });
      const parsed = adapter.parseCsv(csv);
      const audit = domain.auditDraws(parsed);
      return { count: parsed.length, first: parsed[0]?.round, last: parsed.at(-1)?.round, continuous: audit.isContinuous, invalid: audit.invalidRowCount, missing: audit.missingRoundCount, duplicate: audit.duplicateRounds.length, missingSales: audit.missingSalesRounds.length };
    }, csvBody);
    console.log('CSV parse audit:', JSON.stringify(csvAudit));
    await page.locator('#sideNav button[data-page="generator"]').click();
    await page.locator('#quantity').selectOption('1');
    await page.locator('#generateBtn').click();
    await expect(page.locator('#results .result-row')).toHaveCount(1);
    await page.locator('#saveAllResultsBtn').click();
    await expect(page.locator('#saveAllResultsBtn')).toBeDisabled();

    test.setTimeout(120_000);
    const status = page.locator('#dataStatus');
    await expect.poll(async () => (await status.innerText()).trim(), { timeout: 90_000 }).not.toContain('연결 중');
    const statusText = await status.innerText();
    const statusDetail = await status.getAttribute('title');
    console.log('LUCKY645 data readiness:', statusText, statusDetail);
    expect(statusText, statusDetail || 'historical data is incomplete').toMatch(/회 전체/);
    const cacheAudit = await page.evaluate(() => {
      const cached = JSON.parse(localStorage.getItem('lucky645_draws_cache_v1') || '[]');
      return { count: cached.length, nullSales: cached.filter(draw => draw.totalSales == null).length, nullPayout: cached.filter(draw => draw.totalPrizePayout == null).length, first: cached[0] && { round: cached[0].round, totalSales: cached[0].totalSales, source: cached[0].source }, last: cached.at(-1) && { round: cached.at(-1).round, totalSales: cached.at(-1).totalSales, source: cached.at(-1).source } };
    });
    console.log('Persisted draw cache audit:', JSON.stringify(cacheAudit));
    const mergeAudit = await page.evaluate(csv => {
      const domain = window.Lucky645DataDomain.createDomain();
      const adapter = window.Lucky645DataSource.createAdapter({ normalizeDraw: domain.normalizeDraw });
      const parsed = adapter.parseCsv(csv);
      const cached = JSON.parse(localStorage.getItem('lucky645_draws_cache_v1') || '[]');
      const base = cached.find(draw => draw.round === 1);
      const extra = parsed.find(draw => draw.round === 1);
      if (!base || !extra) return { hasBase: Boolean(base), hasExtra: Boolean(extra) };
      extra.source = 'Cashlogy CSV 서버 프록시';
      const merged = domain.mergeDraws([base], [extra])[0];
      return { baseSales: base.totalSales, extraSales: extra.totalSales, mergedSales: merged.totalSales, baseSource: base.source, extraSource: extra.source, mergedSource: merged.source, baseTrust: domain.sourceTrust(base.source), extraTrust: domain.sourceTrust(extra.source) };
    }, csvBody);
    console.log('CSV merge diagnostic:', JSON.stringify(mergeAudit));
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
