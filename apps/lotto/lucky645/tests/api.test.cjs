'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  normalizeDraw,
  extractOfficialLatest,
  extractHistoryRows,
  extractHistory,
  validateHistory,
  isContinuousHistory,
  fetchJson,
  JSON_MAX_CHARS
} = require('../api/lotto.js').__test;

const officialRound = {
  ltEpsd: 1250,
  ltRflYmd: '20261114',
  tm1WnNo: 1,
  tm2WnNo: 5,
  tm3WnNo: 18,
  tm4WnNo: 23,
  tm5WnNo: 27,
  tm6WnNo: 28,
  bnsWnNo: 8,
  rnk1WnNope: 9,
  rnk1WnAmt: 3103164459
};

test('normalizes an official draw into the shared LUCKY 645 model', () => {
  const draw = normalizeDraw(officialRound);

  assert.deepEqual(draw.numbers, [1, 5, 18, 23, 27, 28]);
  assert.equal(draw.round, 1250);
  assert.equal(draw.date, '2026-11-14');
  assert.equal(draw.bonus, 8);
  assert.equal(draw.ranks[0].winners, 9);
  assert.equal(draw.ranks[0].prize, 3103164459);
});

test('rejects duplicate, out-of-range and invalid bonus numbers', () => {
  assert.equal(normalizeDraw({...officialRound, tm6WnNo: 27}), null);
  assert.equal(normalizeDraw({...officialRound, tm1WnNo: 46}), null);
  assert.equal(normalizeDraw({...officialRound, bnsWnNo: 1}), null);
  assert.equal(normalizeDraw({...officialRound, ltEpsd: 0}), null);
});

test('extracts the newest valid draw from the official response shape', () => {
  const result = extractOfficialLatest({data:{list:[
    {...officialRound, ltEpsd:1249},
    officialRound
  ]}});
  assert.equal(result.round, 1250);
});

test('normalizes array history and rejects incomplete sequences', () => {
  const one = normalizeDraw({...officialRound, ltEpsd:1});
  const two = normalizeDraw({...officialRound, ltEpsd:2});
  const history = extractHistory([two, one]);

  assert.deepEqual(history.map(row => row.round), [1, 2]);
  assert.equal(isContinuousHistory(history), true);
  assert.equal(isContinuousHistory([one, {...two, round:3}]), false);
});

test('history integrity rejects gaps and duplicate rounds', () => {
  const one = normalizeDraw({...officialRound, ltEpsd:1});
  const two = normalizeDraw({...officialRound, ltEpsd:2});
  assert.equal(isContinuousHistory([one, {...two, round:3}]), false);
  assert.equal(isContinuousHistory([one, one]), false);
});

test('supports known cumulative history response envelopes', () => {
  const one = {...officialRound, ltEpsd: 1};
  const two = {...officialRound, ltEpsd: 2};
  const history = validateHistory({data: {list: [two, one]}}, 2);

  assert.deepEqual(extractHistoryRows({data: {list: [two, one]}}), [two, one]);
  assert.deepEqual(history.map(row => row.round), [1, 2]);
  assert.deepEqual(extractHistory({results: [two, one]}).map(row => row.round), [1, 2]);
});

test('rejects invalid rows instead of silently accepting a filtered continuous history', () => {
  const one = {...officialRound, ltEpsd: 1};
  const invalidTwo = {...officialRound, ltEpsd: 2, tm1WnNo: 46};
  const three = {...officialRound, ltEpsd: 3};

  assert.deepEqual(extractHistory([one, invalidTwo, three]).map(row => row.round), [1, 3]);
  assert.throws(() => validateHistory([one, invalidTwo, three], 2), /history_invalid_rows_1/);
});

test('rejects unknown history schemas, gaps, and duplicate rounds', () => {
  const one = {...officialRound, ltEpsd: 1};
  const two = {...officialRound, ltEpsd: 2};

  assert.throws(() => validateHistory({records: [one, two]}, 1), /history_schema_invalid/);
  assert.throws(() => validateHistory([one, {...two, ltEpsd: 3}], 2), /history_integrity_check_failed/);
  assert.throws(() => validateHistory([one, one], 2), /history_integrity_check_failed/);
});

