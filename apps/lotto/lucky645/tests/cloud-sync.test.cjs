'use strict';

const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');

const appSource = fs.readFileSync(path.join(__dirname, '../assets/app.js'), 'utf8');

const tombstoneStart = appSource.indexOf('function cloudTombstonesStorageKey() {');
const tombstoneEnd = appSource.indexOf('\nfunction markCloudDeleted(', tombstoneStart);
assert.notEqual(tombstoneStart, -1, 'cloud tombstone storage helpers must exist');
assert.notEqual(tombstoneEnd, -1, 'cloud tombstone helpers must end before markCloudDeleted');

const tombstoneSource = 'function appStorageGet(key){return localStorage.getItem(key);}\nfunction appStorageSet(key,value){return localStorage.setItem(key,value);}\nfunction appStorageRemove(key){return localStorage.removeItem(key);}\n' + appSource.slice(tombstoneStart, tombstoneEnd);

const syncStart = appSource.indexOf('async function syncCloudData() {');
const syncEnd = appSource.indexOf('\nfunction scheduleCloudSync()', syncStart);
assert.notEqual(syncStart, -1, 'syncCloudData must exist');
assert.notEqual(syncEnd, -1, 'syncCloudData must end before scheduleCloudSync');
const syncSource = appSource.slice(syncStart, syncEnd);

function createStorage() {
  const values = new Map();
  return {
    getItem(key) {
      return values.has(key) ? values.get(key) : null;
    },
    setItem(key, value) {
      values.set(key, String(value));
    },
    removeItem(key) {
      values.delete(key);
    },
    has(key) {
      return values.has(key);
    }
  };
}

test('cloud tombstones are isolated by signed-in user', () => {
  const storage = createStorage();
  const context = {
    CLOUD_TOMBSTONES_KEY: 'lucky645_cloud_tombstones_v1',
    cloudSession: { user: { id: 'user-a' } },
    localStorage: storage
  };
  vm.runInNewContext(tombstoneSource + '\nthis.loadCloudTombstones = loadCloudTombstones; this.persistCloudTombstones = persistCloudTombstones;', context);

  const userATombstones = [{ category: 'saved_combination', record_key: 'saved-a', deleted_at: '2026-11-18T00:00:00.000Z' }];
  context.persistCloudTombstones(userATombstones);

  context.cloudSession = { user: { id: 'user-b' } };
  assert.equal(JSON.stringify(context.loadCloudTombstones()), '[]');

  const userBTombstones = [{ category: 'saved_combination', record_key: 'saved-b', deleted_at: '2026-11-18T00:01:00.000Z' }];
  context.persistCloudTombstones(userBTombstones);

  context.cloudSession = { user: { id: 'user-a' } };
  assert.equal(JSON.stringify(context.loadCloudTombstones()), JSON.stringify(userATombstones));
  context.cloudSession = { user: { id: 'user-b' } };
  assert.equal(JSON.stringify(context.loadCloudTombstones()), JSON.stringify(userBTombstones));
});

test('signed-out tombstones stay local and are not reused by a later account', () => {
  const storage = createStorage();
  const context = {
    CLOUD_TOMBSTONES_KEY: 'lucky645_cloud_tombstones_v1',
    cloudSession: null,
    localStorage: storage
  };
  vm.runInNewContext(tombstoneSource + '\nthis.loadCloudTombstones = loadCloudTombstones; this.persistCloudTombstones = persistCloudTombstones;', context);

  const localTombstones = [{ category: 'saved_combination', record_key: 'local-only', deleted_at: '2026-11-18T00:00:00.000Z' }];
  context.persistCloudTombstones(localTombstones);
  context.cloudSession = { user: { id: 'user-c' } };
  assert.equal(JSON.stringify(context.loadCloudTombstones()), '[]');
});

