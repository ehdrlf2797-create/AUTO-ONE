'use strict';

const path = require('node:path');

require(path.join(__dirname, '..', 'assets', 'draw-domain.js'));
require(path.join(__dirname, '..', 'assets', 'data-source.js'));

const domain = globalThis.Lucky645DataDomain.createDomain();
const source = globalThis.Lucky645DataSource.createAdapter({ normalizeDraw: domain.normalizeDraw });
const { extractOfficialLatest } = require('../api/lotto.js').__test;

const URLS = Object.freeze({
  officialLatest: 'https://www.dhlottery.co.kr/lt645/selectPstLt645Info.do',
  history: 'https://raw.githubusercontent.com/visionary153/lotto-api/main/results/all.json',
  latest: 'https://raw.githubusercontent.com/visionary153/lotto-api/main/results/latest.json',
  csv: 'https://cashlogy.kr/lotto/excel.csv',
  officialPage: 'https://www.dhlottery.co.kr/lt645/winNumber'
});

function requestError(message, metadata) {
  const error = new Error(message);
  error.metadata = metadata;
  return error;
}

async function fetchBody(url, accept, maxChars) {
  const response = await fetch(url, {
    method: 'GET',
    headers: { Accept: accept },
    signal: AbortSignal.timeout(20_000),
    redirect: 'follow'
  });
  const metadata = {
    status: response.status,
    contentType: response.headers.get('content-type') || '',
    byteLength: null,
    finalUrl: response.url || url
  };
  if (!response.ok) throw requestError('HTTP ' + response.status, metadata);

  const declaredLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > maxChars) {
    throw requestError('응답 크기 제한 초과', metadata);
  }

  const body = await response.text();
  metadata.byteLength = new TextEncoder().encode(body).length;
  if (!body || body.length > maxChars ||
      (metadata.contentType.includes('text/html') && accept.includes('application/json')) ||
      (body.trimStart().startsWith('<') && accept.includes('application/json'))) {
    throw requestError('응답 형식 또는 크기 확인 실패', metadata);
  }
  return { body, metadata };
}

async function fetchJson(url) {
  const result = await fetchBody(url, 'application/json', 16 * 1024 * 1024);
  try {
    return { payload: JSON.parse(result.body), metadata: result.metadata };
  } catch (_) {
    throw requestError('JSON 파싱 실패', result.metadata);
  }
}

async function fetchText(url) {
  const result = await fetchBody(url, 'text/csv,text/plain;q=0.9,*/*;q=0.8', 8 * 1024 * 1024);
  return { payload: result.body, metadata: result.metadata };
}

function unwrapResponse(response) {
  if (response && typeof response === 'object' && !Array.isArray(response) &&
      Object.prototype.hasOwnProperty.call(response, 'payload') &&
      Object.prototype.hasOwnProperty.call(response, 'metadata')) {
    return { payload: response.payload, metadata: response.metadata };
  }
  return { payload: response, metadata: null };
}

function mapResponse(response, transform) {
  const result = unwrapResponse(response);
  try {
    return { payload: transform(result.payload), metadata: result.metadata };
  } catch (error) {
    if (error && !error.metadata) error.metadata = result.metadata;
    throw error;
  }
}

function sameDraw(left, right) {
  if (!left || !right || left.round !== right.round || left.bonus !== right.bonus) return false;
  const a = [...left.numbers].sort((x, y) => x - y);
  const b = [...right.numbers].sort((x, y) => x - y);
  return a.length === 6 && b.length === 6 &&
    a.every((value, index) => value === b[index]);
}

function capture(task) {
  return Promise.resolve()
    .then(task)
    .then(response => {
      const result = unwrapResponse(response);
      return { available: true, value: result.payload, metadata: result.metadata };
    })
    .catch(error => ({
      available: false,
      error: String(error?.message || error || '알 수 없는 오류').slice(0, 240),
      metadata: error?.metadata || null
    }));
}

function summarizeAudit(audit) {
  if (!audit) return null;
  return {
    firstRound: audit.firstRound,
    lastRound: audit.lastRound,
    validRows: audit.validRowCount,
    invalidRows: audit.invalidRowCount,
    missingRounds: audit.missingRoundCount,
    duplicates: audit.duplicateRounds.length,
    duplicateRoundNumbers: audit.duplicateRounds,
    continuous: audit.isContinuous,
    missingSales: audit.missingSalesRounds.length,
    missingPayout: audit.missingPayoutRounds.length
  };
}

