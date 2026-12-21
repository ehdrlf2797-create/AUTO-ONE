'use strict';

const LIST_URL = 'https://www.dhlottery.co.kr/pt720/selectPstPt720WnList.do';
const REQUEST_TIMEOUT_MS = 12000;
const RESPONSE_MAX_CHARS = 2 * 1024 * 1024;
const CACHE_TTL_MS = 5 * 60 * 1000;
const CACHE = globalThis.__LUCKY645_PENSION720_CACHE ||
  (globalThis.__LUCKY645_PENSION720_CACHE = { draws: null, fetchedAt: 0 });

function asRound(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

function normalizeDate(value) {
  const text = String(value ?? '').trim();
  const match = text.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (!match) return null;
  const date = `${match[1]}-${match[2]}-${match[3]}`;
  const parsed = new Date(`${date}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date
    ? date
    : null;
}

function sixDigits(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (!/^\d{1,6}$/.test(text)) return null;
  return text.padStart(6, '0');
}

function normalizeDraw(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const round = asRound(raw.psltEpsd ?? raw.round ?? raw.ltEpsd);
  const group = Number(raw.wnBndNo ?? raw.group);
  const number = sixDigits(raw.wnRnkVl ?? raw.number ?? raw.first);
  const bonus = sixDigits(raw.bnsRnkVl ?? raw.bonus);
  const date = normalizeDate(raw.psltRflYmd ?? raw.date);
  if (!round || !Number.isInteger(group) || group < 1 || group > 5 ||
      !number || !bonus || !date) return null;
  return { round, date, group, number, bonus };
}

function extractRows(payload) {
  const rows = payload?.data?.result ?? payload?.result ?? payload?.data;
  return Array.isArray(rows) ? rows : null;
}

function isContinuousHistory(draws) {
  if (!Array.isArray(draws) || draws.length === 0) return false;
  for (let index = 0; index < draws.length; index += 1) {
    if (draws[index]?.round !== index + 1) return false;
  }
  return true;
}

function extractHistory(payload) {
  const rows = extractRows(payload);
  if (!rows) throw new Error('official_history_invalid_format');
  const draws = rows.map(normalizeDraw);
  if (draws.some(draw => !draw)) throw new Error('official_history_invalid_row');
  draws.sort((a, b) => a.round - b.round);
  if (!isContinuousHistory(draws)) throw new Error('official_history_integrity_check_failed');
  return draws;
}

async function fetchOfficialHistory() {
  const response = await fetch(LIST_URL, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  });
  if (!response.ok) throw new Error(`official_http_${response.status}`);

  const contentType = response.headers.get('content-type') || '';
  const body = await response.text();
  if (!body || body.length > RESPONSE_MAX_CHARS ||
      contentType.toLowerCase().includes('text/html') ||
      body.trimStart().startsWith('<')) {
    throw new Error('official_invalid_response');
  }

  let payload;
  try {
    payload = JSON.parse(body);
  } catch {
    throw new Error('official_invalid_json');
  }

  const draws = extractHistory(payload);
  return { draws, fetchedAt: Date.now() };
}

async function getHistory() {
  if (CACHE.draws && Date.now() - CACHE.fetchedAt < CACHE_TTL_MS) {
    return { draws: CACHE.draws, fetchedAt: CACHE.fetchedAt, cached: true, stale: false };
  }
  try {
    const result = await fetchOfficialHistory();
    CACHE.draws = result.draws;
    CACHE.fetchedAt = result.fetchedAt;
    return { ...result, cached: false, stale: false };
  } catch (error) {
    if (CACHE.draws) {
      return { draws: CACHE.draws, fetchedAt: CACHE.fetchedAt, cached: true, stale: true };
    }
    throw error;
  }
}

function sendJson(res, status, payload, cacheControl = 'no-store') {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', cacheControl);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Vary', 'Origin');
  res.end(JSON.stringify(payload));
}

async function handler(req, res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Access-Control-Allow-Origin', '*');

  if (req.method === 'OPTIONS') {
    res.setHeader('Allow', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Accept, Content-Type');
    res.statusCode = 204;
    return res.end();
  }
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET, OPTIONS');
    return sendJson(res, 405, { error: 'method_not_allowed' });
  }

  const requestUrl = new URL(req.url || '/', 'https://auto-one.invalid');
  const type = String(req.query?.type ?? requestUrl.searchParams.get('type') ?? 'latest');
  const roundValue = req.query?.round ?? requestUrl.searchParams.get('round');

  try {
    if (!['latest', 'all', 'round', 'status'].includes(type)) {
      return sendJson(res, 400, {
        error: 'unsupported_type',
        supported: ['latest', 'all', 'round', 'status']
      });
    }
    if (type === 'round' && !asRound(roundValue)) {
      return sendJson(res, 400, { error: 'invalid_round' });
    }
    if (type === 'status') {
      return sendJson(res, 200, {
        source: 'Donghaeng Lottery official pension 720+ results',
        endpoint: LIST_URL,
        available: Boolean(CACHE.draws),
        rounds: CACHE.draws?.length || 0,
        fetchedAt: CACHE.fetchedAt ? new Date(CACHE.fetchedAt).toISOString() : null,
        stale: Boolean(CACHE.draws && Date.now() - CACHE.fetchedAt >= CACHE_TTL_MS)
      });
    }

    const result = await getHistory();
    res.setHeader('X-Pension720-Source', 'Donghaeng Lottery official API');
    if (result.stale) res.setHeader('X-Pension720-Stale', 'true');

    if (type === 'all') {
      return sendJson(res, 200, result.draws, 'public, s-maxage=300, stale-while-revalidate=1800');
    }
    if (type === 'latest') {
      return sendJson(res, 200, result.draws[result.draws.length - 1],
        'public, s-maxage=60, stale-while-revalidate=300');
    }
    if (type === 'round') {
      const round = asRound(roundValue);
      if (!round) return sendJson(res, 400, { error: 'invalid_round' });
      const draw = result.draws.find(item => item.round === round);
      if (!draw) return sendJson(res, 404, { error: 'round_not_found', round });
      return sendJson(res, 200, draw, 'public, s-maxage=3600, stale-while-revalidate=86400');
    }
    return sendJson(res, 400, {
      error: 'unsupported_type',
      supported: ['latest', 'all', 'round', 'status']
    });
  } catch (error) {
    const code = String(error?.message || 'data_unavailable')
      .replace(/[^a-z0-9_-]/gi, '_').slice(0, 80);
    return sendJson(res, 503, {
      error: 'pension720_data_unavailable',
      code,
      message: '공식 연금복권 당첨 데이터를 현재 확인할 수 없습니다.'
    });
  }
}

module.exports = handler;
module.exports.__test = {
  normalizeDate,
  sixDigits,
  normalizeDraw,
  extractRows,
  extractHistory,
  isContinuousHistory
};