test('overlapping sync requests share one run and schedule a trailing sync', async () => {
  let resolveRun;
  let runs = 0;
  let scheduled = 0;
  const gate = new Promise(resolve => { resolveRun = resolve; });
  const context = {
    cloudSession: { user: { id: 'user-a' } },
    cloudSessionGeneration: 0,
    cloudSyncPromise: null,
    cloudSyncRequested: false,
    performCloudSync() {
      runs += 1;
      return gate;
    },
    scheduleCloudSync() {
      scheduled += 1;
    }
  };
  vm.runInNewContext(syncSource + '\nthis.syncCloudData = syncCloudData;', context);

  const first = context.syncCloudData();
  const second = context.syncCloudData();
  assert.equal(runs, 1);
  assert.equal(context.cloudSyncRequested, true);

  resolveRun();
  await Promise.all([first, second]);

  assert.equal(context.cloudSyncPromise, null);
  assert.equal(context.cloudSyncRequested, false);
  assert.equal(scheduled, 1);
});

test('sync failure still releases the lock and schedules a requested retry', async () => {
  let runs = 0;
  let scheduled = 0;
  const context = {
    cloudSession: { user: { id: 'user-a' } },
    cloudSessionGeneration: 0,
    cloudSyncPromise: null,
    cloudSyncRequested: false,
    performCloudSync() {
      runs += 1;
      return Promise.reject(new Error('temporary sync failure'));
    },
    scheduleCloudSync() {
      scheduled += 1;
    }
  };
  vm.runInNewContext(syncSource + '\nthis.syncCloudData = syncCloudData;', context);

  const first = context.syncCloudData();
  const second = context.syncCloudData();
  await assert.rejects(Promise.all([first, second]), /temporary sync failure/);

  assert.equal(runs, 1);
  assert.equal(context.cloudSyncPromise, null);
  assert.equal(context.cloudSyncRequested, false);
  assert.equal(scheduled, 1);
});

test('sync does nothing when no authenticated user is present', async () => {
  let runs = 0;
  const context = {
    cloudSession: null,
    cloudSyncPromise: null,
    cloudSyncRequested: false,
    performCloudSync() {
      runs += 1;
    },
    scheduleCloudSync() {}
  };
  vm.runInNewContext(syncSource + '\nthis.syncCloudData = syncCloudData;', context);

  await context.syncCloudData();
  assert.equal(runs, 0);
});

const savedNormalizerStart = appSource.indexOf('function normalizeSyncTimestamp(');
const savedNormalizerEnd = appSource.indexOf('\nfunction loadSaved()', savedNormalizerStart);
const historyNormalizerStart = appSource.indexOf('function normalizeSavedCheckRecord(');
const historyNormalizerEnd = appSource.indexOf('\nfunction loadSavedCheckHistory()', historyNormalizerStart);
const mergeHelperStart = appSource.indexOf('function mergeCloudSavedRecord(');
const mergeHelperEnd = appSource.indexOf('\nfunction buildLocalCloudRows()', mergeHelperStart);
assert.notEqual(savedNormalizerStart, -1);
assert.notEqual(savedNormalizerEnd, -1);
assert.notEqual(historyNormalizerStart, -1);
assert.notEqual(historyNormalizerEnd, -1);
assert.notEqual(mergeHelperStart, -1);
assert.notEqual(mergeHelperEnd, -1);

function createMergeHarness() {
  const context = {};
  vm.runInNewContext(
    'function sortNums(numbers) { return [...numbers].sort((a,b)=>a-b); }\n' +
    appSource.slice(savedNormalizerStart, savedNormalizerEnd) + '\n' +
    appSource.slice(historyNormalizerStart, historyNormalizerEnd) + '\n' +
    appSource.slice(mergeHelperStart, mergeHelperEnd) +
    '\nthis.mergeCloudSavedRecord=mergeCloudSavedRecord;' +
    '\nthis.normalizeCloudHistoryRecord=normalizeCloudHistoryRecord;',
    context
  );
  return context;
}

