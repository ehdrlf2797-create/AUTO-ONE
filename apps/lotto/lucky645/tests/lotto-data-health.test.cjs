'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  URLS,
  collectReport,
  buildSummary,
  parseMoney
} = require('../scripts/lotto-data-health.cjs');

const MIRROR_NUMBERS = [1, 2, 3, 4, 5, 6];
const OFFICIAL_NUMBERS = [6, 12, 16, 20, 32, 41];

function rankRows() {
  return [
    { rank: 1, prize: 100, winners: 1 },
    { rank: 2, prize: 50, winners: 1 },
    { rank: 3, prize: 20, winners: 1 },
    { rank: 4, prize: 10, winners: 1 },
    { rank: 5, prize: 5, winners: 1 }
  ];
}

const OFFICIAL_RANKS = [
  { rank: 1, prize: 1681434985, winners: 16 },
  { rank: 2, prize: 20, winners: 1 },
  { rank: 3, prize: 10, winners: 1 },
  { rank: 4, prize: 5, winners: 1 },
  { rank: 5, prize: 1, winners: 1 }
];
const OFFICIAL_PAYOUT = 26902959796;

function draw(round, numbers = MIRROR_NUMBERS, bonus = 7) {
  const isOfficial = round === 4;
  const ranks = isOfficial ? OFFICIAL_RANKS : rankRows();
  return {
    round,
    date: isOfficial ? '2026-12-05' : '2026-11-28',
    numbers,
    bonus,
    ranks,
    wholEpsdSumNtslAmt: isOfficial ? 2000 : 1000,
    rlvtEpsdSumNtslAmt: isOfficial ? OFFICIAL_PAYOUT : 185
  };
}

function officialPayload() {
  return {
    data: {
      list: [{
        round: 4,
        date: '2026-12-05',
        numbers: OFFICIAL_NUMBERS,
        bonus: 18,
        ranks: OFFICIAL_RANKS,
        wholEpsdSumNtslAmt: 2000,
        rlvtEpsdSumNtslAmt: OFFICIAL_PAYOUT
      }]
    }
  };
}

function csvFor(draws) {
  const headers = [
    'round', 'date', 'n1', 'n2', 'n3', 'n4', 'n5', 'n6', 'bonus',
    'totSellamnt',
    'firstWinamnt', 'firstPrzwnerCo',
    'secondWinamnt', 'secondPrzwnerCo',
    'thirdWinamnt', 'thirdPrzwnerCo',
    'fourthWinamnt', 'fourthPrzwnerCo',
    'fifthWinamnt', 'fifthPrzwnerCo'
  ];
  const rows = draws.map(item => {
    const byRank = new Map((item.ranks || rankRows()).map(rank => [rank.rank, rank]));
    const values = [item.round, item.date, ...item.numbers, item.bonus, item.wholEpsdSumNtslAmt];
    for (let rank = 1; rank <= 5; rank++) {
      const row = byRank.get(rank);
      values.push(row?.prize ?? '', row?.winners ?? '');
    }
    return values;
  });
  return [headers.join(','), ...rows.map(row => row.join(','))].join('\n');
}

function mockOptions({ history, latest, csv, fail = {} }) {
  return {
    checkedAt: new Date('2026-12-06T00:00:00.000Z'),
    fetchJsonImpl: async url => {
      if (fail[url]) throw new Error(fail[url]);
      if (url === URLS.officialLatest) return officialPayload();
      if (url === URLS.history) return history;
      if (url === URLS.latest) return latest;
      throw new Error('Unexpected JSON URL: ' + url);
    },
    fetchTextImpl: async url => {
      if (fail[url]) throw new Error(fail[url]);
      if (url !== URLS.csv) throw new Error('Unexpected text URL: ' + url);
      return csv;
    }
  };
}

test('reports each mirror lag separately while retaining the official result', async () => {
  const history = [draw(1), draw(2), draw(3)];
  const latest = draw(3);
  const csv = csvFor([...history, draw(4, OFFICIAL_NUMBERS, 18)]);
  const report = await collectReport(mockOptions({ history, latest, csv }));

  assert.equal(report.official.available, true);
  assert.equal(report.official.round, 4);
  assert.equal(report.official.firstPrize.winners, 16);
  assert.equal(report.official.firstPrize.prize, 1681434985);
  assert.deepEqual(report.comparisons, {
    history: { status: 'lag', lagRounds: 1 },
    latest: { status: 'lag', lagRounds: 1 },
    csv: { status: 'match', lagRounds: 0 }
  });
  assert.equal(report.history.continuous, true);
  assert.equal(report.csv.continuous, true);
  assert.equal(report.errors.length, 0);

  const summary = buildSummary(report);
  assert.match(summary, /공식 최신 회차: \*\*4회/);
  assert.ok(summary.includes('공식 ↔ 누적 JSON: 1회차 지연'));
  assert.match(summary, /공식 ↔ latest\.json: 1회차 지연/);
  assert.ok(summary.includes('공식 ↔ CSV: 일치'));
});

