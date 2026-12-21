'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { __test } = require('../api/pension720.js');

test('normalizes official rows while preserving leading zeroes', () => {
  assert.deepEqual(__test.normalizeDraw({
    psltEpsd: 24,
    psltRflYmd: '20201015',
    wnBndNo: '2',
    wnRnkVl: '002989',
    bnsRnkVl: '967939'
  }), {
    round: 24,
    date: '2020-10-15',
    group: 2,
    number: '002989',
    bonus: '967939'
  });
});

test('rejects invalid groups, dates, and malformed numbers', () => {
  assert.equal(__test.normalizeDraw({
    psltEpsd: 24, psltRflYmd: '20201015', wnBndNo: '6',
    wnRnkVl: '002989', bnsRnkVl: '967939'
  }), null);
  assert.equal(__test.normalizeDraw({
    psltEpsd: 24, psltRflYmd: '20200230', wnBndNo: '2',
    wnRnkVl: '002989', bnsRnkVl: '967939'
  }), null);
  assert.equal(__test.sixDigits('12x456'), null);
});

test('sorts official history and rejects missing or duplicate rounds', () => {
  const rows = [
    { psltEpsd: 2, psltRflYmd: '20200514', wnBndNo: '2', wnRnkVl: '450558', bnsRnkVl: '154457' },
    { psltEpsd: 1, psltRflYmd: '20200507', wnBndNo: '4', wnRnkVl: '162132', bnsRnkVl: '278239' }
  ];
  assert.deepEqual(__test.extractHistory({ data: { result: rows } }).map(draw => draw.round), [1, 2]);
  assert.throws(() => __test.extractHistory({ data: { result: [rows[0], rows[0]] } }), /integrity/);
  assert.equal(__test.isContinuousHistory([]), false);
});