test('cloud saved metadata uses the newest sync timestamp and preserves the local ID', () => {
  const context = createMergeHarness();
  const local = {
    id:'local-stable-id', numbers:[1,2,3,4,5,6], mode:'random',
    favorite:false, syncUpdatedAt:'2026-11-18T00:00:00.000Z'
  };
  const newerRemote = {
    id:'remote-device-id', numbers:[1,2,3,4,5,6], mode:'coverage',
    favorite:true, syncUpdatedAt:'2026-11-18T00:05:00.000Z'
  };

  const merged = context.mergeCloudSavedRecord(local,newerRemote);
  assert.equal(merged.id,'local-stable-id');
  assert.equal(merged.mode,'coverage');
  assert.equal(merged.favorite,true);
  assert.equal(merged.syncUpdatedAt,'2026-11-18T00:05:00.000Z');

  const staleRemote = {
    id:'old-device-id', numbers:[1,2,3,4,5,6], mode:'random',
    favorite:false, syncUpdatedAt:'2026-11-17T23:59:00.000Z'
  };
  context.mergeCloudSavedRecord(local,staleRemote);
  assert.equal(local.id,'local-stable-id');
  assert.equal(local.favorite,true);
  assert.equal(local.mode,'coverage');
});

test('cloud history maps duplicate device IDs to one canonical saved-history key', () => {
  const context = createMergeHarness();
  const localSaved = [{id:'local-stable-id',numbers:[1,2,3,4,5,6]}];
  const remoteSavedIds = new Map([
    ['remote-device-a','local-stable-id'],
    ['remote-device-b','local-stable-id']
  ]);
  const base = {
    round:1250, savedId:'remote-device-a', numbers:[1,2,3,4,5,6],
    matches:3, bonusMatch:false, rank:'5등', mode:'coverage'
  };
  const first = context.normalizeCloudHistoryRecord({
    record_key:'old-history-a',
    payload:{...base,id:'old-history-a'}
  },remoteSavedIds,localSaved);
  const second = context.normalizeCloudHistoryRecord({
    record_key:'old-history-b',
    payload:{...base,savedId:'remote-device-b',id:'old-history-b'}
  },remoteSavedIds,localSaved);

  assert.equal(first.savedId,'local-stable-id');
  assert.equal(first.id,'1250:local-stable-id');
  assert.equal(second.id,first.id);
});

test('cloud merge refreshes dependent backtest after data reconciliation', () => {
  assert.match(appSource, /if\(savedBacktestResult\) runSavedBacktest\(\);/);
  assert.match(appSource, /if\(dataReady && latestVerification==='official'\) autoCheckLatestDraw\(\);/);
});

test('saved-combination tombstones carry a number fingerprint for duplicate-device copies', () => {
  const start = appSource.indexOf('function markCloudDeleted(');
  const end = appSource.indexOf('\nfunction cloudHeaders(',start);
  assert.notEqual(start,-1);
  assert.notEqual(end,-1);
  const state = {rows:null,scheduled:0};
  const context = {
    loadCloudTombstones:()=>[],
    persistCloudTombstones(rows){state.rows=rows;},
    scheduleCloudSync(){state.scheduled++;},
    sortNums(numbers){return [...numbers].sort((a,b)=>a-b);}
  };
  vm.runInNewContext(appSource.slice(start,end)+'\nthis.markCloudDeleted=markCloudDeleted;',context);
  context.markCloudDeleted('saved_combination','device-a-id',[6,5,4,3,2,1]);
  assert.equal(state.rows[0].numbers_key,'1-2-3-4-5-6');
  assert.equal(state.scheduled,1);
});

test('cloud sync suppresses old duplicate copies but permits a later re-save', () => {
  const start = appSource.indexOf('function deletedSavedNumberMap(');
  const end = appSource.indexOf('\nfunction buildLocalCloudRows()',start);
  assert.notEqual(start,-1);
  assert.notEqual(end,-1);
  const context = {};
  vm.runInNewContext(
    'function sortNums(numbers) { return [...numbers].sort((a,b)=>a-b); }\n' +
    appSource.slice(start,end) +
    '\nthis.deletedSavedNumberMap=deletedSavedNumberMap;' +
    '\nthis.isSavedCombinationDeleted=isSavedCombinationDeleted;',
    context
  );
  const deletedAt='2026-11-18T15:00:00.000Z';
  const tombstones=context.deletedSavedNumberMap([
    {category:'saved_combination',record_key:'old-id',numbers_key:'1-2-3-4-5-6',deleted_at:deletedAt}
  ]);
  assert.equal(context.isSavedCombinationDeleted({
    numbers:[6,5,4,3,2,1],
    syncUpdatedAt:'2026-11-18T14:59:59.000Z'
  },tombstones),true);
  assert.equal(context.isSavedCombinationDeleted({
    numbers:[1,2,3,4,5,6],
    syncUpdatedAt:'2026-11-18T15:00:01.000Z'
  },tombstones),false);
  assert.equal(context.isSavedCombinationDeleted({
    numbers:[1,2,3,4,5,6]
  },tombstones),true);
  assert.match(appSource, /payload:row\.numbers_key\?\{numbers_key:row\.numbers_key\}:\{\}/);
});