test('validates calendar dates and still allows missing optional dates', () => {
  const { normalizeDate } = require('../api/lotto.js').__test;
  assert.equal(normalizeDate('20261114'), '2026-11-14');
  assert.equal(normalizeDate('2026-11-14'), '2026-11-14');
  assert.equal(normalizeDate('20260230'), null);
  assert.equal(normalizeDate('2026-13-01'), null);
  assert.equal(normalizeDate('not-a-date'), null);
  assert.equal(normalizeDate(''), null);

  assert.equal(normalizeDraw({...officialRound, ltRflYmd:'20260230'}), null);
  assert.equal(normalizeDraw({...officialRound, ltRflYmd:''}).date, null);
});

test('does not disguise an invalid newest official row as an older valid round', () => {
  const invalidNewest = {...officialRound, ltEpsd:1251, tm1WnNo:46};
  assert.equal(extractOfficialLatest({data:{list:[officialRound, invalidNewest]}}), null);
});

test('negative optional prize, winner, sales and payout values are discarded', () => {
  const draw = normalizeDraw({
    ...officialRound,
    ranks:[{rank:1,prize:-100,winners:-1}],
    wholEpsdSumNtslAmt:-500,
    rlvtEpsdSumNtslAmt:-700
  });
  assert.equal(draw.ranks[0].prize, null);
  assert.equal(draw.ranks[0].winners, null);
  assert.equal(draw.totalSales, null);
  assert.equal(draw.totalPrizePayout, null);
});

test('ignores a third-party totalSales field and uses only official sales amount', () => {
  const draw = normalizeDraw({
    ...officialRound,
    totalSales: 58496443856,
    wholEpsdSumNtslAmt: 116992886000,
    rlvtEpsdSumNtslAmt: 58496443856
  });
  assert.equal(draw.totalSales, 116992886000);
  assert.equal(draw.totalPrizePayout, 58496443856);
});

test('does not invent sales or payout when authoritative fields are absent', () => {
  const draw = normalizeDraw({
    ...officialRound,
    totalSales: 58496443856
  });
  assert.equal(draw.totalSales, null);
  assert.equal(draw.totalPrizePayout, null);
});

test('derives payout from all five complete ranks without treating third-party totalSales as sales', () => {
  const draw = normalizeDraw({
    ...officialRound,
    totalSales: 116992886000,
    ranks: [
      {rank:1,prize:100,winners:2},
      {rank:2,prize:20,winners:3},
      {rank:3,prize:5,winners:4},
      {rank:4,prize:4,winners:5},
      {rank:5,prize:1,winners:6}
    ]
  });
  assert.equal(draw.totalSales, null);
  assert.equal(draw.totalPrizePayout, 306);
});

test('does not derive payout when any rank is incomplete', () => {
  const draw = normalizeDraw({
    ...officialRound,
    ranks: [
      {rank:1,prize:100,winners:2},
      {rank:2,prize:20,winners:3},
      {rank:3,prize:5,winners:4},
      {rank:4,prize:4,winners:5},
      {rank:5,prize:5000,winners:null}
    ]
  });
  assert.equal(draw.totalPrizePayout, null);
});

test('JSON upstream response limits reject oversized declared payloads before reading', async () => {
  const originalFetch = global.fetch;
  let textCalled = false;
  global.fetch = async (_url, options) => {
    assert.equal(options.method, 'GET');
    return {
      ok: true,
      status: 200,
      headers: {
        get: name => name === 'content-length'
          ? String(JSON_MAX_CHARS + 1)
          : 'application/json; charset=utf-8'
      },
      text: async () => {
        textCalled = true;
        throw new Error('oversized upstream body must not be read');
      }
    };
  };

  try {
    await assert.rejects(fetchJson('https://trusted.example.invalid/data.json'), /upstream_json_response_too_large/);
    assert.equal(textCalled, false);
  } finally {
    global.fetch = originalFetch;
  }
});

test('JSON upstream response limits also validate the actual body when Content-Length is absent', async () => {
  const originalFetch = global.fetch;
  global.fetch = async () => ({
    ok: true,
    status: 200,
    headers: {get: name => name === 'content-type' ? 'application/json' : null},
    text: async () => ' '.repeat(JSON_MAX_CHARS + 1)
  });

  try {
    await assert.rejects(fetchJson('https://trusted.example.invalid/data.json'), /upstream_json_response_too_large/);
  } finally {
    global.fetch = originalFetch;
  }
});

