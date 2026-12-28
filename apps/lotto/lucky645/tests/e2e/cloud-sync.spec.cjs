'use strict';

const { test, expect } = require('@playwright/test');

const baseURL = process.env.LUCKY645_CLOUD_TEST_URL || 'http://127.0.0.1:4173';

test('first account adopts anonymous saved combinations; later accounts remain isolated', async ({ page }) => {
  test.setTimeout(90_000);
  const cloudRows = new Map();
  const requests = [];
  await page.route(/\.supabase\.co\//, async route => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const body = request.postDataJSON?.() || null;
    requests.push({ method, path: url.pathname, body });

    if (url.pathname === '/auth/v1/token' && method === 'POST') {
      const userId = String(body?.email || '').startsWith('a') ? 'user-a' : 'user-b';
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          access_token: 'token-' + userId,
          refresh_token: 'refresh-' + userId,
          expires_in: 3600,
          token_type: 'bearer',
          user: { id: userId, email: body.email }
        })
      });
    }
    if (url.pathname === '/auth/v1/logout' && method === 'POST') {
      return route.fulfill({ status: 204, body: '' });
    }

    const auth = request.headers()['authorization'] || '';
    const userId = auth.includes('token-user-a') ? 'user-a' : auth.includes('token-user-b') ? 'user-b' : '';
    if (!userId) return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ message: 'missing fake user token' }) });

    if (url.pathname === '/rest/v1/lucky645_sync_records' && method === 'GET') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(cloudRows.get(userId) || []) });
    }
    if (url.pathname === '/rest/v1/lucky645_sync_records' && method === 'POST') {
      const incoming = Array.isArray(body) ? body : [];
      const existing = cloudRows.get(userId) || [];
      const merged = new Map(existing.map(row => [row.category + ':' + row.record_key, row]));
      for (const row of incoming) merged.set(row.category + ':' + row.record_key, row);
      cloudRows.set(userId, [...merged.values()]);
      return route.fulfill({ status: 204, body: '' });
    }
    if (url.pathname === '/rest/v1/lucky645_research_runs' && method === 'GET') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
    }
    if (url.pathname === '/rest/v1/lucky645_research_runs' && method === 'POST') {
      return route.fulfill({ status: 204, body: '' });
    }
    return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ message: 'unhandled fake Supabase route' }) });
  });

  await page.goto(baseURL, { waitUntil: 'domcontentloaded' });
  await page.locator('#sideNav button[data-page="generator"]').click();
  await page.locator('#quantity').selectOption('1');
  await page.locator('#generateBtn').click();
  await expect(page.locator('#results .result-row')).toHaveCount(1);
  const numbersText = await page.locator('#results .result-balls').innerText();
  const numbers = numbersText.match(/\d+/g).map(Number);
  expect(numbers).toHaveLength(6);
  await page.locator('#saveAllResultsBtn').click();

  await page.locator('#sideNav button[data-page="saved"]').click();
  await expect(page.locator('#savedCount')).toContainText('1 조합');
  await page.locator('#cloudEmail').fill('a@example.test');
  await page.locator('#cloudPassword').fill('fake-password-123');
  await page.locator('#cloudSignInBtn').click();
  await expect(page.locator('#cloudMessage')).toContainText('동기화 완료', { timeout: 20_000 });
  await expect(page.locator('#savedCount')).toContainText('1 조합');

  const accountA = await page.evaluate(() => ({
    local: localStorage.getItem('lucky645_saved::local'),
    scoped: JSON.parse(localStorage.getItem('lucky645_saved::user-a') || '[]')
  }));
  expect(accountA.local).toBeNull();
  expect(accountA.scoped).toHaveLength(1);
  expect(accountA.scoped[0].numbers).toEqual(numbers);
  expect((cloudRows.get('user-a') || []).some(row => row.category === 'saved_combination' && row.payload.numbers.join('-') === numbers.join('-'))).toBeTruthy();

  await page.locator('#cloudSignOutBtn').click();
  await expect(page.locator('#cloudStatus')).toHaveText('로그아웃');
  await page.locator('#cloudEmail').fill('b@example.test');
  await page.locator('#cloudPassword').fill('fake-password-123');
  await page.locator('#cloudSignInBtn').click();
  await expect(page.locator('#cloudMessage')).toContainText('동기화 완료', { timeout: 20_000 });
  await expect(page.locator('#savedCount')).toContainText('0 조합');
  const accountB = await page.evaluate(() => ({
    scoped: JSON.parse(localStorage.getItem('lucky645_saved::user-b') || '[]'),
    accountA: JSON.parse(localStorage.getItem('lucky645_saved::user-a') || '[]')
  }));
  expect(accountB.scoped).toHaveLength(0);
  expect(accountB.accountA).toHaveLength(1);

  await page.locator('#cloudSignOutBtn').click();
  await page.locator('#cloudEmail').fill('a@example.test');
  await page.locator('#cloudPassword').fill('fake-password-123');
  await page.locator('#cloudSignInBtn').click();
  await expect(page.locator('#cloudMessage')).toContainText('동기화 완료', { timeout: 20_000 });
  await expect(page.locator('#savedCount')).toContainText('1 조합');

  expect(requests.some(item => item.path === '/rest/v1/lucky645_sync_records' && item.method === 'POST')).toBeTruthy();
});


