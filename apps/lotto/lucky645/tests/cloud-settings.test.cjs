'use strict';

const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../assets/cloud-settings.js'), 'utf8');

function normalizeProfile(item) {
  if (!item || typeof item.id !== 'string' || !item.id || item.id.length > 100) return null;
  if (![1000, 10000, 50000, 100000].includes(Number(item.attempts))) return null;
  if (!Array.isArray(item.counts) || item.counts.length !== 45 ||
      item.counts.some(value => !Number.isSafeInteger(value) || value < 0) ||
      item.counts.reduce((sum, value) => sum + value, 0) !== Number(item.attempts) * 6) return null;
  if (!Number.isFinite(Date.parse(item.createdAt || ''))) return null;
  return { id:item.id, attempts:Number(item.attempts), counts:[...item.counts],
    createdAt:new Date(Date.parse(item.createdAt)).toISOString(),
    expectedPerNumber:Number(item.attempts) * 6 / 45 };
}

function normalizeCandidate(item) {
  if (!item || typeof item.id !== 'string' || !item.id.trim() || item.id.length > 128 ||
      typeof item.label !== 'string' || !item.label.trim() || item.label.length > 120) return null;
  const createdAt = item.createdAt === undefined || item.createdAt === null || item.createdAt === ''
    ? ''
    : Number.isFinite(Date.parse(item.createdAt)) ? new Date(Date.parse(item.createdAt)).toISOString() : null;
  if (createdAt === null) return null;
  return { id:item.id, label:item.label, family:String(item.family || '').slice(0,80),
    lookback:Number.isSafeInteger(Number(item.lookback)) ? Number(item.lookback) : null,
    testCount:Number.isSafeInteger(Number(item.testCount)) ? Number(item.testCount) : 0,
    delta:Number(item.delta), zScore:Number(item.zScore),
    createdAt };
}

function createApi() {
  const window = {};
  vm.runInNewContext(source, { window, Date, Map, Set, Number, String, Array, Object, JSON, TypeError });
  return window.Lucky645CloudSettings.create({
    normalizeSimulationProfile:normalizeProfile,
    normalizeResearchCandidate:normalizeCandidate
  });
}

function profile(id, createdAt, attempts=1000) {
  const counts = Array(45).fill(Math.floor(attempts * 6 / 45));
  let remainder = attempts * 6 - counts.reduce((sum,value)=>sum+value,0);
  for (let i=0; i<remainder; i++) counts[i]++;
  return { id, attempts, counts, createdAt };
}

function candidate(id, createdAt, label=id) {
  return { id, label, family:'frequency', lookback:100, testCount:250, delta:0.02, zScore:2.1, createdAt };
}

test('buildRows emits versioned, deterministic settings records', () => {
  const api=createApi();
  const rows=api.buildRows(
    [profile('profile-a','2026-11-20T00:00:00.000Z')],
    [candidate('strategy-a','2026-11-21T00:00:00.000Z')]
  );
  assert.equal(rows.length,2);
  assert.deepEqual(Array.from(rows,row=>row.category),['settings','settings']);
  assert.equal(rows[0].record_key,'simulation_profile:profile-a');
  assert.deepEqual(JSON.parse(JSON.stringify(rows[0].payload)),
    {type:'simulation_profile',version:1,item:normalizeProfile(profile('profile-a','2026-11-20T00:00:00.000Z'))});
  assert.equal(rows[1].record_key,'research_candidate:strategy-a');
  assert.equal(rows[1].payload.version,1);
});

test('different local and remote items merge for the same account', () => {
  const api=createApi();
  const result=api.merge({
    simulationProfiles:[profile('local-profile','2026-11-20T00:00:00.000Z')],
    researchCandidates:[candidate('local-candidate','2026-11-20T00:00:00.000Z')],
    remoteRows:api.buildRows(
      [profile('remote-profile','2026-11-22T00:00:00.000Z')],
      [candidate('remote-candidate','2026-11-22T00:00:00.000Z')]
    ),
    now:'2026-11-23T00:00:00.000Z'
  });
  assert.deepEqual(Array.from(result.simulationProfiles,item=>item.id),['remote-profile','local-profile']);
  assert.deepEqual(Array.from(result.researchCandidates,item=>item.id),['remote-candidate','local-candidate']);
});

test('duplicate IDs choose the newest timestamp and preserve local data on a tie', () => {
  const api=createApi();
  const result=api.merge({
    simulationProfiles:[profile('same','2026-11-22T00:00:00.000Z')],
    researchCandidates:[candidate('same','2026-11-22T00:00:00.000Z','local label')],
    remoteRows:api.buildRows(
      [profile('same','2026-11-21T00:00:00.000Z')],
      [candidate('same','2026-11-23T00:00:00.000Z','new remote label')]
    ),
    now:'2026-11-24T00:00:00.000Z'
  });
  assert.equal(result.simulationProfiles.length,1);
  assert.equal(result.simulationProfiles[0].createdAt,'2026-11-22T00:00:00.000Z');
  assert.equal(result.researchCandidates.length,1);
  assert.equal(result.researchCandidates[0].label,'new remote label');
});

