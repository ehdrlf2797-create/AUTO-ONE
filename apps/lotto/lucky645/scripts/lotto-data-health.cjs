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
  const body = await response.text();
  if (!body || body.length > maxChars || contentType.includes('text/html') && accept.includes('application/json') || body.trimStart().startsWith('<') && accept.includes('application/json')) {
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
  return a.every((value, index) => value === b[index]);
}

function formatNumber(value) {
  return Number(value || 0).toLocaleString('ko-KR');
}

function formatMoney(value) {
  return value == null ? '공식 확인 자료 없음' : formatNumber(value) + '원';
}

function buildSummary(report) {
  const lines = [
    '## LUCKY 645 주간 데이터 점검',
    '',
    '- 확인 시각(KST): ' + report.checkedAtKst,
    '- 공식 출처: [동행복권 당첨결과](' + URLS.officialPage + ')',
    '- 누적 JSON: ' + report.history.firstRound + '~' + report.history.lastRound + '회, ' + formatNumber(report.history.validRows) + '개 유효 행, 누락 ' + formatNumber(report.history.missingRounds) + '회, 중복 ' + formatNumber(report.history.duplicates) + '건',
    '- latest.json: ' + (report.latestMirror.round == null ? '확인 불가' : report.latestMirror.round + '회'),
    '- CSV: ' + report.csv.rounds + '회 (최신 ' + (report.csv.lastRound ?? '확인 불가') + '회), 연속성 ' + (report.csv.continuous ? '정상' : '오류') + ', 판매액 누락 ' + formatNumber(report.csv.missingSales) + '회, 총 당첨금 누락 ' + formatNumber(report.csv.missingPayout) + '회',
    ''
  ];

  if (report.official.available) {
    const first = report.official.firstPrize;
    lines.push(
      '- 공식 최신 회차: **' + report.official.round + '회 (' + (report.official.date || '추첨일 자료 없음') + ')**',
      '- 당첨번호: **' + report.official.numbers.join(', ') + '** + 보너스 **' + report.official.bonus + '**',
      '- 1등 당첨자: ' + (first?.winners == null ? '공식 확인 자료 없음' : formatNumber(first.winners) + '명'),
      '- 1인당 1등 당첨금: ' + formatMoney(first?.prize),
      '- 공식 ↔ 누적 JSON: ' + (report.official.matchesHistory ? '일치' : report.official.historyLag ? '미러 지연' : '불일치'),
      '- 공식 ↔ latest.json: ' + (report.official.matchesLatest ? '일치' : report.official.latestLag ? '미러 지연' : '불일치'),
      '- 공식 ↔ CSV: ' + (report.official.matchesCsv ? '일치' : '불일치')
    );
  } else {
    lines.push(
      '- 공식 최신 결과: **미게시 또는 접근 불가 — 공식 번호를 확인하지 못했습니다.**',
      '- 누적 JSON 최신 회차 ' + report.history.lastRound + '회는 참고 정보이며 공식 결과로 간주하지 않습니다.',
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

async function main() {
  const checkedAt = new Date();
  const checkedAtKst = new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul',
    dateStyle: 'medium',
    timeStyle: 'medium'
  }).format(checkedAt);

  const warnings = [];
  const errors = [];
  const officialResult = await fetchJson(URLS.officialLatest)
    .then(payload => ({ available: true, draw: extractOfficialLatest(payload) }))
    .catch(error => ({ available: false, error: error.message }));

  const [historyPayload, latestPayload, csvText] = await Promise.all([
    fetchJson(URLS.history),
    fetchJson(URLS.latest),
    fetchText(URLS.csv)
  ]);

  const historyAudit = domain.auditHistory(historyPayload);
  const history = historyAudit.draws;
  const latestMirror = domain.normalizeDraw(latestPayload) || domain.extractDraws(latestPayload).at(-1) || null;
  const csvDraws = source.parseCsv(csvText);
  const csvAudit = domain.auditDraws(csvDraws);
  const csvLatest = csvDraws.at(-1) || null;

  if (!historyAudit.isContinuous) errors.push('누적 JSON의 회차 연속성·중복·유효 행 검증 실패');
  if (!history.length) errors.push('누적 JSON에서 유효한 회차를 찾지 못했습니다.');
  if (!latestMirror) errors.push('latest.json에서 최신 회차를 읽지 못했습니다.');
  if (history.length && latestMirror && !sameDraw(history.at(-1), latestMirror)) {
    errors.push('all.json과 latest.json의 최신 회차/당첨번호/보너스가 일치하지 않습니다.');
  }
  if (!csvAudit.isContinuous) errors.push('CSV 회차 연속성·중복·유효 행 검증 실패');
  if (csvAudit.missingSalesRounds.length) errors.push('CSV 판매액 누락 회차가 ' + csvAudit.missingSalesRounds.length + '개 있습니다.');

  const official = officialResult.draw;
  let historyLag = false;
  let latestLag = false;
  let matchesCsv = false;
  if (!officialResult.available || !official) {
    warnings.push('공식 최신 결과를 확인하지 못했습니다. 당첨번호와 1등 당첨금은 보고하지 않습니다.');
  } else {
    matchesCsv = Boolean(csvLatest && sameDraw(official, csvLatest));
    if (!matchesCsv) {
      errors.push('공식 최신 결과와 CSV 최신 회차가 일치하지 않습니다.');
    }

    if (history.length && sameDraw(official, history.at(-1))) {
      // all.json is current.
    } else if (historyAudit.lastRound < official.round && matchesCsv) {
      historyLag = true;
      warnings.push('all.json이 공식/CSV보다 ' + (official.round - historyAudit.lastRound) + '회차 뒤처져 있습니다.');
    } else {
      errors.push('공식 최신 결과와 all.json이 일치하지 않으며 단순 지연으로 확인되지 않습니다.');
    }

    if (latestMirror && sameDraw(official, latestMirror)) {
      // latest.json is current.
    } else if (latestMirror && latestMirror.round < official.round && matchesCsv) {
      latestLag = true;
      warnings.push('latest.json이 공식/CSV보다 ' + (official.round - latestMirror.round) + '회차 뒤처져 있습니다.');
    } else {
      errors.push('공식 최신 결과와 latest.json이 일치하지 않으며 단순 지연으로 확인되지 않습니다.');
    }

    if (history.length && latestMirror && history.at(-1).round === latestMirror.round && !sameDraw(history.at(-1), latestMirror)) {
      errors.push('all.json과 latest.json은 같은 회차지만 당첨번호가 서로 다릅니다.');
    }
  }
  if (csvAudit.missingPayoutRounds.length) {
    warnings.push('CSV 총 당첨금 누락 회차: ' + csvAudit.missingPayoutRounds.length + '개 (공식 회차 원자료와 추가 대조 필요)');
  }

  const report = {
    checkedAtKst,
    history: {
      firstRound: historyAudit.firstRound,
      lastRound: historyAudit.lastRound,
      validRows: historyAudit.validRowCount,
      missingRounds: historyAudit.missingRoundCount,
      duplicates: historyAudit.duplicateRounds.length
    },
    csv: {
      rounds: csvAudit.validRowCount,
      continuous: csvAudit.isContinuous,
      missingSales: csvAudit.missingSalesRounds.length,
      missingPayout: csvAudit.missingPayoutRounds.length,
      lastRound: csvLatest?.round ?? null
    },
    latestMirror: { round: latestMirror?.round ?? null },
    official: official ? {
      available: true,
      round: official.round,
      date: official.date,
      numbers: official.numbers,
      bonus: official.bonus,
      firstPrize: (official.ranks || []).find(item => item.rank === 1) || null,
      matchesHistory: history.length ? sameDraw(official, history.at(-1)) : false,
      matchesLatest: latestMirror ? sameDraw(official, latestMirror) : false,
      matchesCsv,
      historyLag,
      latestLag
    } : {
      available: false,
      error: officialResult.error || 'official_latest_invalid'
    },
    warnings,
    errors
  };

  const summary = buildSummary(report);
  process.stdout.write(summary);
  if (process.env.GITHUB_STEP_SUMMARY) {
    require('node:fs').appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
  }

  if (errors.length) {
    process.stderr.write('LUCKY 645 data health check failed.\n');
    process.exitCode = 1;
  } else if (warnings.length) {
    process.stdout.write('LUCKY 645 data health check completed with warnings.\n');
  } else {
    process.stdout.write('LUCKY 645 data health check passed.\n');
  }
}

main().catch(error => {
  const message = '데이터 점검 실행 실패: ' + (error?.message || String(error));
  process.stderr.write(message + '\n');
  if (process.env.GITHUB_STEP_SUMMARY) {
    require('node:fs').appendFileSync(process.env.GITHUB_STEP_SUMMARY, '## LUCKY 645 주간 데이터 점검\n\n- 오류: ' + message + '\n');
  }
  process.exitCode = 1;
});
