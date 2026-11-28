'use strict';

const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');

require('../assets/draw-domain.js');
const domain = globalThis.Lucky645DataDomain.createDomain();
const fixture = JSON.parse(fs.readFileSync(
  path.join(__dirname, 'fixtures', 'lucky645-history.json'),
  'utf8'
));

test('branch-browser fixture contains a continuous, validated history with sales and payout data', () => {
  assert.ok(Array.isArray(fixture));
  assert.ok(fixture.length >= 1000);
  assert.equal(fixture[0].round, 1);
  assert.equal(fixture.at(-1).round, fixture.length);

  for (let index = 0; index < fixture.length; index += 1) {
    const row = fixture[index];
    assert.equal(row.round, index + 1, 'round sequence must have no gaps or duplicates');
    const normalized = domain.normalizeDraw(row);
    assert.ok(normalized, 'draw must normalize at round ' + row.round);
    assert.equal(normalized.totalSales, row.totSellamnt);
    assert.ok(Number.isSafeInteger(normalized.totalPrizePayout));
    assert.ok(normalized.totalPrizePayout >= 0);
    assert.equal(normalized.numbers.length, 6);
    assert.equal(new Set(normalized.numbers).size, 6);
    assert.ok(!normalized.numbers.includes(normalized.bonus));
  }
});

test('branch-browser fixture ends with the verified round 1252 result', () => {
  const latest = fixture.at(-1);
  assert.equal(latest.round, 1252);
  assert.equal(latest.date, '2026-11-28');
  assert.deepEqual(latest.numbers, [9, 19, 23, 28, 33, 44]);
  assert.equal(latest.bonus, 43);
  assert.equal(latest.ranks.find(rank => rank.rank === 1).winners, 16);
  assert.equal(latest.ranks.find(rank => rank.rank === 1).prize, 1759099758);
});
