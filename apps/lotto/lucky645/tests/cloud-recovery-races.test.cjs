'use strict';

const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');

const appSource = fs.readFileSync(path.join(__dirname, '../assets/app.js'), 'utf8');

function extract(startMarker, endMarker) {
  const start = appSource.indexOf(startMarker);
  const end = appSource.indexOf(endMarker.replace(/^\n+/, ''), start);
  assert.notEqual(start, -1, 'missing source marker: ' + startMarker);
  assert.ok(end > start, 'missing source end marker: ' + endMarker);
  return appSource.slice(start, end);
}

const importDependencies = [
  extract('function sortNums(', '\nfunction normalizeSyncTimestamp('),
  extract('function normalizeSyncTimestamp(', '\nfunction normalizeSavedEntry('),
  extract('function normalizeSavedEntry(', '\nfunction normalizeSavedCheckRecord('),
  extract('function normalizeSavedCheckRecord(', '\nfunction loadSavedCheckHistory('),
  extract('function writeStorageTransaction(', '\nasync function importSavedBackup(file)')
].join('\n');

const importerSource = extract('async function importSavedBackup(file)', '\nfunction modeLabel(mode)');

function createImportHarness({ failOnKey = '' } = {}) {
  const storage = new Map([
    ['saved', JSON.stringify([{ id: 'before-saved', numbers: [1, 2, 3, 4, 5, 6] }])],
    ['history', JSON.stringify([{ id: 'before-history' }])],
    ['meta', JSON.stringify({ lastRound: 10, lastStatus: '기존' })]
  ]);
  const messages = [];
  const calls = { confirms: 0, writes: [] };
  const context = {
    cloudSession: { user: { id: 'user-a' } },
    cloudSessionGeneration: 7,
    SAVED_KEY: 'saved',
    SAVED_CHECKS_KEY: 'history',
    AUTO_CHECK_KEY: 'meta',
    MAX_BACKUP_FILE_SIZE: 12 * 1024 * 1024,
    MAX_SAVED_BACKUP_CHECK_HISTORY: 50000,
    saved: [{ id: 'before-saved', numbers: [1, 2, 3, 4, 5, 6] }],
    savedCheckHistory: [{ id: 'before-history', numbers: [1, 2, 3, 4, 5, 6], winningNumbers: [] }],
    autoCheckMeta: { lastRound: 10, lastCheckedAt: '', lastStatus: '기존' },
    savedBacktestResult: null,
    appStorageGet(key) {
      return storage.has(key) ? storage.get(key) : null;
    },
    appStorageSet(key, value) {
      calls.writes.push(key);
      if (key === failOnKey) throw new Error('simulated quota failure');
      storage.set(key, String(value));
    },
    appStorageRemove(key) {
      storage.delete(key);
    },
    assertAccountScope(expectedUserId, expectedGeneration) {
      const currentUserId = context.cloudSession?.user?.id || 'local';
      if (currentUserId !== expectedUserId || context.cloudSessionGeneration !== expectedGeneration) {
        throw new Error('계정이 변경되어 가져오기를 중단했습니다. 현재 계정에서 다시 시도해 주세요.');
      }
    },
    confirm() {
      calls.confirms++;
      return true;
    },
    toast(message) {
      messages.push(String(message));
    },
    formatNumber(value) {
      return String(value);
    },
    renderSaved() {},
    updateTopStats() {},
    renderSavedReports() {},
    runSavedBacktest() {}
  };

  vm.runInNewContext(
    importDependencies + '\n' + importerSource +
    '\nthis.importSavedBackup = importSavedBackup;',
    context
  );
  return { context, storage, messages, calls };
}

function buildCombinations(count) {
  const rows = [];
  const numbers = [1, 2, 3, 4, 5, 6];
  while (rows.length < count) {
    const index = rows.length;
    rows.push({
      id: 'saved-' + index,
      numbers: [...numbers],
      mode: 'random',
      date: '2026-12-28',
      favorite: index % 5 === 0,
      syncUpdatedAt: '2026-12-28T00:00:00.000Z'
    });

    let position = numbers.length - 1;
    while (position >= 0 && numbers[position] === 45 - (5 - position)) position--;
    if (position < 0 && rows.length < count) {
      throw new Error('Not enough unique combinations.');
    }
    if (position >= 0) {
      numbers[position]++;
      for (let next = position + 1; next < numbers.length; next++) {
        numbers[next] = numbers[next - 1] + 1;
      }
    }
  }
  return rows;
}