function compareFeedToOfficial(official, feed) {
  if (!official || !feed) return { status: 'unavailable', lagRounds: null };
  if (feed.round < official.round) {
    return { status: 'lag', lagRounds: official.round - feed.round };
  }
  if (feed.round > official.round) {
    return { status: 'ahead', lagRounds: feed.round - official.round };
  }
  return { status: sameDraw(official, feed) ? 'match' : 'mismatch', lagRounds: 0 };
}

function parseMoney(value) {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
  }
  if (typeof value !== 'string') return null;

  const normalized = value.trim();
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(normalized)) return null;

  const number = Number(normalized.replace(/,/g, ''));
  return Number.isSafeInteger(number) && number >= 0 ? number : null;
}

function rankPayoutTotal(draw) {
  if (!Array.isArray(draw?.ranks)) return null;
  const ranks = new Map();
  for (const item of draw.ranks) {
    const rank = Number(item?.rank);
    if (!Number.isInteger(rank) || rank < 1 || rank > 5 || ranks.has(rank)) return null;
    const prize = parseMoney(item?.prize);
    const winners = parseMoney(item?.winners);
    if (prize === null || winners === null) return null;
    ranks.set(rank, { prize, winners });
  }
  if ([1, 2, 3, 4, 5].some(rank => !ranks.has(rank))) return null;
  const total = [1, 2, 3, 4, 5].reduce((sum, rank) => {
    const item = ranks.get(rank);
    return sum + item.prize * item.winners;
  }, 0);
  return Number.isSafeInteger(total) ? total : null;
}

function compareMoney(actual, expected) {
  const left = parseMoney(actual);
  const right = parseMoney(expected);
  if (left === null || right === null) {
    return { status: 'unavailable', actual: left, expected: right, difference: null };
  }
  return {
    status: left === right ? 'match' : 'mismatch',
    actual: left,
    expected: right,
    difference: left - right
  };
}

function rawDrawRows(payload) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.draws)) return payload.draws;
  if (Array.isArray(payload?.results)) return payload.results;
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload?.data?.list)) return payload.data.list;
  return payload && typeof payload === 'object' ? [payload] : [];
}

