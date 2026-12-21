'use strict';

const { test, expect } = require('@playwright/test');

const draws = [
  { round: 1, date: '2020-05-07', group: 4, number: '162132', bonus: '278239' },
  { round: 2, date: '2020-05-14', group: 2, number: '450558', bonus: '154457' }
];

async function mockPensionApi(page) {
  await page.route(/\/api\/pension720(?:\?|$)/, async route => {
    const url = new URL(route.request().url());
    if (url.searchParams.get('type') !== 'all') {
      await route.fulfill({ status: 400, body: JSON.stringify({ error: 'unsupported_type' }) });
      return;
    }
    await route.fulfill({
      status: 200,
      headers: { 'content-type': 'application/json; charset=utf-8' },
      body: JSON.stringify(draws)
    });
  });
}

test('opens pension 720+ from LUCKY 645', async ({ page }) => {
  await page.goto('http://127.0.0.1:4173/', { waitUntil: 'domcontentloaded' });
  await page.locator('a[href="/pension720.html"]').click();
  await expect(page).toHaveURL(/\/pension720\.html$/);
  await expect(page).toHaveTitle(/연금복권 720\+/);
  await expect(page.locator('#checkerForm')).toBeVisible();
});

test('shows official-shaped results, checks every prize path, and stores generated numbers locally', async ({ page }) => {
  await mockPensionApi(page);
  await page.goto('http://127.0.0.1:4173/pension720.html', { waitUntil: 'domcontentloaded' });

  await expect(page.locator('#dataStatus')).toContainText('공식 데이터 연결 · 2회');
  await expect(page.locator('#latestRound')).toHaveText('2회');
  await expect(page.locator('#latestGroup')).toHaveText('2조');
  await expect(page.locator('#latestNumber')).toHaveText('450558');
  await expect(page.locator('#latestBonus')).toHaveText('154457');

  await page.locator('#ticketGroup').selectOption('2');
  await page.locator('#ticketNumber').fill('450558');
  await page.locator('#checkerForm button[type="submit"]').click();
  await expect(page.locator('#checkResult')).toContainText('1등');

  await page.locator('#ticketGroup').selectOption('1');
  await page.locator('#checkerForm button[type="submit"]').click();
  await expect(page.locator('#checkResult')).toContainText('2등');

  await page.locator('#ticketNumber').fill('154457');
  await page.locator('#checkerForm button[type="submit"]').click();
  await expect(page.locator('#checkResult')).toContainText('보너스');

  await page.locator('#historyRound').selectOption('1');
  await page.locator('#ticketGroup').selectOption('1');
  await page.locator('#ticketNumber').fill('002132');
  await page.locator('#checkerForm button[type="submit"]').click();
  await expect(page.locator('#checkResult')).toContainText('4등');

  await page.locator('#ticketCount').selectOption('5');
  await page.locator('#generateButton').click();
  await expect(page.locator('#generatedTickets .ticket-row')).toHaveCount(5);
  await page.locator('#saveGeneratedTickets').click();
  await expect(page.locator('#savedTickets .saved-row')).toHaveCount(5);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('lucky645:pension720:tickets:v1') || '[]'));
  expect(saved).toHaveLength(5);
  expect(saved.every(ticket => /^[1-5]$/.test(String(ticket.group)) && /^\d{6}$/.test(ticket.number))).toBeTruthy();

  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('#savedTickets .saved-row')).toHaveCount(5);
});
