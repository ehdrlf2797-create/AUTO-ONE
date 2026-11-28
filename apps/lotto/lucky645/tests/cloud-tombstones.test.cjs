'use strict';

const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');

const appSource = fs.readFileSync(path.join(__dirname, '../assets/app.js'), 'utf8');
const functionStart = appSource.indexOf('function normalizeCloudTombstone(');
const functionEnd = appSource.indexOf('\nfunction markCloudDeleted(', functionStart);

assert.notEqual(functionStart, -1, 'normalizeCloudTombstone must exist in app.js');
assert.notEqual(functionEnd, -1, 'tombstone storage helpers must end before markCloudDeleted');

const functionSource = appSource.slice(functionStart, functionEnd);

function createHarness(rawValue = '[]') {
  const storage = {
    value: rawValue,
    getItem() { return this.value; },
    setItem(_key, value) { this.value = value; }
  };
  const context = {
    cloudSession: {user: {id: 'user-a'}},
    CLOUD_TOMBSTONES_KEY: 'lucky645_cloud_tombstones_v1',
    appStorageGet: key => storage.getItem(key),
    appStorageSet: (key, value) => storage.setItem(key, value),
    cloudTombstonesStorageKey: () => 'lucky645_cloud_tombstones_v1:user-a'
  };
  vm.runInNewContext(
    functionSource +
      '\nthis.normalizeCloudTombstone = normalizeCloudTombstone;' +
      '\nthis.normalizeCloudTombstones = normalizeCloudTombstones;' +
      '\nthis.loadCloudTombstones = loadCloudTombstones;' +
      '\nthis.persistCloudTombstones = persistCloudTombstones;' +
      '\nthis.mergeCloudTombstones = mergeCloudTombstones;',
    context
  );
  return {context, storage};
}

test('normalizes tombstone categories, keys, timestamps and saved-number metadata', () => {
  const harness = createHarness();
  const rows = harness.context.normalizeCloudTombstones([
    null,
    [],
    {},
    {category: 'unknown', record_key: 'x', deleted_at: '2026-11-28T00:00:00.000Z'},
    {category: 'saved_combination', record_key: '', deleted_at: '2026-11-28T00:00:00.000Z'},
    {category: 'saved_combination', record_key: 'too-old', deleted_at: 'not-a-date'},
    {category: 'saved_combination', record_key: 'x'.repeat(257), deleted_at: '2026-11-28T00:00:00.000Z'},
    {
      category: 'saved_combination',
      record_key: 'saved-a',
      deleted_at: '2026-11-28T00:00:00.000Z',
      numbers_key: '6-5-4-3-2-1'
    },
    {
      category: 'check_history',
      record_key: 'history-a',
      deleted_at: '2026-11-28T01:00:00.000Z'
    },
    {
      category: 'saved_combination',
      record_key: 'saved-b',
      deleted_at: '2026-11-28T02:00:00.000Z',
      numbers_key: '1-2-3-4-5-46'
    }
  ]);

  assert.equal(rows.length, 3);
  assert.equal(rows[0].numbers_key, '1-2-3-4-5-6');
  assert.equal(rows[1].category, 'check_history');
  assert.equal('numbers_key' in rows[2], false);
});

test('keeps the latest deletion timestamp and preserves a valid number mapping', () => {
  const harness = createHarness();
  const rows = harness.context.normalizeCloudTombstones([
    {
      category: 'saved_combination',
      record_key: 'saved-a',
      deleted_at: '2026-11-28T00:00:00.000Z',
      numbers_key: '1-2-3-4-5-6'
    },
    {
      category: 'saved_combination',
      record_key: 'saved-a',
      deleted_at: '2026-11-28T02:00:00.000Z'
    }
  ]);

  assert.equal(rows.length, 1);
  assert.equal(rows[0].deleted_at, '2026-11-28T02:00:00.000Z');
  assert.equal(rows[0].numbers_key, '1-2-3-4-5-6');
});

test('loads malformed local arrays safely without mutating their raw source', () => {
  const raw = JSON.stringify([
    null,
    {category: 'saved_combination', record_key: 'saved-a', deleted_at: '2026-11-28T00:00:00.000Z'},
    {category: 'bad-category', record_key: 'invalid', deleted_at: '2026-11-28T00:00:00.000Z'}
  ]);
  const harness = createHarness(raw);
  const rows = harness.context.loadCloudTombstones();

  assert.equal(rows.length, 1);
  assert.equal(rows[0].record_key, 'saved-a');
  assert.equal(harness.storage.value, raw);
});

test('merges only valid remote Supabase deletion markers with local tombstones', () => {
  const harness = createHarness();
  const local = [{
    category: 'saved_combination',
    record_key: 'saved-a',
    deleted_at: '2026-11-28T00:00:00.000Z'
  }];
  const remote = [
    {
      category: 'saved_combination',
      record_key: 'saved-a',
      deleted_at: '2026-11-28T02:00:00.000Z',
      payload: {numbers_key: '6-5-4-3-2-1'}
    },
    {
      category: 'check_history',
      record_key: 'history-a',
      deleted_at: '2026-11-28T03:00:00.000Z',
      payload: {}
    },
    {
      category: 'unknown',
      record_key: 'saved-b',
      deleted_at: '2026-11-28T04:00:00.000Z',
      payload: {numbers_key: '1-2-3-4-5-6'}
    },
    {
      category: 'saved_combination',
      record_key: 'saved-c',
      deleted_at: 'not-a-date',
      payload: {numbers_key: '1-2-3-4-5-6'}
    },
    null
  ];
  const rows = harness.context.mergeCloudTombstones(local, remote);

  assert.equal(rows.length, 2);
  assert.equal(rows[0].record_key, 'saved-a');
  assert.equal(rows[0].deleted_at, '2026-11-28T02:00:00.000Z');
  assert.equal(rows[0].numbers_key, '1-2-3-4-5-6');
  assert.equal(rows[1].category, 'check_history');
});

test('performCloudSync consumes normalized local and remote tombstone rows', () => {
  const start = appSource.indexOf('async function performCloudSync() {');
  const end = appSource.indexOf('\\nasync function ', start + 10);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const syncSource = appSource.slice(start, end);
  assert.match(syncSource, /mergeCloudTombstones\\(loadCloudTombstones\\(\\), remote\\)/);
  assert.doesNotMatch(syncSource, /\\(remote\\|\\|\\[\\]\\)\\.filter\\(row=>row\\.deleted_at\\)/);
});

test('persists only normalized tombstones and remains bounded', () => {
  const harness = createHarness();
  harness.context.persistCloudTombstones([
    null,
    {category: 'unknown', record_key: 'bad', deleted_at: '2026-11-28T00:00:00.000Z'},
    ...Array.from({length: 50002}, (_, index) => ({
      category: 'check_history',
      record_key: 'history-' + index,
      deleted_at: '2026-11-28T00:00:00.000Z'
    }))
  ]);
  const saved = JSON.parse(harness.storage.value);

  assert.equal(saved.length, 50000);
  assert.ok(saved.every(row => row.category === 'check_history'));
  assert.ok(saved.every(row => typeof row.record_key === 'string'));
});