function rawRound(draw) {
  const value = Number(draw?.round ?? draw?.draw_no ?? draw?.ltEpsd ?? draw?.drwNo);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

function findRawDraw(payload, round) {
  return rawDrawRows(payload)
    .filter(item => rawRound(item) === round)
    .at(-1) || null;
}

function compareMirrorSalesToOfficial(payload, feed, official) {
  if (!payload || !feed || !official || feed.round !== official.round) {
    return { status: 'unavailable', reported: null, officialSales: official?.totalSales ?? null, matchesPayout: false };
  }
  const raw = findRawDraw(payload, feed.round);
  const reported = parseMoney(raw?.totalSales);
  if (reported === null) {
    return { status: 'missing', reported: null, officialSales: official.totalSales ?? null, matchesPayout: false };
  }
  return {
    status: reported === parseMoney(official.totalSales) ? 'match' : 'mismatch',
    reported,
    officialSales: parseMoney(official.totalSales),
    matchesPayout: reported === parseMoney(official.totalPrizePayout)
  };
}

function auditHistorySales(payload, csvDraws) {
  const rows = rawDrawRows(payload);
  const csvByRound = new Map((Array.isArray(csvDraws) ? csvDraws : []).map(item => [item.round, item]));
  const result = { checked: 0, matches: 0, mismatches: 0, mismatchesMatchingPayout: 0, missing: 0 };
  for (const raw of rows) {
    const round = rawRound(raw);
    const csv = round === null ? null : csvByRound.get(round);
    const jsonSales = parseMoney(raw?.totalSales);
    const csvSales = parseMoney(csv?.totalSales);
    if (round === null || !csv || jsonSales === null || csvSales === null) {
      result.missing++;
      continue;
    }
    result.checked++;
    if (jsonSales === csvSales) {
      result.matches++;
    } else {
      result.mismatches++;
      if (jsonSales === rankPayoutTotal(raw)) result.mismatchesMatchingPayout++;
    }
  }
  return result;
}

function compareRankBreakdown(left, right) {
  if (!left || !right || left.round !== right.round) {
    return { status: 'unavailable', ranks: [] };
  }
  const leftRanks = new Map((left.ranks || []).map(item => [Number(item.rank), item]));
  const rightRanks = new Map((right.ranks || []).map(item => [Number(item.rank), item]));
  const ranks = [1, 2, 3, 4, 5].map(rank => {
    const official = leftRanks.get(rank);
    const csv = rightRanks.get(rank);
    const officialPrize = parseMoney(official?.prize);
    const csvPrize = parseMoney(csv?.prize);
    const officialWinners = parseMoney(official?.winners);
    const csvWinners = parseMoney(csv?.winners);
    if ([officialPrize, csvPrize, officialWinners, csvWinners].some(value => value === null)) {
      return { rank, status: 'incomplete', officialPrize, csvPrize, officialWinners, csvWinners };
    }
    return {
      rank,
      status: officialPrize === csvPrize && officialWinners === csvWinners ? 'match' : 'mismatch',
      officialPrize,
      csvPrize,
      officialWinners,
      csvWinners
    };
  });
  const status = ranks.some(item => item.status === 'mismatch')
    ? 'mismatch'
    : ranks.some(item => item.status === 'incomplete') ? 'incomplete' : 'match';
  return { status, ranks };
}

function compareDrawMoney(official, feed, comparison, field) {
  if (!official || !feed || comparison?.status !== 'match') {
    return { status: 'unavailable', actual: parseMoney(official?.[field]), expected: parseMoney(feed?.[field]), difference: null };
  }
  return compareMoney(official[field], feed[field]);
}

function describeAmountStatus(status) {
  if (status === 'match') return '일치';
  if (status === 'mismatch') return '불일치';
  if (status === 'incomplete') return '자료 불완전';
  if (status === 'missing') return '자료 누락';
  return '비교 불가';
}

function formatSourceMetadata(label, metadata) {
  if (!metadata) return '- ' + label + ': 응답 메타데이터 없음';
  const status = metadata.status == null ? 'HTTP 상태 미상' : 'HTTP ' + metadata.status;
  const contentType = metadata.contentType || 'Content-Type 없음';
  const byteLength = metadata.byteLength == null ? '크기 미상' : formatNumber(metadata.byteLength) + 'B';
  const finalUrl = metadata.finalUrl ? ' · 최종 URL ' + metadata.finalUrl : '';
  return '- ' + label + ': ' + status + ' · ' + contentType + ' · ' + byteLength + finalUrl;
}

function formatAmountCheck(label, check) {
  return '- ' + label + ': ' + describeAmountStatus(check?.status) +
    ' (' + formatMoney(check?.actual) + ' ↔ ' + formatMoney(check?.expected) + ')';
}

function formatRankBreakdown(check, label = '순위별 당첨금·당첨 게임 수') {
  const failures = (check?.ranks || [])
    .filter(item => item.status !== 'match')
    .map(item => item.rank + '등 ' + describeAmountStatus(item.status));
  return '- ' + label + ': ' + describeAmountStatus(check?.status) +
    (failures.length ? ' (' + failures.join(', ') + ')' : '');
}

function formatHistorySalesCheck(check) {
  if (!check) return '- all.json 판매액 필드 ↔ CSV: 확인 불가';
  return '- all.json 판매액 필드 ↔ CSV: ' +
    formatNumber(check.matches) + '/' + formatNumber(check.checked) + '회 일치, ' +
    formatNumber(check.mismatches) + '회 불일치, ' +
    formatNumber(check.missing) + '회 비교 자료 누락' +
    (check.mismatchesMatchingPayout
      ? ' (' + formatNumber(check.mismatchesMatchingPayout) + '회는 JSON 지급액 합계와 일치)'
      : '');
}

function describeComparison(result) {
  if (!result || result.status === 'unavailable') return '비교 불가(출처 접근 또는 데이터 확인 실패)';
  if (result.status === 'match') return '일치';
  if (result.status === 'lag') return result.lagRounds + '회차 지연';
  if (result.status === 'ahead') return '공식보다 ' + result.lagRounds + '회 앞섬';
  return '불일치(동일 회차의 번호 또는 보너스 차이)';
}

async function collectReport(options = {}) {
  const loadJson = options.fetchJsonImpl || fetchJson;
  const loadText = options.fetchTextImpl || fetchText;
  const checkedAt = options.checkedAt instanceof Date ? options.checkedAt : new Date();
  const checkedAtKst = new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul',
    dateStyle: 'medium',
    timeStyle: 'medium'
  }).format(checkedAt);

  // Query each provider independently and retain response metadata for the report.
  const [officialResult, historyResult, latestResult, csvResult] = await Promise.all([
    capture(async () => mapResponse(await loadJson(URLS.officialLatest), payload => {
      const draw = extractOfficialLatest(payload);
      if (!draw) throw new Error('공식 최신 회차 응답을 해석하지 못했습니다.');
      return { draw, rawPayload: payload };
    })),
    capture(async () => mapResponse(await loadJson(URLS.history), payload => ({
      audit: domain.auditHistory(payload),
      rawPayload: payload
    }))),
    capture(async () => mapResponse(await loadJson(URLS.latest), payload => {
      const draw = domain.normalizeDraw(payload) || domain.extractDraws(payload).at(-1) || null;
      if (!draw) throw new Error('latest.json에서 유효한 회차를 찾지 못했습니다.');
      return { draw, rawPayload: payload };
    })),
    capture(async () => mapResponse(await loadText(URLS.csv), csvText => {
      const rawRows = Math.max(0,
        String(csvText).replace(/^\uFEFF/, '').split(/\r?\n/).filter(line => line.trim()).length - 1
      );
      const parsed = source.parseCsv(csvText);
      return {
        audit: domain.auditDraws(parsed, Math.max(0, rawRows - parsed.length), rawRows),
        rawRows
      };
    }))
  ]);

  const warnings = [];
  const errors = [];
  const officialValue = officialResult.available ? officialResult.value : null;
  const historyValue = historyResult.available ? historyResult.value : null;
  const latestValue = latestResult.available ? latestResult.value : null;
  const csvValue = csvResult.available ? csvResult.value : null;
  const official = officialValue?.draw || null;
  const historyAudit = historyValue?.audit || null;
  const latestMirror = latestValue?.draw || null;
  const csvAudit = csvValue?.audit || null;
  const historyLatest = historyAudit?.draws?.at(-1) || null;
  const csvLatest = csvAudit?.draws?.at(-1) || null;
  const sourceMetadata = {
    officialLatest: officialResult.metadata,
    history: historyResult.metadata,
    latest: latestResult.metadata,
    csv: csvResult.metadata
  };

  if (!official) {
    errors.push('동행복권 공식 최신 결과를 확인하지 못했습니다: ' + officialResult.error);
    warnings.push('공식 결과가 미게시되었거나 접근할 수 없습니다. 당첨번호와 당첨금은 보고하지 않습니다.');
  }

  if (!historyAudit) {
    warnings.push('누적 JSON(all.json) 접근 또는 파싱 실패: ' + historyResult.error);
  } else if (!historyAudit.isContinuous) {
    errors.push(
      '누적 JSON 무결성 오류: 무효 ' + historyAudit.invalidRowCount +
      '행, 누락 ' + historyAudit.missingRoundCount +
      '회, 중복 회차 ' + historyAudit.duplicateRounds.length + '개'
    );
  }

  if (!latestMirror) {
    warnings.push('최신 JSON(latest.json) 접근 또는 파싱 실패: ' + latestResult.error);
  }

  if (!csvAudit) {
    warnings.push('CSV 자료 접근 또는 파싱 실패: ' + csvResult.error);
  } else {
    if (!csvAudit.isContinuous) {
      errors.push(
        'CSV 무결성 오류: 무효 ' + csvAudit.invalidRowCount +
        '행, 누락 ' + csvAudit.missingRoundCount +
        '회, 중복 회차 ' + csvAudit.duplicateRounds.length + '개'
      );
    }
    if (csvAudit.missingSalesRounds.length) {
      errors.push('CSV 판매액 누락 회차가 ' + csvAudit.missingSalesRounds.length + '개 있습니다.');
    }
    if (csvAudit.missingPayoutRounds.length) {
      warnings.push('CSV 총 당첨금 누락 회차가 ' + csvAudit.missingPayoutRounds.length + '개 있습니다.');
    }
  }

  if (historyLatest && latestMirror) {
    if (historyLatest.round === latestMirror.round && !sameDraw(historyLatest, latestMirror)) {
      errors.push('all.json과 latest.json은 같은 회차지만 당첨번호 또는 보너스가 다릅니다.');
    } else if (historyLatest.round > latestMirror.round) {
      warnings.push('latest.json이 all.json보다 ' + (historyLatest.round - latestMirror.round) + '회차 뒤처져 있습니다.');
    } else if (historyLatest.round < latestMirror.round) {
      warnings.push('all.json이 latest.json보다 ' + (latestMirror.round - historyLatest.round) + '회차 뒤처져 있습니다.');
    }
  }

  const comparisons = {
    history: compareFeedToOfficial(official, historyLatest),
    latest: compareFeedToOfficial(official, latestMirror),
    csv: compareFeedToOfficial(official, csvLatest)
  };

  if (official) {
    for (const [key, label] of [
      ['history', 'all.json'],
      ['latest', 'latest.json'],
      ['csv', 'CSV']
    ]) {
      const comparison = comparisons[key];
      if (comparison.status === 'lag') {
        warnings.push(label + '이 공식 최신 결과보다 ' + comparison.lagRounds + '회차 뒤처져 있습니다.');
      } else if (comparison.status === 'ahead') {
        errors.push(label + '이 공식 최신 결과보다 ' + comparison.lagRounds + '회 앞선 회차를 포함합니다.');
      } else if (comparison.status === 'mismatch') {
        errors.push('공식 최신 결과와 ' + label + '의 같은 회차 당첨번호 또는 보너스가 일치하지 않습니다.');
      }
    }
  }

  const amountChecks = {
    officialRankPayout: compareMoney(rankPayoutTotal(official), official?.totalPrizePayout),
    csvSales: compareDrawMoney(official, csvLatest, comparisons.csv, 'totalSales'),
    csvPayout: compareDrawMoney(official, csvLatest, comparisons.csv, 'totalPrizePayout'),
    rankBreakdown: comparisons.csv.status === 'match'
      ? compareRankBreakdown(official, csvLatest)
      : { status: 'unavailable', ranks: [] },
    historyJsonRanks: comparisons.history.status === 'match'
      ? compareRankBreakdown(official, historyLatest)
      : { status: 'unavailable', ranks: [] },
    latestJsonRanks: comparisons.latest.status === 'match'
      ? compareRankBreakdown(official, latestMirror)
      : { status: 'unavailable', ranks: [] },
    historyJsonSales: auditHistorySales(historyValue?.rawPayload, csvAudit?.draws),
    historyLatestJsonSales: compareMirrorSalesToOfficial(historyValue?.rawPayload, historyLatest, official),
    latestJsonSales: compareMirrorSalesToOfficial(latestValue?.rawPayload, latestMirror, official)
  };

  if (official && amountChecks.officialRankPayout.status === 'mismatch') {
    errors.push('공식 등수별 당첨금 × 당첨 게임 합계가 공식 총 당첨금과 일치하지 않습니다.');
  } else if (official && amountChecks.officialRankPayout.status === 'unavailable') {
    warnings.push('공식 등수별 지급 자료가 불완전해 총 당첨금 합계를 검산하지 못했습니다.');
  }

  for (const [key, label] of [
    ['historyJsonRanks', 'all.json 최신 회차'],
    ['latestJsonRanks', 'latest.json']
  ]) {
    const check = amountChecks[key];
    if (check.status === 'mismatch') {
      warnings.push(label + '의 등수별 당첨금 또는 당첨 게임 수가 공식 결과와 다릅니다.');
    } else if (check.status === 'incomplete') {
      warnings.push(label + '의 등수별 지급 자료가 불완전합니다.');
    }
  }

  if (comparisons.csv.status === 'match') {
    for (const [key, label] of [
      ['csvSales', '공식 판매액과 CSV 판매액'],
      ['csvPayout', '공식 총 당첨금과 CSV 산출 당첨금'],
      ['rankBreakdown', '공식 결과와 CSV의 등수별 당첨금·당첨 게임 수']
    ]) {
      const check = amountChecks[key];
      if (check.status === 'mismatch') {
        errors.push(label + '이 일치하지 않습니다.');
      } else if (check.status === 'unavailable' || check.status === 'incomplete') {
        warnings.push(label + ' 자료가 불완전해 대조하지 못했습니다.');
      }
    }
  }

  for (const [key, label] of [
    ['historyLatestJsonSales', 'all.json 최신 회차'],
    ['latestJsonSales', 'latest.json']
  ]) {
    const check = amountChecks[key];
    if (check.status === 'mismatch') {
      warnings.push(
        label + '의 totalSales ' + formatMoney(check.reported) +
        '가 공식 판매액 ' + formatMoney(check.officialSales) + '과 다릅니다.' +
        (check.matchesPayout ? ' 공식 총 당첨금과 같으므로 판매액 통계에 사용하지 않아야 합니다.' : '')
      );
    }
  }
  if (amountChecks.historyJsonSales.mismatches) {
    warnings.push(
      'all.json의 totalSales가 CSV 판매액과 ' + formatNumber(amountChecks.historyJsonSales.mismatches) +
      '회 다릅니다. 이 필드는 판매액으로 신뢰하지 마세요.'
    );
  }
  if (historyAudit && csvAudit && amountChecks.historyJsonSales.missing) {
    warnings.push(
      'all.json과 CSV 판매액을 ' + formatNumber(amountChecks.historyJsonSales.missing) +
      '회 비교하지 못했습니다. 회차 범위 또는 판매액 필드 누락을 확인하세요.'
    );
  }

  const expectedContentTypes = {
    officialLatest: ['application/json'],
    history: ['application/json', 'text/plain'],
    latest: ['application/json', 'text/plain'],
    csv: ['text/csv']
  };
  for (const [key, metadata] of Object.entries(sourceMetadata)) {
    if (!metadata) continue;
    if (metadata.status >= 200 && metadata.status < 300) {
      const observedType = String(metadata.contentType || '').split(';')[0].trim().toLowerCase();
      if (!expectedContentTypes[key].includes(observedType)) {
        warnings.push(key + ' 응답 Content-Type이 예상 형식과 다릅니다: ' + (observedType || '없음'));
      }
    }
    if (metadata.finalUrl && metadata.finalUrl !== URLS[key === 'officialLatest' ? 'officialLatest' : key]) {
      warnings.push(key + ' 최종 URL이 설정된 공급원 주소와 다릅니다.');
    }
  }

  const officialFirstPrize = official?.ranks?.find(item => item.rank === 1) || null;

    return {
    checkedAtKst,
    official: official ? {
      available: true,
      round: official.round,
      date: official.date,
      numbers: official.numbers,
      bonus: official.bonus,
      totalSales: official.totalSales,
      totalPrizePayout: official.totalPrizePayout,
      firstPrize: officialFirstPrize
    } : {
      available: false,
      error: officialResult.error
    },
    history: {
      available: Boolean(historyAudit),
      ...summarizeAudit(historyAudit)
    },
    latestMirror: {
      available: Boolean(latestMirror),
      round: latestMirror?.round ?? null
    },
    csv: {
      available: Boolean(csvAudit),
      ...(summarizeAudit(csvAudit) || {}),
      rounds: csvAudit?.validRowCount ?? 0
    },
    comparisons,
    amountChecks,
    sourceMetadata,
    warnings,
    errors
  };
}