test('newer tombstones prevent stale devices from restoring deleted records', () => {
  const api=createApi();
  const tombstones=new Map([['settings:simulation_profile:old',{
    category:'settings',record_key:'simulation_profile:old',deleted_at:'2026-11-22T00:00:00.000Z'
  }]]);
  const result=api.merge({
    simulationProfiles:[profile('old','2026-11-21T00:00:00.000Z')],
    researchCandidates:[],
    remoteRows:[],
    tombstoneMap:tombstones,
    now:'2026-11-23T00:00:00.000Z'
  });
  assert.equal(result.simulationProfiles.length,0);
  assert.equal(result.tombstoneMap.has('settings:simulation_profile:old'),true);
});

test('a deliberate newer re-save clears an older tombstone', () => {
  const api=createApi();
  const tombstones=new Map([['settings:research_candidate:strategy-x',{
    category:'settings',record_key:'research_candidate:strategy-x',deleted_at:'2026-11-22T00:00:00.000Z'
  }]]);
  const result=api.merge({
    simulationProfiles:[],
    researchCandidates:[candidate('strategy-x','2026-11-23T00:00:00.000Z')],
    remoteRows:[],
    tombstoneMap:tombstones,
    now:'2026-11-24T00:00:00.000Z'
  });
  assert.equal(result.researchCandidates.length,1);
  assert.equal(result.tombstoneMap.has('settings:research_candidate:strategy-x'),false);
});

test('collection caps evict old records and create cloud tombstones', () => {
  const api=createApi();
  const profiles=Array.from({length:22},(_,i)=>profile('p'+i,
    new Date(Date.UTC(2026,0,1+i)).toISOString()));
  const candidates=Array.from({length:102},(_,i)=>candidate('c'+i,
    new Date(Date.UTC(2026,0,1+i)).toISOString()));
  const result=api.merge({
    simulationProfiles:profiles,
    researchCandidates:candidates,
    remoteRows:[],
    now:'2026-12-01T00:00:00.000Z'
  });
  assert.equal(result.simulationProfiles.length,20);
  assert.equal(result.researchCandidates.length,100);
  assert.equal(result.simulationProfiles[0].id,'p21');
  assert.equal(result.researchCandidates[0].id,'c101');
  assert.equal(result.tombstoneMap.has('settings:simulation_profile:p0'),true);
  assert.equal(result.tombstoneMap.has('settings:simulation_profile:p1'),true);
  assert.equal(result.tombstoneMap.has('settings:research_candidate:c0'),true);
  assert.equal(result.tombstoneMap.has('settings:research_candidate:c1'),true);
});

test('malformed version, payload, key and oversized remote settings are rejected', () => {
  const api=createApi();
  const good=api.buildRows([profile('ok','2026-11-22T00:00:00.000Z')],[])[0];
  const bad=[
    {...good,payload:{...good.payload,version:2}},
    {...good,record_key:'simulation_profile:other'},
    {...good,payload:{...good.payload,item:{...good.payload.item,createdAt:'not-a-date'}}},
    {...good,payload:{...good.payload,extra:'x'.repeat(17000)}},
    {...good,payload:null}
  ];
  const result=api.merge({simulationProfiles:[],researchCandidates:[],remoteRows:bad,now:'2026-11-23T00:00:00.000Z'});
  assert.deepEqual(result.simulationProfiles,[]);
  assert.equal(result.rejected,5);
});

test('rowIsDeleted compares record creation time with deletion time', () => {
  const api=createApi();
  const row=api.buildRows([profile('p','2026-11-20T00:00:00.000Z')],[])[0];
  const tombstones=new Map([['settings:'+row.record_key,{
    category:'settings',record_key:row.record_key,deleted_at:'2026-11-21T00:00:00.000Z'
  }]]);
  assert.equal(api.rowIsDeleted(row,tombstones),true);
  const newer=api.buildRows([profile('p','2026-11-22T00:00:00.000Z')],[])[0];
  assert.equal(api.rowIsDeleted(newer,tombstones),false);
});


test('legacy local candidates without createdAt are preserved but never uploaded', () => {
  const api=createApi();
  const legacy={...candidate('legacy-candidate','2026-11-20T00:00:00.000Z')};
  delete legacy.createdAt;
  const result=api.merge({
    simulationProfiles:[],
    researchCandidates:[legacy],
    remoteRows:[],
    now:'2026-12-01T00:00:00.000Z'
  });
  assert.equal(result.researchCandidates.length,1);
  assert.equal(result.researchCandidates[0].id,'legacy-candidate');
  assert.equal(result.researchCandidates[0].createdAt,'');
  assert.equal(api.buildRows([],result.researchCandidates).length,0);
});

test('remote candidates without a valid creation timestamp are rejected', () => {
  const api=createApi();
  const result=api.merge({
    simulationProfiles:[],
    researchCandidates:[],
    remoteRows:[{
      category:'settings',
      record_key:'research_candidate:legacy-candidate',
      payload:{type:'research_candidate',version:1,item:{
        id:'legacy-candidate',label:'legacy',createdAt:''
      }}
    }],
    now:'2026-12-01T00:00:00.000Z'
  });
  assert.equal(result.researchCandidates.length,0);
  assert.equal(result.rejected,1);
});