test('keeps reporting when one or more non-official sources are unavailable', async () => {
  const history = [draw(1), draw(2), draw(3), draw(4, OFFICIAL_NUMBERS, 18)];
  const csv = csvFor(history);
  const report = await collectReport(mockOptions({
    history,
    latest: draw(4, OFFICIAL_NUMBERS, 18),
    csv,
    fail: {
      [URLS.history]: 'upstream timeout',
      [URLS.latest]: 'HTTP 503'
    }
  }));

  assert.equal(report.official.available, true);
  assert.equal(report.comparisons.history.status, 'unavailable');
  assert.equal(report.comparisons.latest.status, 'unavailable');
  assert.equal(report.comparisons.csv.status, 'match');
  assert.equal(report.errors.length, 0);
  assert.ok(report.warnings.some(item => item.includes('all.json')));
  assert.ok(report.warnings.some(item => item.includes('latest.json')));
  assert.ok(buildSummary(report).includes('공식 ↔ CSV: 일치'));
});

test('does not print guessed numbers or prizes when the official source is unavailable', async () => {
  const history = [draw(1), draw(2), draw(3)];
  const csv = csvFor(history);
  const report = await collectReport(mockOptions({
    history,
    latest: draw(3),
    csv,
    fail: { [URLS.officialLatest]: 'HTTP 502' }
  }));

  assert.equal(report.official.available, false);
  assert.ok(report.errors.some(item => item.includes('동행복권 공식 최신 결과')));
  const summary = buildSummary(report);
  assert.ok(summary.includes('미게시 또는 접근 불가'));
  assert.doesNotMatch(summary, /당첨번호: \*\*/);
  assert.equal(summary.includes('1인당 1등 당첨금:'), false);
});

test('flags a same-round number or bonus mismatch as an error', async () => {
  const staleNumbersAtSameRound = draw(4, MIRROR_NUMBERS, 7);
  const history = [draw(1), draw(2), draw(3), staleNumbersAtSameRound];
  const csv = csvFor([draw(1), draw(2), draw(3), draw(4, OFFICIAL_NUMBERS, 18)]);
  const report = await collectReport(mockOptions({
    history,
    latest: staleNumbersAtSameRound,
    csv
  }));

  assert.equal(report.comparisons.history.status, 'mismatch');
  assert.equal(report.comparisons.latest.status, 'mismatch');
  assert.equal(report.comparisons.csv.status, 'match');
  assert.ok(report.errors.some(item => item.includes('공식 최신 결과와 all.json')));
  assert.ok(report.errors.some(item => item.includes('공식 최신 결과와 latest.json')));
});

test('reports missing and duplicate cumulative rounds instead of hiding them', async () => {
  const history = [draw(1), draw(2), draw(2), draw(4, OFFICIAL_NUMBERS, 18)];
  const csv = csvFor([draw(1), draw(2), draw(3), draw(4, OFFICIAL_NUMBERS, 18)]);
  const report = await collectReport(mockOptions({
    history,
    latest: draw(4, OFFICIAL_NUMBERS, 18),
    csv
  }));

  assert.equal(report.history.continuous, false);
  assert.equal(report.history.missingRounds, 1);
  assert.equal(report.history.duplicates, 1);
  assert.ok(report.errors.some(item => item.includes('누락 1회, 중복 회차 1개')));
  assert.ok(buildSummary(report).includes('누락 1회, 중복 회차 1개, 연속성 오류'));
});

test('cross-checks official sales, total payout, and every CSV rank', async () => {
  const history = [draw(1), draw(2), draw(3), draw(4, OFFICIAL_NUMBERS, 18)];
  const latest = draw(4, OFFICIAL_NUMBERS, 18);
  const report = await collectReport(mockOptions({ history, latest, csv: csvFor(history) }));

  assert.equal(report.amountChecks.officialRankPayout.status, 'match');
  assert.equal(report.amountChecks.csvSales.status, 'match');
  assert.equal(report.amountChecks.csvPayout.status, 'match');
  assert.equal(report.amountChecks.rankBreakdown.status, 'match');
  assert.equal(report.amountChecks.historyJsonRanks.status, 'match');
  assert.equal(report.amountChecks.latestJsonRanks.status, 'match');
  assert.equal(report.amountChecks.historyJsonSales.checked, 0);
  assert.match(buildSummary(report), /공식 판매액 ↔ CSV 판매액: 일치/);
  assert.match(buildSummary(report), /공식 총 당첨금 ↔ CSV 산출 당첨금: 일치/);
});