function formatNumber(value) {
  return Number(value || 0).toLocaleString('ko-KR');
}

function formatMoney(value) {
  return value == null ? '공식 확인 자료 없음' : formatNumber(value) + '원';
}

function formatAudit(label, audit) {
  if (!audit?.available) return '- ' + label + ': 확인 불가';
  return '- ' + label + ': ' +
    (audit.firstRound ?? '확인 불가') + '~' + (audit.lastRound ?? '확인 불가') +
    '회, 유효 ' + formatNumber(audit.validRows) +
    '행, 무효 ' + formatNumber(audit.invalidRows) +
    '행, 누락 ' + formatNumber(audit.missingRounds) +
    '회, 중복 회차 ' + formatNumber(audit.duplicates) +
    '개, 연속성 ' + (audit.continuous ? '정상' : '오류');
}

function buildSummary(report) {
  const lines = [
    '## LUCKY 645 주간 데이터 점검',
    '',
    '- 확인 시각(KST): ' + report.checkedAtKst,
    '- 공식 출처: [동행복권 당첨결과](' + URLS.officialPage + ')',
    formatAudit('누적 JSON', report.history),
    '- latest.json: ' + (report.latestMirror.available ? report.latestMirror.round + '회' : '확인 불가'),
    formatAudit('CSV', report.csv),
    '- CSV 판매액 누락: ' + formatNumber(report.csv.missingSales ?? 0) + '회',
    '- CSV 총 당첨금 누락: ' + formatNumber(report.csv.missingPayout ?? 0) + '회',
    ''
  ];

  if (report.official.available) {
    const first = report.official.firstPrize;
    lines.push(
      '- 공식 최신 회차: **' + report.official.round + '회 (' + (report.official.date || '추첨일 자료 없음') + ')**',
      '- 당첨번호: **' + report.official.numbers.join(', ') + '** + 보너스 **' + report.official.bonus + '**',
      '- 1등 당첨자: ' + (first?.winners == null ? '공식 확인 자료 없음' : formatNumber(first.winners) + '명'),
      '- 1인당 1등 당첨금: ' + formatMoney(first?.prize),
      '- 공식 ↔ 누적 JSON: ' + describeComparison(report.comparisons.history),
      '- 공식 ↔ latest.json: ' + describeComparison(report.comparisons.latest),
      '- 공식 ↔ CSV: ' + describeComparison(report.comparisons.csv)
    );
  } else {
    lines.push(
      '- 공식 최신 결과: **미게시 또는 접근 불가 — 공식 번호와 당첨금을 확인하지 못했습니다.**',
      '- 공식 오류: ' + report.official.error
    );
  }

  if (report.amountChecks) {
    lines.push(
      '',
      '### 금액 검증',
      formatAmountCheck('공식 등수별 지급액 합 ↔ 공식 총 당첨금', report.amountChecks.officialRankPayout),
      formatAmountCheck('공식 판매액 ↔ CSV 판매액', report.amountChecks.csvSales),
      formatAmountCheck('공식 총 당첨금 ↔ CSV 산출 당첨금', report.amountChecks.csvPayout),
      formatRankBreakdown(report.amountChecks.rankBreakdown, '공식 결과 ↔ CSV 등수별 금액·당첨자 수'),
      formatRankBreakdown(report.amountChecks.historyJsonRanks, '공식 결과 ↔ all.json 등수별 금액·당첨자 수'),
      formatRankBreakdown(report.amountChecks.latestJsonRanks, '공식 결과 ↔ latest.json 등수별 금액·당첨자 수'),
      formatHistorySalesCheck(report.amountChecks.historyJsonSales)
    );
  }

  if (report.sourceMetadata) {
    lines.push(
      '',
      '### 공급원 응답',
      formatSourceMetadata('공식 API', report.sourceMetadata.officialLatest),
      formatSourceMetadata('누적 JSON', report.sourceMetadata.history),
      formatSourceMetadata('최신 JSON', report.sourceMetadata.latest),
      formatSourceMetadata('CSV', report.sourceMetadata.csv)
    );
  }

  if (report.warnings.length) {
    lines.push('', '### 경고', ...report.warnings.map(item => '- ' + item));
  }
  if (report.errors.length) {
    lines.push('', '### 오류', ...report.errors.map(item => '- ' + item));
  }
  lines.push('', '이 보고서는 데이터 출처의 일치·연속성만 점검하며 당첨 예측이나 확률 상승을 의미하지 않습니다.');
  return lines.join('\n') + '\n';
}