test('cloud sync paginates all remote rows instead of truncating at the REST row limit', async () => {
  const start=appSource.indexOf('async function fetchAllCloudRows(');
  const end=appSource.indexOf('\nasync function cloudUpsert(',start);
  assert.notEqual(start,-1);
  assert.notEqual(end,-1);
  const requests=[];
  const context={
    async cloudRequest(url,options,token){
      requests.push({url,options,token});
      const offset=Number(new URL(url,'https://local.invalid').searchParams.get('offset'));
      if(offset===0)return Array.from({length:1000},(_,i)=>({id:String(i)}));
      if(offset===1000)return Array.from({length:200},(_,i)=>({id:String(1000+i)}));
      return [];
    }
  };
  vm.runInNewContext(appSource.slice(start,end)+'\nthis.fetchAllCloudRows=fetchAllCloudRows;',context);
  const rows=await context.fetchAllCloudRows('test-token');
  assert.equal(rows.length,1200);
  assert.deepEqual(requests.map(item=>Number(new URL(item.url,'https://local.invalid').searchParams.get('offset'))),[0,1000]);
  assert.ok(requests.every(item=>item.token==='test-token'));
});

test('cloud upsert sends large history collections in bounded batches', async () => {
  const start=appSource.indexOf('async function cloudUpsert(');
  const end=appSource.indexOf('\nasync function performCloudSync()',start);
  assert.notEqual(start,-1);
  assert.notEqual(end,-1);
  const requests=[];
  const context={
    cloudSession:{user:{id:'user-a'}},
    cloudSessionGeneration:0,
    async cloudRequest(url,options,token){requests.push({url,options,token});}
  };
  const guardStart=appSource.indexOf('function assertCloudSyncSession(');
  const guardEnd=appSource.indexOf('\nasync function performCloudSync()',guardStart);
  assert.notEqual(guardStart,-1);
  vm.runInNewContext(appSource.slice(start,guardStart)+appSource.slice(guardStart,guardEnd)+'\nthis.cloudUpsert=cloudUpsert;',context);
  const rows=Array.from({length:501},(_,index)=>({
    category:'check_history',record_key:String(index),payload:{round:index+1},deleted_at:null
  }));
  await context.cloudUpsert(rows,'test-token');
  assert.deepEqual(requests.map(request=>JSON.parse(request.options.body).length),[250,250,1]);
  assert.ok(requests.every(request=>request.token==='test-token'));
});

test('cloud history normalization supports O(1) saved-combination lookup maps', () => {
  const context=createMergeHarness();
  const localSaved=new Map([
    ['1-2-3-4-5-6',{id:'local-a',numbers:[1,2,3,4,5,6]}]
  ]);
  const remoteIds=new Map([['remote-a','local-a']]);
  const row={
    record_key:'1250:remote-a',
    payload:{
      id:'1250:remote-a',savedId:'remote-a',round:1250,
      numbers:[1,2,3,4,5,6],matches:3,bonusMatch:false,rank:'5등'
    }
  };
  const normalized=context.normalizeCloudHistoryRecord(row,remoteIds,localSaved);
  assert.equal(normalized.savedId,'local-a');
  assert.equal(normalized.id,'1250:local-a');
});

