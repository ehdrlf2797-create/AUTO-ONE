'use strict';

const { test, expect } = require('@playwright/test');

const urls = (process.env.LUCKY645_URLS || 'https://auto-one-lucky645.vercel.app,https://lucky645-seven.vercel.app')
  .split(',')
  .map(value => value.trim())
  .filter(Boolean);

function makeSavedFixture(count) {
  const combinations = [];
  function build(prefix, next) {
    if (combinations.length >= count) return;
    if (prefix.length === 6) {
      combinations.push(prefix);
      return;
    }
    for (let number = next; number <= 45 && combinations.length < count; number++) {
      build([...prefix, number], number + 1);
    }
  }
  build([], 1);
  return combinations.map((numbers, index) => ({
    id: 'saved-fixture-' + index,
    numbers,
    mode: 'random',
    date: '2026-12-28',
    favorite: index % 3 === 0,
    syncUpdatedAt: '2026-12-28T00:00:00.000Z'
  }));
}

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


    test('runs a simulation, saves its profile, and creates savable combinations from it', async ({ page }) => {
      await page.goto(baseURL, { waitUntil: 'domcontentloaded' });
      await page.locator('#sideNav button[data-page="simulation"]').click();
      await page.locator('#simulationStudioCount').selectOption('1000');
      await page.locator('#runSimulationStudioBtn').click();
      await expect(page.locator('#simulationStudioProgress')).toContainText('1,000회 실험 완료', { timeout: 15_000 });
      await expect(page.locator('#simulationFrequencyChart')).not.toHaveClass(/empty/);
      await expect(page.locator('#simulationDrawCount')).toHaveText('1,000');

      const saveProfile = page.locator('#saveSimulationResultBtn');
      await expect(saveProfile).toBeEnabled();
      await saveProfile.click();
      const profiles = await page.evaluate(() => JSON.parse(localStorage.getItem('lucky645_simulation_history_v1::local') || '[]'));
      expect(profiles).toHaveLength(1);
      expect(profiles[0].attempts).toBe(1000);
      expect(profiles[0].counts).toHaveLength(45);
      expect(profiles[0].counts.reduce((sum, value) => sum + value, 0)).toBe(6000);

      await page.locator('#simulationTicketQuantity').selectOption('3');
      await page.locator('#buildSimulationTicketsBtn').click();
      await expect(page.locator('#simulationTicketsOutput .result-row')).toHaveCount(3);
      await expect(page.locator('#saveSimulationTicketsBtn')).toBeEnabled();
      await page.locator('#saveSimulationTicketsBtn').click();
      const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('lucky645_saved::local') || '[]'));
      expect(saved).toHaveLength(3);
      for (const entry of saved) {
        expect(entry.numbers).toHaveLength(6);
        expect(new Set(entry.numbers).size).toBe(6);
        expect(entry.numbers.every(number => Number.isInteger(number) && number >= 1 && number <= 45)).toBeTruthy();
      }

      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.locator('#sideNav button[data-page="simulation"]').click();
      await expect(page.locator('#simulationProfileSelect option')).toHaveCount(1);
      await expect(page.locator('#simulationProfileSelect')).toBeEnabled();
      expect(await page.locator('#simulationProfileSelect').inputValue()).toBe(profiles[0].id);
      await expect(page.locator('#simulationDrawCount')).toHaveText('1,000');
    });

    test('paginates large saved collections and filters favorites without rendering every row', async ({ page }) => {
      test.skip(!baseURL.startsWith('http://127.0.0.1:4173'), 'Run new-branch pagination coverage against the current branch only.');
      test.setTimeout(90_000);
      const fixture = makeSavedFixture(123);
      await page.setViewportSize({ width: 390, height: 844 });
      await page.addInitScript(rows => {
        localStorage.setItem('lucky645_saved::local', JSON.stringify(rows));
      }, fixture);
      await page.goto(baseURL, { waitUntil: 'domcontentloaded' });
      await page.locator('#mobileNav button[data-page="saved"]').click();

      const list = page.locator('#savedList');
      await expect(page.locator('#savedCount')).toContainText('123 조합');
      await expect(list.locator('.result-row')).toHaveCount(50);
      await expect(list.locator('.saved-pagination')).toContainText('1 / 3 페이지');

      await list.locator('[data-saved-page="1"]').click();
      await expect(list.locator('.result-row')).toHaveCount(50);
      await expect(list.locator('.saved-pagination')).toContainText('2 / 3 페이지');

      await list.locator('[data-saved-page="2"]').click();
      await expect(list.locator('.result-row')).toHaveCount(23);
      await expect(list.locator('.saved-pagination')).toContainText('3 / 3 페이지');

      await page.locator('[data-saved-filter="favorites"]').click();
      await expect(list.locator('.result-row')).toHaveCount(41);
      await expect(list.locator('.saved-pagination')).toHaveCount(0);
      await expect(page.locator('#savedCount')).toContainText('즐겨찾기 41');
      await expect(list.locator('[data-favorite-saved]').first()).toBeVisible();
    });

    test('keeps a 10,000-entry saved collection responsive on mobile', async ({ page }) => {
      test.skip(!baseURL.startsWith('http://127.0.0.1:4173'), 'Run the 10,000-entry load test against the current branch only.');
      test.setTimeout(90_000);
      const fixture = makeSavedFixture(10_000);
      await page.setViewportSize({ width: 390, height: 844 });
      await page.addInitScript(rows => {
        localStorage.setItem('lucky645_saved::local', JSON.stringify(rows));
      }, fixture);

      const navigationStart = Date.now();
      await page.goto(baseURL, { waitUntil: 'domcontentloaded' });
      await page.locator('#mobileNav button[data-page="saved"]').click();
      const list = page.locator('#savedList');
      await expect(page.locator('#savedCount')).toContainText('10,000 조합');
      await expect(list.locator('.result-row')).toHaveCount(50);
      await expect(list.locator('.saved-pagination')).toContainText('1 / 200 페이지');

      const firstPageRenderMs = Date.now() - navigationStart;
      console.log('10,000-entry saved list first-page render: ' + firstPageRenderMs + 'ms');
      expect(firstPageRenderMs, '10,000 saved rows must not block mobile rendering excessively').toBeLessThan(10_000);

      await list.locator('[data-saved-page="1"]').click();
      await expect(list.locator('.result-row')).toHaveCount(50);
      await expect(list.locator('.saved-pagination')).toContainText('2 / 200 페이지');

      await page.locator('[data-saved-filter="favorites"]').click();
      await expect(page.locator('#savedCount')).toContainText('즐겨찾기 3,334');
      await expect(list.locator('.result-row')).toHaveCount(50);
      await expect(list.locator('.saved-pagination')).toContainText('1 / 67 페이지');

      const persistedCount = await page.evaluate(() =>
        JSON.parse(localStorage.getItem('lucky645_saved::local') || '[]').length
      );
      expect(persistedCount).toBe(10_000);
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