function makeRecoveryFile(savedRows) {
  const archive = {
    schema: 'lucky645-local-recovery-v1',
    app: 'LUCKY 645',
    version: 1,
    exportedAt: '2026-12-28T00:00:00.000Z',
    storage: {
      saved: JSON.stringify(savedRows),
      savedCheckHistory: '[]',
      autoCheckMeta: JSON.stringify({
        lastRound: 1251,
        lastCheckedAt: '2026-12-27T00:00:00.000Z',
        lastStatus: '완료'
      })
    }
  };
  const raw = JSON.stringify(archive);
  return {
    size: Buffer.byteLength(raw),
    async text() {
      return raw;
    }
  };
}

test('full recovery backup restores 10,000 saved combinations in one transactional replacement', async () => {
  const harness = createImportHarness();
  const rows = buildCombinations(10_000);
  const file = makeRecoveryFile(rows);

  assert.ok(file.size < 12 * 1024 * 1024, '10,000-entry recovery file must fit the supported upload size');
  await harness.context.importSavedBackup(file);

  const restored = JSON.parse(harness.storage.get('saved'));
  const restoredHistory = JSON.parse(harness.storage.get('history'));
  const restoredMeta = JSON.parse(harness.storage.get('meta'));
  assert.equal(restored.length, 10_000);
  assert.equal(new Set(restored.map(row => row.numbers.join('-'))).size, 10_000);
  assert.equal(harness.context.saved.length, 10_000);
  assert.equal(restoredHistory.length, 0);
  assert.equal(restoredMeta.lastRound, 1251);
  assert.deepEqual(harness.calls.writes, ['saved', 'history', 'meta']);
  assert.equal(harness.calls.confirms, 1);
  assert.match(harness.messages.at(-1), /보관함 10000개/);
});

test('recovery import aborts without writes when the signed-in account changes while the file is read', async () => {
  const harness = createImportHarness();
  const file = makeRecoveryFile(buildCombinations(3));
  const original = ['saved', 'history', 'meta'].map(key => harness.storage.get(key));
  const read = file.text;
  file.text = async () => {
    const raw = await read();
    harness.context.cloudSession = { user: { id: 'user-b' } };
    harness.context.cloudSessionGeneration++;
    return raw;
  };

  await harness.context.importSavedBackup(file);

  assert.deepEqual(harness.calls.writes, []);
  assert.deepEqual(['saved', 'history', 'meta'].map(key => harness.storage.get(key)), original);
  assert.equal(harness.calls.confirms, 0);
  assert.match(harness.messages.at(-1), /계정이 변경되어 가져오기를 중단/);
});

test('recovery import rolls back already-written keys when browser storage quota is exceeded', async () => {
  const harness = createImportHarness({ failOnKey: 'history' });
  const original = ['saved', 'history', 'meta'].map(key => harness.storage.get(key));

  await harness.context.importSavedBackup(makeRecoveryFile(buildCombinations(3)));

  assert.deepEqual(['saved', 'history', 'meta'].map(key => harness.storage.get(key)), original);
  assert.deepEqual(harness.calls.writes, ['saved', 'history', 'saved']);
  assert.equal(harness.context.saved[0].id, 'before-saved');
  assert.match(harness.messages.at(-1), /기존 저장값으로 되돌렸습니다/);
});

test('cloud upsert stops before the next batch when the active account changes mid-request', async () => {
  const upsertStart = appSource.indexOf('async function cloudUpsert(');
  const upsertEnd = appSource.indexOf('async function performCloudSync()', upsertStart);
  const guardStart = appSource.indexOf('function assertCloudSyncSession(');
  const guardEnd = appSource.indexOf('async function performCloudSync()', guardStart);
  assert.ok(upsertStart >= 0 && upsertEnd > upsertStart);
  assert.ok(guardStart >= 0 && guardEnd > guardStart);

  const requests = [];
  const context = {
    cloudSession: { user: { id: 'user-a' } },
    cloudSessionGeneration: 0,
    async cloudRequest(url, options, token) {
      requests.push({ url, options, token });
      context.cloudSession = { user: { id: 'user-b' } };
      context.cloudSessionGeneration++;
    }
  };

  vm.runInNewContext(
    appSource.slice(guardStart, guardEnd) + '\n' +
    appSource.slice(upsertStart, upsertEnd) +
    '\nthis.cloudUpsert = cloudUpsert;',
    context
  );

  const rows = Array.from({ length: 501 }, (_, index) => ({
    category: 'check_history',
    record_key: 'history-' + index,
    payload: { round: index + 1 },
    deleted_at: null
  }));

  await assert.rejects(
    context.cloudUpsert(rows, 'user-a-token', 'user-a', 0),
    /로그인 계정이 변경되어 동기화를 중단/
  );
  assert.equal(requests.length, 1, 'the second 250-row batch must not be sent after account switch');
  const firstBatch = JSON.parse(requests[0].options.body);
  assert.equal(firstBatch.length, 250);
  assert.ok(firstBatch.every(row => row.user_id === 'user-a'));
  assert.equal(requests[0].token, 'user-a-token');
});