test('warns when a mirror totalSales field contains the official payout', async () => {
  const polluted = { ...draw(4, OFFICIAL_NUMBERS, 18), totalSales: OFFICIAL_PAYOUT };
  const history = [draw(1), draw(2), draw(3), polluted];
  const report = await collectReport(mockOptions({
    history,
    latest: polluted,
    csv: csvFor(history)
  }));

  assert.equal(report.amountChecks.latestJsonSales.status, 'mismatch');
  assert.equal(report.amountChecks.latestJsonSales.matchesPayout, true);
  assert.equal(report.amountChecks.historyLatestJsonSales.matchesPayout, true);
  assert.equal(report.amountChecks.historyJsonSales.mismatches, 1);
  assert.equal(report.errors.length, 0);
  assert.ok(report.warnings.some(item => item.includes('공식 총 당첨금과 같으므로')));
});

test('fails on official versus CSV money and rank mismatches', async () => {
  const wrongLatest = {
    ...draw(4, OFFICIAL_NUMBERS, 18),
    wholEpsdSumNtslAmt: 2001,
    ranks: OFFICIAL_RANKS.map(item => item.rank === 2 ? { ...item, prize: item.prize + 1 } : item)
  };
  const history = [draw(1), draw(2), draw(3), wrongLatest];
  const report = await collectReport(mockOptions({
    history,
    latest: draw(4, OFFICIAL_NUMBERS, 18),
    csv: csvFor(history)
  }));

  assert.equal(report.amountChecks.csvSales.status, 'mismatch');
  assert.equal(report.amountChecks.csvPayout.status, 'mismatch');
  assert.equal(report.amountChecks.rankBreakdown.status, 'mismatch');
  assert.ok(report.errors.some(item => item.includes('공식 판매액과 CSV 판매액')));
  assert.ok(report.errors.some(item => item.includes('등수별 당첨금·당첨 게임 수')));
});

test('records HTTP response metadata in the report and summary', async () => {
  const history = [draw(1), draw(2), draw(3), draw(4, OFFICIAL_NUMBERS, 18)];
  const csv = csvFor(history);
  const options = mockOptions({ history, latest: draw(4, OFFICIAL_NUMBERS, 18), csv });
  const originalJson = options.fetchJsonImpl;
  options.fetchJsonImpl = async url => ({
    payload: await originalJson(url),
    metadata: {
      status: 200,
      contentType: url === URLS.latest ? 'text/html; charset=utf-8' : 'application/json; charset=utf-8',
      byteLength: 123,
      finalUrl: url === URLS.latest ? 'https://redirected.example/latest.json' : url
    }
  });
  options.fetchTextImpl = async url => ({
    payload: csv,
    metadata: { status: 200, contentType: 'text/csv; charset=utf-8', byteLength: 456, finalUrl: url }
  });

  const report = await collectReport(options);
  assert.equal(report.sourceMetadata.officialLatest.status, 200);
  assert.equal(report.sourceMetadata.csv.contentType, 'text/csv; charset=utf-8');
  assert.match(buildSummary(report), /HTTP 200/);
  assert.match(buildSummary(report), /text\/csv; charset=utf-8/);
  assert.ok(report.warnings.some(item => item.includes('Content-Type')));
  assert.ok(report.warnings.some(item => item.includes('최종 URL')));
});

test('accepts only safe integer amounts and standard grouped numeric strings', () => {
  assert.equal(parseMoney(0), 0);
  assert.equal(parseMoney(1234), 1234);
  assert.equal(parseMoney('1,234'), 1234);
  assert.equal(parseMoney(' 1,234 '), 1234);

  const invalidValues = [
    null,
    undefined,
    '',
    '   ',
    true,
    false,
    [],
    {},
    '1e3',
    '1,00',
    '1.0',
    '-1',
    NaN,
    Infinity,
    Number.MAX_SAFE_INTEGER + 1
  ];
  for (const value of invalidValues) {
    assert.equal(parseMoney(value), null, 'reject invalid amount: ' + String(value));
  }
});

test('reports missing historical sales comparisons instead of hiding them', async () => {
  const history = [draw(1), draw(2), draw(3), draw(4, OFFICIAL_NUMBERS, 18)];
  const report = await collectReport(mockOptions({
    history,
    latest: draw(4, OFFICIAL_NUMBERS, 18),
    csv: csvFor(history)
  }));

  assert.equal(report.amountChecks.historyJsonSales.missing, 4);
  assert.ok(report.warnings.some(item => item.includes('all.json과 CSV 판매액을 4회 비교하지 못했습니다.')));
  assert.match(buildSummary(report), /4회 비교 자료 누락/);
});
