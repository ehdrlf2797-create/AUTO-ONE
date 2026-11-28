'use strict';

const { test, expect } = require('@playwright/test');

const baseURL = process.env.LUCKY645_CLOUD_TEST_URL || 'http://127.0.0.1:4173';

test('an in-flight sync from a previous account cannot write after account switching', async ({ page }) => {
  test.setTimeout(60_000);
  const writes = [];
  let notifyAccountARead;
  const accountAReadStarted = new Promise(resolve => { notifyAccountARead = resolve; });

  await page.route(/\.supabase\.co\//, async route => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const body = request.postDataJSON?.() || null;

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
      if (userId === 'user-a') {
        notifyAccountARead();
        await new Promise(resolve => setTimeout(resolve, 1800));
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
    }
    if (url.pathname === '/rest/v1/lucky645_sync_records' && method === 'POST') {
      writes.push({ userId, rows: Array.isArray(body) ? body : [] });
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
  await page.locator('#cloudEmail').fill('a@example.test');
  await page.locator('#cloudPassword').fill('fake-password-123');
  await page.locator('#cloudSignInBtn').click();
  await accountAReadStarted;

  await page.locator('#cloudSignOutBtn').click();
  await expect(page.locator('#cloudStatus')).toHaveText('로그아웃');
  await page.locator('#cloudEmail').fill('b@example.test');
  await page.locator('#cloudPassword').fill('fake-password-123');
  await page.locator('#cloudSignInBtn').click();

  await expect(page.locator('#cloudMessage')).toContainText('동기화 완료', { timeout: 30_000 });
  await expect(page.locator('#cloudUserEmail')).toHaveText('b@example.test');
  expect(writes.length).toBeGreaterThan(0);
  expect(writes.every(write => write.userId === 'user-b')).toBeTruthy();
});
