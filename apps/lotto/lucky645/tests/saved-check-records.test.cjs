'use strict';

const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');

const appSource = fs.readFileSync(path.join(__dirname, '../assets/app.js'), 'utf8');
const start = appSource.indexOf('function normalizeSavedCheckRecord(item) {');
const end = appSource.indexOf('\nfunction loadSavedCheckHistory', start);
assert.notEqual(start, -1);
assert.notEqual(end, -1);

const context = {
  sortNums: values => [...values].sort((a, b) => a - b)
};
vm.runInNewContext(
  appSource.slice(start, end) + '\nthis.normalizeSavedCheckRecord = normalizeSavedCheckRecord;',
  context
);
const normalize = context.normalizeSavedCheckRecord;

function validRecord(overrides = {}) {
  return {
    id: '1252:saved-a',
    savedId: 'saved-a',
    numbers: [1, 2, 3, 4, 5, 6],
    round: 1252,
    date: '2026-11-28',
    matches: 5,
    bonusMatch: true,
    rank: '2등',
    winningNumbers: [1, 2, 3, 4, 5, 7],
    bonus: 6,
    checkedAt: '2026-11-29T08:00:00.000Z',
    source: '공식 회차',
    mode: 'random',
    ...overrides
  };
}

test('accepts a saved check whose rank and counts match the actual draw numbers', () => {
  const result = normalize(validRecord());
  assert.ok(result);
  assert.equal(result.matches, 5);
  assert.equal(result.bonusMatch, true);
  assert.equal(result.rank, '2등');
  assert.deepEqual(Array.from(result.numbers), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(Array.from(result.winningNumbers), [1, 2, 3, 4, 5, 7]);
});

test('rejects imported records whose matches, bonus flag or rank contradict the draw', () => {
  assert.equal(normalize(validRecord({matches: 4})), null);
  assert.equal(normalize(validRecord({bonusMatch: false})), null);
  assert.equal(normalize(validRecord({rank: '1등'})), null);
  assert.equal(normalize(validRecord({rank: '3등'})), null);
});

test('rejects malformed winning numbers and bonus metadata instead of silently dropping values', () => {
  assert.equal(normalize(validRecord({winningNumbers: [1, 2, 3, 4, 5, 5]})), null);
  assert.equal(normalize(validRecord({winningNumbers: [1, 2, 3, 4, 5, 46]})), null);
  assert.equal(normalize(validRecord({winningNumbers: [1, 2, 3]})), null);
  assert.equal(normalize(validRecord({bonus: 7})), null);
  assert.equal(normalize(validRecord({bonus: 46})), null);
  assert.equal(normalize(validRecord({bonusMatch: true, bonus: null})), null);
});

test('rejects unsafe or impossible draw round values', () => {
  assert.equal(normalize(validRecord({round: 0})), null);
  assert.equal(normalize(validRecord({round: -1})), null);
  assert.equal(normalize(validRecord({round: 1.5})), null);
  assert.equal(normalize(validRecord({round: Number.MAX_SAFE_INTEGER + 1})), null);
  assert.equal(normalize(validRecord({round: 1000001})), null);
});

test('keeps compatible older records when draw detail fields were not stored', () => {
  const legacy = {
    id: 'old-saved-record',
    savedId: 'saved-old',
    numbers: [1, 2, 3, 4, 5, 6],
    round: 900,
    matches: 5,
    bonusMatch: false,
    rank: '3등'
  };
  const result = normalize(legacy);
  assert.ok(result);
  assert.equal(result.round, 900);
  assert.equal(result.rank, '3등');
  assert.deepEqual(Array.from(result.winningNumbers), []);
  assert.equal(result.bonus, null);
});

test('rejects non-boolean imported bonus-match values and inconsistent rank-only legacy records', () => {
  assert.equal(normalize(validRecord({bonusMatch: 'true'})), null);
  assert.equal(normalize({
    numbers: [1, 2, 3, 4, 5, 6],
    round: 900,
    matches: 4,
    bonusMatch: false,
    rank: '5등'
  }), null);
});