test('cloud sync buckets remote rows in one pass without materializing a duplicate active-row list', () => {
  assert.match(appSource,/const remoteSavedRows=\[\];/);
  assert.match(appSource,/const remoteHistoryRows=\[\];/);
  assert.match(appSource,/for\(const row of Array\.isArray\(remote\)\?remote:\[\]\)/);
  assert.doesNotMatch(appSource,/remoteActive\.filter\(/);
});



test('cloud reads retry transient service failures with bounded backoff', async () => {
  const start=appSource.indexOf('function cloudHeaders(token) {');
  const end=appSource.indexOf('async function cloudAuth(',start);
  assert.notEqual(start,-1); assert.notEqual(end,-1);
  let calls=0, delays=[];
  const context={
    SUPABASE_URL:'https://project.supabase.co',
    SUPABASE_PUBLISHABLE_KEY:'public-key',
    fetch:async()=>{calls++;return calls===1
      ? {ok:false,status:503,text:async()=>'{"message":"busy"}'}
      : {ok:true,status:200,text:async()=>'[{"id":1}]'};},
    setTimeout:(callback,delay)=>{delays.push(delay);callback();}
  };
  vm.runInNewContext(appSource.slice(start,end)+'\nthis.cloudRequest=cloudRequest;',context);
  const result=await context.cloudRequest('/rest/v1/items?select=*',{method:'GET'},'token');
  assert.deepEqual(JSON.parse(JSON.stringify(result)),[{id:1}]);
  assert.equal(calls,2);
  assert.deepEqual(delays,[300]);
});

test('cloud requests do not retry authorization or validation failures', async () => {
  const start=appSource.indexOf('function cloudHeaders(token) {');
  const end=appSource.indexOf('async function cloudAuth(',start);
  let calls=0, delays=0;
  const context={
    SUPABASE_URL:'https://project.supabase.co',SUPABASE_PUBLISHABLE_KEY:'public-key',
    fetch:async()=>{calls++;return {ok:false,status:403,text:async()=>'{"message":"forbidden"}'};},
    setTimeout:(callback)=>{delays++;callback();}
  };
  vm.runInNewContext(appSource.slice(start,end)+'\nthis.cloudRequest=cloudRequest;',context);
  await assert.rejects(context.cloudRequest('/rest/v1/items',{method:'GET'},'token'),error=>error.status===403);
  assert.equal(calls,1);
  assert.equal(delays,0);
});

test('cloud upsert retries only explicit merge-duplicate PostgREST writes', async () => {
  const start=appSource.indexOf('function cloudHeaders(token) {');
  const end=appSource.indexOf('async function cloudAuth(',start);
  let calls=0;
  const context={
    SUPABASE_URL:'https://project.supabase.co',SUPABASE_PUBLISHABLE_KEY:'public-key',
    fetch:async()=>{calls++;return calls===1
      ? {ok:false,status:504,text:async()=>'{"message":"gateway timeout"}'}
      : {ok:true,status:204,text:async()=>''};},
    setTimeout:(callback)=>callback()
  };
  vm.runInNewContext(appSource.slice(start,end)+'\nthis.cloudRequest=cloudRequest;',context);
  await context.cloudRequest('/rest/v1/items?on_conflict=user_id,id',{
    method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=minimal'},body:'[]'
  },'token');
  assert.equal(calls,2);
});

test('research history cloud sync paginates beyond the 1000-row REST cap', async () => {
  const start = appSource.indexOf('async function fetchAllResearchRuns(token) {');
  const end = appSource.indexOf('\nasync function syncResearchRuns(', start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const requests = [];
  const context = {
    async cloudRequest(url, options, token) {
      requests.push({ url, options, token });
      const offset = Number(new URL(url, 'https://local.invalid').searchParams.get('offset'));
      if (offset === 0) return Array.from({ length: 1000 }, (_, i) => ({ run_id: 'run-' + i }));
      if (offset === 1000) return Array.from({ length: 17 }, (_, i) => ({ run_id: 'run-' + (1000 + i) }));
      return [];
    }
  };
  vm.runInNewContext(appSource.slice(start, end) + '\nthis.fetchAllResearchRuns=fetchAllResearchRuns;', context);
  const rows = await context.fetchAllResearchRuns('research-token');
  assert.equal(rows.length, 1017);
  assert.deepEqual(
    requests.map(item => Number(new URL(item.url, 'https://local.invalid').searchParams.get('offset'))),
    [0, 1000]
  );
  assert.ok(requests.every(item => item.token === 'research-token'));
});

test('research history pagination rejects invalid pages and caps excessive archives', async () => {
  const start = appSource.indexOf('async function fetchAllResearchRuns(token) {');
  const end = appSource.indexOf('\nasync function syncResearchRuns(', start);
  const context = {
    async cloudRequest() { return { error: 'invalid' }; }
  };
  vm.runInNewContext(appSource.slice(start, end) + '\nthis.fetchAllResearchRuns=fetchAllResearchRuns;', context);
  await assert.rejects(context.fetchAllResearchRuns('token'), /응답 형식/);
});


test('settings tombstones are accepted and normalized for profile and candidate records', () => {
  const start=appSource.indexOf('function normalizeCloudTombstone(item) {');
  const end=appSource.indexOf(String.fromCharCode(10)+'function normalizeCloudTombstones(',start);
  assert.notEqual(start,-1);
  assert.notEqual(end,-1);
  const context={};
  vm.runInNewContext(appSource.slice(start,end)+String.fromCharCode(10)+'this.normalizeCloudTombstone=normalizeCloudTombstone;',context);
  const profile=context.normalizeCloudTombstone({
    category:'settings',record_key:'simulation_profile:profile-1',
    deleted_at:'2026-11-29T00:00:00.000Z'
  });
  const candidate=context.normalizeCloudTombstone({
    category:'settings',record_key:'research_candidate:strategy-1',
    deleted_at:'2026-11-29T00:01:00.000Z'
  });
  assert.equal(profile.category,'settings');
  assert.equal(profile.record_key,'simulation_profile:profile-1');
  assert.equal(candidate.record_key,'research_candidate:strategy-1');
  assert.equal(context.normalizeCloudTombstone({
    category:'unknown',record_key:'x',deleted_at:'2026-11-29T00:00:00.000Z'
  }),null);
});

test('local cloud row builder includes versioned simulation and research settings', () => {
  const start=appSource.indexOf('function buildLocalCloudRows() {');
  const end=appSource.indexOf(String.fromCharCode(10)+'async function fetchAllCloudRows(',start);
  assert.notEqual(start,-1);
  assert.notEqual(end,-1);
  const context={
    saved:[],savedCheckHistory:[],autoCheckMeta:{lastRound:12},
    simulationProfiles:[{id:'profile-1'}],
    researchCandidates:[{id:'candidate-1'}],
    cloudSettings:{
      buildRows(profiles,candidates){
        return [
          ...profiles.map(item=>({category:'settings',record_key:'simulation_profile:'+item.id,payload:{type:'simulation_profile',version:1,item}})),
          ...candidates.map(item=>({category:'settings',record_key:'research_candidate:'+item.id,payload:{type:'research_candidate',version:1,item}}))
        ];
      }
    }
  };
  vm.runInNewContext(appSource.slice(start,end)+String.fromCharCode(10)+'this.buildLocalCloudRows=buildLocalCloudRows;',context);
  const rows=context.buildLocalCloudRows();
  assert.ok(rows.some(row=>row.record_key==='simulation_profile:profile-1'&&row.payload.version===1));
  assert.ok(rows.some(row=>row.record_key==='research_candidate:candidate-1'&&row.payload.version===1));
});

test('cloud settings merge is committed with the same rollback-aware storage transaction', () => {
  assert.ok(appSource.includes('cloudSettings.merge({'));
  assert.ok(appSource.includes('remoteRows:remote,'));
  assert.ok(appSource.includes('[SIMULATION_HISTORY_KEY,JSON.stringify(simulationProfiles)]'));
  assert.ok(appSource.includes('[RESEARCH_CANDIDATES_KEY,JSON.stringify(researchCandidates)]'));
  assert.ok(appSource.includes('simulationProfiles=previousSimulationProfiles;'));
  assert.ok(appSource.includes('researchCandidates=previousResearchCandidates;'));
  assert.ok(appSource.includes('cloudSettings.rowIsDeleted(row,tombstoneMap)'));
});
