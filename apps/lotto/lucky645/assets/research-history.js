(function (root) {
  'use strict';
  const ARCHIVE_SCHEMA = 'lucky645-research-history-v1';
  const MAX_RUNS = 12;
  function finiteNumber(value, fallback, min = -Infinity, max = Infinity) {
    if (value === null || value === undefined || (typeof value === 'string' && !value.trim())) return fallback;
    const number = Number(value);
    return Number.isFinite(number) && number >= min && number <= max ? number : fallback;
  }
  function safeInteger(value, fallback, min = 0, max = Number.MAX_SAFE_INTEGER) {
    if (value === null || value === undefined || (typeof value === 'string' && !value.trim())) return fallback;
    const number = Number(value);
    return Number.isSafeInteger(number) && number >= min && number <= max ? number : fallback;
  }
  function normalizeReport(report) {
    if (!report || typeof report !== 'object' || Array.isArray(report)) throw new Error('연구 보고서 형식이 올바르지 않습니다.');
    const version = Number(report.version), createdAt = typeof report.createdAt === 'string' ? report.createdAt : '';
    const createdTime = Date.parse(createdAt), drawCount = Number(report.drawCount);
    const rawEvaluation = report.evaluation;
    const strategies = rawEvaluation && !Array.isArray(rawEvaluation) && rawEvaluation.strategies;
    if (!Number.isInteger(version) || version < 1 || version > 2 || !createdAt || !Number.isFinite(createdTime) ||
        !Number.isSafeInteger(drawCount) || drawCount < 150 || !Array.isArray(strategies) || strategies.length < 1 || strategies.length > 100)
      throw new Error('필수 연구 결과 필드 또는 버전이 올바르지 않습니다.');
    const fallbackBaseline = finiteNumber(rawEvaluation.baselineAverage, 0.8, 0, 6);
    const normalizedStrategies = strategies.map(item => {
      if (!item || typeof item !== 'object' || Array.isArray(item) || typeof item.id !== 'string' || !item.id.trim() ||
          typeof item.label !== 'string' || !item.label.trim() || item.id.length > 128 || item.label.length > 120)
        throw new Error('전략 이름 또는 ID가 올바르지 않습니다.');
      const average = finiteNumber(item.averageMatches, NaN, 0, 6);
      const baseline = finiteNumber(item.baselineAverage, fallbackBaseline, 0, 6);
      if (!Number.isFinite(average)) throw new Error('전략 평균 일치 데이터가 올바르지 않습니다.');
      const delta = finiteNumber(item.delta, average - baseline, -6, 6);
      const zScore = finiteNumber(item.zScore, 0, -1000, 1000);
      const randomWinRate = item.randomWinRate === undefined || item.randomWinRate === null
        ? null : finiteNumber(item.randomWinRate, null, 0, 1);
      const positiveFolds = item.positiveFolds === undefined || item.positiveFolds === null
        ? null : safeInteger(item.positiveFolds, null, 0, 20);
      const foldCount = item.foldCount === undefined || item.foldCount === null
        ? null : safeInteger(item.foldCount, null, 0, 20);
      return {
        ...item, averageMatches: average, baselineAverage: baseline, delta, zScore,
        randomWinRate, positiveFolds, foldCount,
        adjustedSignificance: item.adjustedSignificance === true
      };
    });
    const rawRunId = report.runId === undefined || report.runId === null ? createdAt : report.runId;
    if (typeof rawRunId !== 'string' || !rawRunId.trim() || rawRunId.length > 128)
      throw new Error('연구 실행 ID가 올바르지 않습니다.');
    const simulationCount = Number(report.simulationCount ?? (version === 1 ? 0 : NaN));
    if (!Number.isSafeInteger(simulationCount) || simulationCount < 0 || simulationCount > 10000000 || (version >= 2 && simulationCount < 1))
      throw new Error('시뮬레이션 횟수가 올바르지 않습니다.');
    let cloned;
    try { cloned = JSON.parse(JSON.stringify(report)); } catch (_) { throw new Error('연구 보고서를 안전하게 읽을 수 없습니다.'); }
    const evaluation = cloned.evaluation;
    evaluation.baselineAverage = fallbackBaseline;
    evaluation.candidateCount = safeInteger(evaluation.candidateCount, 0, 0, 100);
    evaluation.testStartRound = safeInteger(evaluation.testStartRound, 0, 0, 1000000);
    evaluation.testEndRound = safeInteger(evaluation.testEndRound, 0, 0, 1000000);
    evaluation.testCount = safeInteger(evaluation.testCount, 0, 0, 1000000);
    evaluation.trainingCount = safeInteger(evaluation.trainingCount, 0, 0, 1000000);
    evaluation.foldCount = safeInteger(evaluation.foldCount, 0, 0, 20);
    evaluation.baselineCount = safeInteger(evaluation.baselineCount, 0, 0, 500);
    evaluation.thresholdZ = finiteNumber(evaluation.thresholdZ, 3.5, 0, 100);
    evaluation.strategies = normalizedStrategies;
    if (evaluation.tournament && typeof evaluation.tournament === 'object' && !Array.isArray(evaluation.tournament)) {
      const tournament = evaluation.tournament;
      evaluation.tournament = {
        ...tournament,
        randomBaselineCount: safeInteger(tournament.randomBaselineCount, 0, 0, 500),
        randomMean: finiteNumber(tournament.randomMean, 0, 0, 6),
        randomStdDev: finiteNumber(tournament.randomStdDev, 0, 0, 6),
        randomP05: finiteNumber(tournament.randomP05, 0, 0, 6),
        randomP50: finiteNumber(tournament.randomP50, 0, 0, 6),
        randomP95: finiteNumber(tournament.randomP95, 0, 0, 6),
        topStrategyAverage: finiteNumber(tournament.topStrategyAverage, 0, 0, 6),
        topStrategyRandomWinRate: finiteNumber(tournament.topStrategyRandomWinRate, 0, 0, 1),
        note: typeof tournament.note === 'string' ? tournament.note.slice(0, 1000) : ''
      };
    } else {
      evaluation.tournament = null;
    }
    cloned.runId = String(report.runId || createdAt).slice(0, 128);
    cloned.createdAt = new Date(createdTime).toISOString();
    cloned.drawCount = drawCount;
    cloned.firstRound = safeInteger(cloned.firstRound, 1, 1, 1000000);
    cloned.lastRound = safeInteger(cloned.lastRound, drawCount, 1, 1000000);
    cloned.strategyCount = safeInteger(cloned.strategyCount, normalizedStrategies.length, 1, 100);
    cloned.simulationCount = simulationCount;
    cloned.elapsedMs = finiteNumber(cloned.elapsedMs, null, 0, 86400000);
    if (cloned.monteCarlo !== undefined && cloned.monteCarlo !== null) {
      const monte = cloned.monteCarlo;
      const attempts = safeInteger(monte && monte.attempts, 0, 1, 1000000);
      const numberCounts = Array.isArray(monte && monte.numberCounts) ? monte.numberCounts.map(value => safeInteger(value, -1, 0, 10000000)) : [];
      const matchCounts = Array.isArray(monte && monte.matchCounts) ? monte.matchCounts.map(value => safeInteger(value, -1, 0, 1000000)) : [];
      const groupedObserved = Array.isArray(monte && monte.groupedObserved) ? monte.groupedObserved.map(value => safeInteger(value, -1, 0, 1000000)) : [];
      const groupedExpected = Array.isArray(monte && monte.groupedExpected) ? monte.groupedExpected.map(value => finiteNumber(value, NaN, 0, 1000000)) : [];
      const totalSelections = safeInteger(monte && monte.totalSelections, -1, 0, 6000000);
      const expectedPerNumber = finiteNumber(monte && monte.expectedPerNumber, NaN, 0, 1000000);
      const chiSquare = finiteNumber(monte && monte.chiSquare, NaN, 0, 1000000000);
      const validMonte = attempts > 0 && numberCounts.length === 46 && matchCounts.length === 7 &&
        groupedObserved.length === 4 && groupedExpected.length === 4 &&
        numberCounts.every(value => value >= 0) && matchCounts.every(value => value >= 0) &&
        groupedObserved.every(value => value >= 0) && groupedExpected.every(Number.isFinite) &&
        numberCounts.reduce((sum, value) => sum + value, 0) === attempts * 6 &&
        matchCounts.reduce((sum, value) => sum + value, 0) === attempts &&
        groupedObserved[0] === matchCounts[0] && groupedObserved[1] === matchCounts[1] &&
        groupedObserved[2] === matchCounts[2] &&
        groupedObserved[3] === matchCounts[3] + matchCounts[4] + matchCounts[5] + matchCounts[6] &&
        groupedObserved.reduce((sum, value) => sum + value, 0) === attempts &&
        Math.abs(groupedExpected.reduce((sum, value) => sum + value, 0) - attempts) < 0.001 &&
        totalSelections === attempts * 6 && Math.abs(expectedPerNumber - (attempts * 6 / 45)) < 0.001 && Number.isFinite(chiSquare);
      cloned.monteCarlo = validMonte ? {
        ...monte, attempts, numberCounts, matchCounts, groupedObserved, groupedExpected,
        totalSelections, expectedPerNumber, chiSquare,
        note: typeof monte.note === 'string' ? monte.note.slice(0, 1000) : ''
      } : null;
    } else {
      cloned.monteCarlo = null;
    }
    if (new TextEncoder().encode(JSON.stringify(cloned)).length > 2097152) throw new Error('연구 보고서가 2MB 제한을 초과합니다.');
    return cloned;
  }
  function normalizeCandidate(item) {
    if (!item || typeof item !== 'object' || Array.isArray(item) ||
        typeof item.id !== 'string' || !item.id.trim() || item.id.length > 128 ||
        typeof item.label !== 'string' || !item.label.trim() || item.label.length > 120) return null;
    const createdAt = typeof item.createdAt === 'string' && Number.isFinite(Date.parse(item.createdAt))
      ? new Date(Date.parse(item.createdAt)).toISOString() : '';
    const family = typeof item.family === 'string' ? item.family.slice(0, 80) : '';
    const lookback = safeInteger(item.lookback, null, 0, 10000);
    return {
      id: item.id, label: item.label, family, lookback,
      testCount: safeInteger(item.testCount, 0, 0, 1000000),
      delta: finiteNumber(item.delta, 0, -6, 6),
      zScore: finiteNumber(item.zScore, 0, -1000, 1000),
      createdAt
    };
  }
  function normalizeCandidates(raw) {
    const byId = new Map();
    const rows = Array.isArray(raw) ? raw.slice(0, 1000) : [];
    for (const item of rows) {
      const normalized = normalizeCandidate(item);
      if (normalized && !byId.has(normalized.id)) byId.set(normalized.id, normalized);
      if (byId.size >= 100) break;
    }
    return Array.from(byId.values());
  }
  function mergeCandidates(...groups) {
    const byId = new Map();
    for (const group of groups) for (const item of normalizeCandidates(group)) byId.set(item.id, item);
    return Array.from(byId.values()).slice(0, 100);
  }
  function normalizeBackup(backup) {
    if (!backup || typeof backup !== 'object' || Array.isArray(backup) ||
        typeof backup.createdAt !== 'string' || !Number.isFinite(Date.parse(backup.createdAt)) ||
        !Array.isArray(backup.runs) || backup.runs.length < 1 || backup.runs.length > MAX_RUNS)
      throw new Error('연구 백업 형식이 올바르지 않습니다.');
    const runs = backup.runs.map(normalizeReport);
    const ids = new Set();
    for (const run of runs) {
      if (ids.has(run.runId)) throw new Error('연구 백업에 중복된 실행 ID가 있습니다.');
      ids.add(run.runId);
    }
    const report = backup.report ? normalizeReport(backup.report) : null;
    return {
      userId: typeof backup.userId === 'string' && backup.userId.trim() && backup.userId.length <= 256 ? backup.userId : 'local',
      createdAt: new Date(Date.parse(backup.createdAt)).toISOString(),
      runs, report, candidates: normalizeCandidates(backup.candidates)
    };
  }
  function normalizeArchive(raw) {
    if (!raw || raw.schema !== ARCHIVE_SCHEMA || !Array.isArray(raw.runs) || raw.runs.length < 1 || raw.runs.length > 100)
      throw new Error('LUCKY 645 연구 이력 JSON 파일이 아니거나 실행 목록이 올바르지 않습니다.');
    const rows = raw.runs.map(normalizeReport);
    const ids = new Set();
    for (const row of rows) {
      if (ids.has(row.runId)) throw new Error('백업 파일에 중복된 연구 실행 ID가 있습니다: ' + row.runId);
      ids.add(row.runId);
    }
    return rows;
  }
  function mergeRuns(...groups) {
    const byId = new Map();
    for (const group of groups) for (const raw of Array.isArray(group) ? group : []) {
      let item; try { item = normalizeReport(raw); } catch (_) { continue; }
      const key = item.runId || item.createdAt, existing = byId.get(key);
      // Later groups win timestamp ties, so the current local copy takes precedence over an imported/cloud copy.
      if (!existing || Date.parse(item.createdAt) >= Date.parse(existing.createdAt)) byId.set(key, item);
    }
    return Array.from(byId.values()).sort((a,b) => Date.parse(b.createdAt)-Date.parse(a.createdAt)).slice(0, MAX_RUNS);
  }
  function selectRunsToUpload(localRuns, remoteRuns) {
    const local = (Array.isArray(localRuns) ? localRuns : []).map(normalizeReport);
    const remote = (Array.isArray(remoteRuns) ? remoteRuns : []).map(normalizeReport);
    const merged = new Map(mergeRuns(remote, local).map(item => [item.runId || item.createdAt, item]));
    const remoteById = new Map(remote.map(item => [item.runId || item.createdAt, item]));
    return local.filter(item => {
      const key = item.runId || item.createdAt;
      const remoteItem = remoteById.get(key);
      if (!remoteItem) return true;
      const selected = merged.get(key);
      // Upload only when local wins the conflict resolution and its content differs.
      return JSON.stringify(selected) === JSON.stringify(item) &&
        JSON.stringify(item) !== JSON.stringify(remoteItem);
    });
  }
  const api = { normalizeReport, normalizeCandidate, normalizeCandidates, mergeCandidates, normalizeBackup, normalizeArchive, mergeRuns, selectRunsToUpload, MAX_RUNS };
  root.Lucky645ResearchHistory = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