test('status endpoint documents that cache metrics are per serverless instance', async () => {
  const handler = require('../api/lotto.js');
  const response = {
    headers:{},
    setHeader(name,value){this.headers[name]=value;},
    end(body){this.body=body;}
  };
  await handler({method:'GET',url:'/api/lotto?type=status',query:{type:'status'}},response);
  const status = JSON.parse(response.body);
  assert.equal(response.statusCode,200);
  assert.equal(status.cacheScope,'serverless-instance-memory');
  assert.match(status.cacheNote,/다른 인스턴스의 캐시 상태를 대표하지 않습니다/);
});


test('does not derive payout from duplicated rank rows', () => {
  const draw = normalizeDraw({
    ...officialRound,
    ranks: [
      {rank:1,prize:100,winners:2},
      {rank:1,prize:999,winners:9},
      {rank:2,prize:20,winners:3},
      {rank:3,prize:5,winners:4},
      {rank:4,prize:4,winners:5},
      {rank:5,prize:1,winners:6}
    ]
  });
  assert.equal(draw.totalPrizePayout, null);
  assert.equal(draw.ranks.some(item => item.rank === 1), false);
  assert.deepEqual(draw.ranks.map(item => item.rank), [2, 3, 4, 5]);
});


test('CSV endpoint proxies history text with safe content headers and caching', async () => {
  const handler = require('../api/lotto.js');
  const originalFetch = global.fetch;
  const csv = ['round,date,n1,n2,n3,n4,n5,n6,bonus', '1,2002-12-07,10,23,29,33,37,40,16', ''].join('\n');
  global.fetch = async (url, options) => {
    assert.equal(url, 'https://cashlogy.kr/lotto/excel.csv');
    assert.equal(options.method, 'GET');
    assert.match(options.headers.Accept, /text\/csv/);
    return {
      ok: true,
      status: 200,
      headers: { get: name => name === 'content-type' ? 'text/csv; charset=utf-8' : null },
      text: async () => csv
    };
  };

  try {
    const response = {
      headers: {},
      setHeader(name, value) { this.headers[name] = value; },
      end(body) { this.body = body; }
    };
    await handler({ method: 'GET', url: '/api/lotto?type=csv', query: { type: 'csv' } }, response);
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers['Content-Type'], 'text/csv; charset=utf-8');
    assert.equal(response.headers['X-Lotto-Source'], 'Cashlogy CSV proxy');
    assert.match(response.headers['Cache-Control'], /s-maxage=21600/);
    assert.equal(response.headers['X-Content-Type-Options'], 'nosniff');
    assert.equal(response.headers['Access-Control-Allow-Origin'], '*');
    assert.equal(response.body, csv);
  } finally {
    global.fetch = originalFetch;
  }
});


test('serves the last known-good CSV snapshot with an explicit stale marker on upstream failure', async () => {
  const handler = require('../api/lotto.js');
  const cache = globalThis.__LUCKY645_API_CACHE;
  const originalCache = { csvText: cache.csvText, csvFetchedAt: cache.csvFetchedAt };
  const originalFetch = global.fetch;
  const cachedCsv = [
    'round,date,n1,n2,n3,n4,n5,n6,bonus',
    '1,2002-12-07,10,23,29,33,37,40,16',
    ''
  ].join('\\n');

  cache.csvText = cachedCsv;
  cache.csvFetchedAt = Date.now() - (7 * 60 * 60 * 1000);
  global.fetch = async () => ({
    ok: false,
    status: 503,
    headers: { get: () => null }
  });

  try {
    const response = {
      headers: {},
      setHeader(name, value) { this.headers[name] = value; },
      end(body) { this.body = body; }
    };
    await handler({ method: 'GET', url: '/api/lotto?type=csv', query: { type: 'csv' } }, response);

    assert.equal(response.statusCode, 200);
    assert.equal(response.headers['X-Lotto-Cache'], 'HIT');
    assert.equal(response.headers['X-Lotto-Stale'], 'true');
    assert.match(response.headers['Cache-Control'], /s-maxage=60/);
    assert.equal(response.body, cachedCsv);
  } finally {
    global.fetch = originalFetch;
    cache.csvText = originalCache.csvText;
    cache.csvFetchedAt = originalCache.csvFetchedAt;
  }
});
