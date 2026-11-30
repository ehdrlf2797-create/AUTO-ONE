(function (root) {
  'use strict';

  const MAX_SIMULATION_PROFILES = 20;
  const MAX_RESEARCH_CANDIDATES = 100;
  const MAX_SETTING_PAYLOAD_CHARS = 16384;

  function createdTime(item) {
    return typeof item?.createdAt === 'string' ? Date.parse(item.createdAt) : NaN;
  }

  function recordKey(kind, id) {
    return (kind === 'simulation_profile' ? 'simulation_profile:' : 'research_candidate:') + id;
  }

  function createCloudSettings(options) {
    if (!options || typeof options.normalizeSimulationProfile !== 'function' ||
        typeof options.normalizeResearchCandidate !== 'function') {
      throw new TypeError('Cloud settings normalizers are required.');
    }

    function normalizeItem(kind, raw, allowLegacyCandidate = false) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw) ||
          typeof raw.id !== 'string' || !raw.id.trim() ||
          raw.id.length > (kind === 'simulation_profile' ? 100 : 128)) return null;
      const rawHasTime = Number.isFinite(createdTime(raw));
      const legacyCandidate = allowLegacyCandidate && kind === 'research_candidate' &&
        (raw.createdAt === undefined || raw.createdAt === null || raw.createdAt === '');
      if (!rawHasTime && !legacyCandidate) return null;
      const normalizer = kind === 'simulation_profile'
        ? options.normalizeSimulationProfile
        : options.normalizeResearchCandidate;
      let item;
      try { item = normalizer(raw); } catch (_) { return null; }
      if (!item || item.id !== raw.id) return null;
      if (!Number.isFinite(createdTime(item)) && !legacyCandidate) return null;
      return item;
    }

    function normalizeRemoteRow(row) {
      if (!row || row.category !== 'settings' || row.deleted_at ||
          typeof row.record_key !== 'string' || row.record_key.length > 256 ||
          !row.payload || typeof row.payload !== 'object' || Array.isArray(row.payload) ||
          JSON.stringify(row.payload).length > MAX_SETTING_PAYLOAD_CHARS ||
          row.payload.version !== 1) return null;

      const kind = row.payload.type === 'simulation_profile' ? 'simulation_profile'
        : row.payload.type === 'research_candidate' ? 'research_candidate' : null;
      if (!kind || row.record_key !== recordKey(kind, row.payload.item?.id)) return null;
      const item = normalizeItem(kind, row.payload.item);
      return item ? { kind, item, record_key: row.record_key } : null;
    }

    function asTombstoneMap(value) {
      if (value instanceof Map) return value;
      const map = new Map();
      for (const item of Array.isArray(value) ? value : []) {
        if (item && item.category === 'settings' && typeof item.record_key === 'string' &&
            Number.isFinite(Date.parse(item.deleted_at || ''))) {
          map.set('settings:' + item.record_key, item);
        }
      }
      return map;
    }

    function isBlockedByTombstone(kind, item, tombstones) {
      const key = recordKey(kind, item.id);
      const tombstoneKey = 'settings:' + key;
      const tombstone = tombstones.get(tombstoneKey);
      if (!tombstone) return false;
      const deletedAt = Date.parse(tombstone.deleted_at);
      const itemAt = createdTime(item);
      if (!Number.isFinite(itemAt) || itemAt <= deletedAt) return true;
      tombstones.delete(tombstoneKey);
      return false;
    }

    function buildRows(simulationProfiles, researchCandidates) {
      const rows = [];
      for (const raw of Array.isArray(simulationProfiles) ? simulationProfiles : []) {
        const item = normalizeItem('simulation_profile', raw);
        if (!item) continue;
        const key = recordKey('simulation_profile', item.id);
        const payload = { type: 'simulation_profile', version: 1, item };
        if (JSON.stringify(payload).length <= MAX_SETTING_PAYLOAD_CHARS) {
          rows.push({ category: 'settings', record_key: key, payload });
        }
      }
      for (const raw of Array.isArray(researchCandidates) ? researchCandidates : []) {
        const item = normalizeItem('research_candidate', raw);
        if (!item) continue;
        const key = recordKey('research_candidate', item.id);
        const payload = { type: 'research_candidate', version: 1, item };
        if (JSON.stringify(payload).length <= MAX_SETTING_PAYLOAD_CHARS) {
          rows.push({ category: 'settings', record_key: key, payload });
        }
      }
      return rows;
    }

    function merge(input) {
      const source = input && typeof input === 'object' ? input : {};
      const tombstones = asTombstoneMap(source.tombstoneMap || source.tombstones);
      const profiles = new Map();
      const candidates = new Map();
      let rejected = 0;

      function add(kind, raw, allowLegacyCandidate = false) {
        const item = normalizeItem(kind, raw, allowLegacyCandidate);
        if (!item) { rejected++; return; }
        if (isBlockedByTombstone(kind, item, tombstones)) return;
        const collection = kind === 'simulation_profile' ? profiles : candidates;
        const current = collection.get(item.id);
        // Local records are inserted first. A timestamp tie therefore preserves the local copy.
        if (!current || createdTime(item) > createdTime(current)) collection.set(item.id, item);
      }

      for (const raw of Array.isArray(source.simulationProfiles) ? source.simulationProfiles : []) {
        add('simulation_profile', raw);
      }
      for (const raw of Array.isArray(source.researchCandidates) ? source.researchCandidates : []) {
        // Older local candidates may predate createdAt. Preserve them locally,
        // but never upload them until they have a verifiable timestamp.
        add('research_candidate', raw, true);
      }

      for (const row of Array.isArray(source.remoteRows) ? source.remoteRows : []) {
        if (!row || row.category !== 'settings' || row.deleted_at) continue;
        const prefix = typeof row.record_key === 'string' ? row.record_key : '';
        if (prefix.startsWith('simulation_profile:') || prefix.startsWith('research_candidate:')) {
          const normalized = normalizeRemoteRow(row);
          if (!normalized) { rejected++; continue; }
          add(normalized.kind, normalized.item);
        }
      }

      const nowValue = source.now || new Date().toISOString();
      const nowTime = Date.parse(nowValue);
      if (!Number.isFinite(nowTime)) throw new TypeError('A valid tombstone timestamp is required.');
      const now = new Date(nowTime).toISOString();

      function trim(kind, collection, limit) {
        const ordered = Array.from(collection.values()).sort((a, b) => {
          const aTime = createdTime(a), bTime = createdTime(b);
          const safeA = Number.isFinite(aTime) ? aTime : -Infinity;
          const safeB = Number.isFinite(bTime) ? bTime : -Infinity;
          return safeB - safeA || a.id.localeCompare(b.id);
        });
        const kept = ordered.slice(0, limit);
        for (const item of ordered.slice(limit)) {
          const key = recordKey(kind, item.id);
          const tombstoneKey = 'settings:' + key;
          const previous = tombstones.get(tombstoneKey);
          const previousTime = previous ? Date.parse(previous.deleted_at) : 0;
          tombstones.set(tombstoneKey, {
            category: 'settings',
            record_key: key,
            deleted_at: new Date(Math.max(nowTime, previousTime)).toISOString()
          });
        }
        return kept;
      }

      return {
        simulationProfiles: trim('simulation_profile', profiles, MAX_SIMULATION_PROFILES),
        researchCandidates: trim('research_candidate', candidates, MAX_RESEARCH_CANDIDATES),
        tombstoneMap: tombstones,
        rejected
      };
    }

    function rowIsDeleted(row, tombstoneMap) {
      if (!row || row.category !== 'settings' || !row.payload) return false;
      const kind = row.payload.type;
      if (kind !== 'simulation_profile' && kind !== 'research_candidate') return false;
      const item = normalizeItem(kind, row.payload.item);
      if (!item) return true;
      const tombstones = asTombstoneMap(tombstoneMap);
      return isBlockedByTombstone(kind, item, tombstones);
    }

    return Object.freeze({ buildRows, merge, rowIsDeleted, recordKey });
  }

  root.Lucky645CloudSettings = Object.freeze({ create: createCloudSettings });
})(typeof window !== 'undefined' ? window : globalThis);
