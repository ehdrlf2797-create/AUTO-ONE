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

async function fetchBody(url, accept, maxChars) {
  const response = await fetch(url, {
    method: 'GET',
    headers: { Accept: accept },
    signal: AbortSignal.timeout(20_000),
    redirect: 'follow'
  });
  if (!response.ok) throw new Error('HTTP ' + response.status);

  const contentType = response.headers.get('content-type') || '';
  const declaredLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > maxChars) {
    throw new Error('응답 크기 제한 초과');
  }

  const body = await response.text();
  if (!body || body.length > maxChars ||
      (contentType.includes('text/html') && accept.includes('application/json')) ||
      (body.trimStart().startsWith('<') && accept.includes('application/json'))) {
    throw new Error('응답 형식 또는 크기 확인 실패');
  }
  return { body, contentType, status: response.status };
}

async function fetchJson(url) {
  const result = await fetchBody(url, 'application/json', 16 * 1024 * 1024);
  try {
    return JSON.parse(result.body);
  } catch (_) {
    throw new Error('JSON 파싱 실패');
  }
}

async function fetchText(url) {
  return (await fetchBody(url, 'text/csv,text/plain;q=0.9,*/*;q=0.8', 8 * 1024 * 1024)).body;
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
    .then(value => ({ available: true, value }))
    .catch(error => ({
      available: false,
      error: String(error?.message || error || '알 수 없는 오류').slice(0, 240)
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

  // Each provider is queried independently. One failed mirror must not hide
  // a valid official result or the successful responses from other providers.
  const [officialResult, historyResult, latestResult, csvResult] = await Promise.all([
    capture(async () => {
      const payload = await loadJson(URLS.officialLatest);
      const draw = extractOfficialLatest(payload);
      if (!draw) throw new Error('공식 최신 회차 응답을 해석하지 못했습니다.');
      return draw;
    }),
    capture(async () => {
      const payload = await loadJson(URLS.history);
      return domain.auditHistory(payload);
    }),
    capture(async () => {
      const payload = await loadJson(URLS.latest);
      const draw = domain.normalizeDraw(payload) || domain.extractDraws(payload).at(-1) || null;
      if (!draw) throw new Error('latest.json에서 유효한 회차를 찾지 못했습니다.');
      return draw;
    }),
    capture(async () => {
      const csvText = await loadText(URLS.csv);
      const rawRows = Math.max(0,
        String(csvText).replace(/^\uFEFF/, '').split(/\r?\n/).filter(line => line.trim()).length - 1
      );
      const parsed = source.parseCsv(csvText);
      return domain.auditDraws(parsed, Math.max(0, rawRows - parsed.length), rawRows);
    })
  ]);

  const warnings = [];
  const errors = [];
  const official = officialResult.available ? officialResult.value : null;
  const historyAudit = historyResult.available ? historyResult.value : null;
  const latestMirror = latestResult.available ? latestResult.value : null;
  const csvAudit = csvResult.available ? csvResult.value : null;
  const historyLatest = historyAudit?.draws?.at(-1) || null;
  const csvLatest = csvAudit?.draws?.at(-1) || null;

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

  const officialFirstPrize = official?.ranks?.find(item => item.rank === 1) || null;

  return {
    checkedAtKst,
    official: official ? {
      available: true,
      round: official.round,
      date: official.date,
      numbers: official.numbers,
      bonus: official.bonus,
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
  collectReport,
  buildSummary
};