async function main(options = {}) {
  const report = await collectReport(options);
  const summary = buildSummary(report);
  process.stdout.write(summary);
  if (process.env.GITHUB_STEP_SUMMARY) {
    require('node:fs').appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
  }

  if (report.errors.length) {
    process.stderr.write('LUCKY 645 data health check failed.\n');
    process.exitCode = 1;
  } else if (report.warnings.length) {
    process.stdout.write('LUCKY 645 data health check completed with warnings.\n');
  } else {
    process.stdout.write('LUCKY 645 data health check passed.\n');
  }
}

if (require.main === module) {
  main().catch(error => {
    const message = '데이터 점검 실행 실패: ' + (error?.message || String(error));
    process.stderr.write(message + '\n');
    if (process.env.GITHUB_STEP_SUMMARY) {
      require('node:fs').appendFileSync(
        process.env.GITHUB_STEP_SUMMARY,
        '## LUCKY 645 주간 데이터 점검\n\n- 오류: ' + message + '\n'
      );
    }
    process.exitCode = 1;
  });
}

module.exports = {
  URLS,
  sameDraw,
  compareFeedToOfficial,
  parseMoney,
  rankPayoutTotal,
  compareMoney,
  compareMirrorSalesToOfficial,
  auditHistorySales,
  compareRankBreakdown,
  collectReport,
  buildSummary
};
