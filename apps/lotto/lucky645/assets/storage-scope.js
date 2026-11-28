(function (root) {
  'use strict';

  function createAccountStorage(options) {
    if (!options || !options.storage || typeof options.storage.getItem !== 'function' ||
        typeof options.storage.setItem !== 'function' || typeof options.storage.removeItem !== 'function') {
      throw new TypeError('A Storage-compatible object is required.');
    }
    const storage = options.storage;
    const scopedKeys = new Set(Array.isArray(options.scopedKeys) ? options.scopedKeys : []);
    const seenKey = String(options.seenKey || 'lucky645_account_scope_seen_v1');
    const getCurrentUserId = typeof options.getCurrentUserId === 'function'
      ? options.getCurrentUserId
      : () => null;

    function key(name, userId) {
      if (!scopedKeys.has(name)) return name;
      const owner = userId || getCurrentUserId() || 'local';
      return name + '::' + String(owner);
    }

    function mergeStoredValues(targetValue, localValue, legacyValue) {
      const values = [targetValue, localValue, legacyValue].filter(value => value !== null);
      if (!values.length) return { value: null, mergedAll: true };
      if (values.every(value => value === values[0])) return { value: values[0], mergedAll: true };

      let parsed;
      try {
        parsed = values.map(value => JSON.parse(value));
      } catch (_) {
        return { value: values[0], mergedAll: false };
      }

      if (parsed.every(Array.isArray)) {
        const merged = [];
        const seenItems = new Set();
        for (const list of parsed) {
          for (const item of list) {
            const identity = JSON.stringify(item);
            if (seenItems.has(identity)) continue;
            seenItems.add(identity);
            merged.push(item);
          }
        }
        return { value: JSON.stringify(merged), mergedAll: true };
      }

      if (parsed.every(value => value && typeof value === 'object' && !Array.isArray(value))) {
        // Merge older values first so the active account's existing record wins conflicts.
        return { value: JSON.stringify(Object.assign({}, ...parsed.reverse())), mergedAll: true };
      }

      return { value: values[0], mergedAll: false };
    }

    function activate(userId) {
      if (!userId) return false;
      let seen = [];
      try {
        const parsed = JSON.parse(storage.getItem(seenKey) || '[]');
        if (Array.isArray(parsed)) seen = parsed.filter(value => typeof value === 'string');
      } catch (_) {}
      if (seen.includes(String(userId))) return true;

      // Only the first account may adopt anonymous local and pre-scope data.
      if (seen.length === 0) {
        let migrationSucceeded = true;
        for (const name of scopedKeys) {
          const target = key(name, String(userId));
          const localKey = key(name, 'local');
          try {
            const targetValue = storage.getItem(target);
            const localValue = storage.getItem(localKey);
            const legacyValue = storage.getItem(name);
            const merged = mergeStoredValues(targetValue, localValue, legacyValue);
            if (merged.value !== null && merged.value !== targetValue) {
              storage.setItem(target, merged.value);
            }
            // Never remove a source record unless every source was safely merged.
            if (merged.mergedAll) {
              if (localValue !== null) storage.removeItem(localKey);
              if (legacyValue !== null) storage.removeItem(name);
            }
          } catch (_) {
            migrationSucceeded = false;
          }
        }
        if (!migrationSucceeded) return false;
      }

      seen.push(String(userId));
      try {
        storage.setItem(seenKey, JSON.stringify([...new Set(seen)]));
      } catch (_) {}
      return true;
    }

    return Object.freeze({
      key,
      activate,
      get: name => storage.getItem(key(name)),
      set: (name, value) => storage.setItem(key(name), value),
      remove: name => storage.removeItem(key(name))
    });
  }

  root.Lucky645Storage = Object.freeze({ createAccountStorage });
})(typeof window !== 'undefined' ? window : globalThis);