function makeRemoteSavedRows(count) {
  const rows = [];
  const numbers = [1, 2, 3, 4, 5, 6];
  while (rows.length < count) {
    const index = rows.length;
    const recordKey = 'remote-saved-' + index;
    const createdAt = new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString();
    rows.push({
      id: 'remote-row-' + index,
      category: 'saved_combination',
      record_key: recordKey,
      payload: {
        id: recordKey,
        numbers: [...numbers],
        mode: 'random',
        date: '2026-01-01',
        favorite: index % 4 === 0,
        syncUpdatedAt: createdAt
      },
      deleted_at: null,
      updated_at: createdAt
    });

    let position = numbers.length - 1;
    while (position >= 0 && numbers[position] === 45 - (5 - position)) position--;
    if (position < 0) break;
    numbers[position]++;
    for (let next = position + 1; next < numbers.length; next++) {
      numbers[next] = numbers[next - 1] + 1;
    }
  }
  if (rows.length !== count) throw new Error('Could not create enough unique saved combinations.');
  return rows;
}

test('cloud sync fetches, merges and retains more than 1,000 saved combinations', async ({ page }) => {
  test.setTimeout(120_000);
  const seededRows = makeRemoteSavedRows(1_200);
  const cloudRows = new Map([['user-large', seededRows]]);
  const readOffsets = [];
  const writeBatchSizes = [];

  await page.route(/\\.supabase\\.co\\//, async route => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const body = request.postDataJSON?.() || null;

    if (url.pathname === '/auth/v1/token' && method === 'POST') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          access_token: 'token-user-large',
          refresh_token: 'refresh-user-large',
          expires_in: 3600,
          token_type: 'bearer',
          user: { id: 'user-large', email: body.email }
        })
      });
    }
    if (url.pathname === '/auth/v1/logout' && method === 'POST') {
      return route.fulfill({ status: 204, body: '' });
    }

    const auth = request.headers()['authorization'] || '';
    if (!auth.includes('token-user-large')) {
      return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ message: 'missing fake user token' }) });
    }

    if (url.pathname === '/rest/v1/lucky645_sync_records' && method === 'GET') {
      const offset = Number(url.searchParams.get('offset') || 0);
      const limit = Number(url.searchParams.get('limit') || 1000);
      readOffsets.push(offset);
      const rows = cloudRows.get('user-large') || [];
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(rows.slice(offset, offset + limit))
      });
    }
    if (url.pathname === '/rest/v1/lucky645_sync_records' && method === 'POST') {
      const incoming = Array.isArray(body) ? body : [];
      writeBatchSizes.push(incoming.length);
      const existing = cloudRows.get('user-large') || [];
      const merged = new Map(existing.map(row => [row.category + ':' + row.record_key, row]));
      for (const row of incoming) {
        const key = row.category + ':' + row.record_key;
        merged.set(key, { ...row, id: merged.get(key)?.id || 'written-' + key });
      }
      cloudRows.set('user-large', [...merged.values()]);
      return route.fulfill({ status: 204, body: '' });
    }
    if (url.pathname === '/rest/v1/lucky645_research_runs' && method === 'GET') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
    }
    if (url.pathname === '/rest/v1/lucky645_research_runs' && method === 'POST') {
      return route.fulfill({ status: 204, body: '' });
    }
    return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ message: 'unhandled fake Supabase route' }) });
  });

  await page.goto(baseURL, { waitUntil: 'domcontentloaded' });
  await page.locator('#sideNav button[data-page="saved"]').click();
  await page.locator('#cloudEmail').fill('large@example.test');
  await page.locator('#cloudPassword').fill('fake-password-123');
  await page.locator('#cloudSignInBtn').click();

  await expect(page.locator('#cloudMessage')).toContainText('동기화 완료', { timeout: 60_000 });
  await expect(page.locator('#savedCount')).toContainText('1,200 조합');
  const localRows = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('lucky645_saved::user-large') || '[]')
  );
  expect(localRows).toHaveLength(1_200);
  expect(new Set(localRows.map(row => row.numbers.join('-'))).size).toBe(1_200);
  expect(readOffsets.slice(0, 2)).toEqual([0, 1_000]);
  expect(writeBatchSizes.length).toBeGreaterThanOrEqual(5);
  expect(writeBatchSizes.every(size => size <= 250)).toBeTruthy();
  expect(writeBatchSizes.reduce((sum, size) => sum + size, 0)).toBeGreaterThanOrEqual(1_201);
  expect((cloudRows.get('user-large') || []).filter(row => row.category === 'saved_combination')).toHaveLength(1_200);
});
