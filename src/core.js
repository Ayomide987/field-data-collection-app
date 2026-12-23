/*
 * Field Data Collection App — shared core logic.
 * Runs in the browser (window.FieldCore) and in Node (module.exports),
 * so the exact code the UI uses is the code the tests exercise.
 * Zero dependencies.
 */
(function (global) {
  'use strict';

  // ---------------------------------------------------------------- species
  // Small built-in Nigerian wildlife list. `sensitive: true` = species whose
  // exact locations are routinely withheld in conservation data sharing
  // (poaching / illegal-trade risk): pangolins, great apes, elephants,
  // grey parrots, drills. Free-text species are also accepted.
  var SPECIES = [
    { common: 'White-bellied pangolin', scientific: 'Phataginus tricuspis', sensitive: true },
    { common: 'Black-bellied pangolin', scientific: 'Phataginus tetradactyla', sensitive: true },
    { common: 'African forest elephant', scientific: 'Loxodonta cyclotis', sensitive: true },
    { common: 'Nigeria-Cameroon chimpanzee', scientific: 'Pan troglodytes ellioti', sensitive: true },
    { common: 'Drill', scientific: 'Mandrillus leucophaeus', sensitive: true },
    { common: 'Grey parrot', scientific: 'Psittacus erithacus', sensitive: true },
    { common: "Sclater's guenon", scientific: 'Cercopithecus sclateri', sensitive: true },
    { common: 'Red-capped mangabey', scientific: 'Cercocebus torquatus', sensitive: false },
    { common: 'Mona monkey', scientific: 'Cercopithecus mona', sensitive: false },
    { common: 'Olive baboon', scientific: 'Papio anubis', sensitive: false },
    { common: 'African buffalo', scientific: 'Syncerus caffer', sensitive: false },
    { common: 'Bushbuck', scientific: 'Tragelaphus scriptus', sensitive: false },
    { common: "Maxwell's duiker", scientific: 'Philantomba maxwellii', sensitive: false },
    { common: "Ogilby's duiker", scientific: 'Cephalophus ogilbyi', sensitive: false },
    { common: 'Red river hog', scientific: 'Potamochoerus porcus', sensitive: false },
    { common: 'African civet', scientific: 'Civettictis civetta', sensitive: false },
    { common: 'Serval', scientific: 'Leptailurus serval', sensitive: false },
    { common: 'Black crowned crane', scientific: 'Balearica pavonina', sensitive: false },
    { common: 'Palm-nut vulture', scientific: 'Gypohierax angolensis', sensitive: false },
    { common: 'Hooded vulture', scientific: 'Necrosyrtes monachus', sensitive: true },
    { common: 'Nile crocodile', scientific: 'Crocodylus niloticus', sensitive: false },
    { common: 'African rock python', scientific: 'Python sebae', sensitive: false }
  ];

  var BEHAVIOURS = ['feeding', 'moving', 'resting', 'calling', 'nesting', 'hunting', 'social', 'fleeing', 'tracks/signs only', 'other'];
  var HABITATS = ['lowland rainforest', 'montane forest', 'savanna', 'grassland', 'wetland/swamp', 'riverine', 'mangrove', 'farmland mosaic', 'rocky outcrop', 'other'];
  var CONFIDENCE = ['confirmed', 'probable', 'possible'];

  // Nigeria bounding box — used for a warning, never a hard rejection
  // (observers may legitimately record near borders).
  var NIGERIA_BBOX = { minLat: 4.0, maxLat: 14.0, minLng: 2.5, maxLng: 15.0 };

  function findSpecies(name) {
    if (!name) return null;
    var n = String(name).trim().toLowerCase();
    for (var i = 0; i < SPECIES.length; i++) {
      if (SPECIES[i].common.toLowerCase() === n || SPECIES[i].scientific.toLowerCase() === n) return SPECIES[i];
    }
    return null;
  }

  function isSensitive(record) {
    if (record.sensitive === true) return true;
    var s = findSpecies(record.species) || findSpecies(record.scientificName);
    return !!(s && s.sensitive);
  }

  // ------------------------------------------------------------- validation
  function validateRecord(input, now) {
    var errors = {};
    var warnings = [];
    var r = input || {};
    now = now || new Date();

    var species = String(r.species || '').trim();
    if (!species) errors.species = 'Species is required (pick from the list or type a name).';
    else if (species.length > 120) errors.species = 'Species name is too long (max 120 characters).';

    var count = Number(r.count);
    if (!Number.isInteger(count) || count < 1) errors.count = 'Count must be a whole number of at least 1.';
    else if (count > 10000) errors.count = 'Count looks too large (max 10,000) — check for a typo.';

    var lat = Number(r.latitude);
    var lng = Number(r.longitude);
    if (r.latitude === '' || r.latitude == null || !isFinite(lat) || lat < -90 || lat > 90) {
      errors.latitude = 'Latitude must be a number between -90 and 90.';
    }
    if (r.longitude === '' || r.longitude == null || !isFinite(lng) || lng < -180 || lng > 180) {
      errors.longitude = 'Longitude must be a number between -180 and 180.';
    }
    if (!errors.latitude && !errors.longitude) {
      if (lat < NIGERIA_BBOX.minLat || lat > NIGERIA_BBOX.maxLat ||
          lng < NIGERIA_BBOX.minLng || lng > NIGERIA_BBOX.maxLng) {
        warnings.push('Coordinates are outside Nigeria — double-check for a swapped or mistyped value.');
      }
      if (lat === 0 && lng === 0) warnings.push('Coordinates are 0, 0 (Gulf of Guinea) — GPS probably had no fix.');
    }

    if (r.accuracyM != null && r.accuracyM !== '') {
      var acc = Number(r.accuracyM);
      if (!isFinite(acc) || acc < 0) errors.accuracyM = 'GPS accuracy must be a non-negative number of metres.';
      else if (acc > 500) warnings.push('GPS accuracy is poor (>500 m). The record is kept, but flagged.');
    }

    var ts = r.timestamp ? new Date(r.timestamp) : null;
    if (!ts || isNaN(ts.getTime())) errors.timestamp = 'A valid date/time is required.';
    else if (ts.getTime() > now.getTime() + 5 * 60 * 1000) {
      errors.timestamp = 'Timestamp is in the future — check the device clock.';
    }

    if (!String(r.observer || '').trim()) errors.observer = 'Observer name is required (records must be attributable).';

    if (r.confidence && CONFIDENCE.indexOf(r.confidence) === -1) {
      errors.confidence = 'Confidence must be one of: ' + CONFIDENCE.join(', ') + '.';
    }
    if (r.behaviour && BEHAVIOURS.indexOf(r.behaviour) === -1) errors.behaviour = 'Unknown behaviour value.';
    if (r.habitat && HABITATS.indexOf(r.habitat) === -1) errors.habitat = 'Unknown habitat value.';
    if (r.notes && String(r.notes).length > 2000) errors.notes = 'Notes are too long (max 2,000 characters).';
    if (r.photoRef && /[\\/]/.test(String(r.photoRef))) {
      errors.photoRef = 'Photo reference should be a filename only, not a path.';
    }

    return { valid: Object.keys(errors).length === 0, errors: errors, warnings: warnings };
  }

  function newId() {
    if (global.crypto && typeof global.crypto.randomUUID === 'function') return global.crypto.randomUUID();
    // Fallback (older browsers / test envs): time + random, RFC4122-shaped.
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      var r = (Math.random() * 16) | 0;
      var v = c === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  // Build a normalised record from validated input.
  function createRecord(input, now) {
    now = now || new Date();
    var known = findSpecies(input.species);
    var id = input.id || newId();
    var version = input.version || 1;
    return {
      id: id,
      species: known ? known.common : String(input.species).trim(),
      scientificName: known ? known.scientific : String(input.scientificName || '').trim(),
      sensitive: known ? known.sensitive : input.sensitive === true,
      count: Number(input.count),
      behaviour: input.behaviour || '',
      habitat: input.habitat || '',
      latitude: Number(input.latitude),
      longitude: Number(input.longitude),
      accuracyM: input.accuracyM === '' || input.accuracyM == null ? null : Number(input.accuracyM),
      timestamp: new Date(input.timestamp).toISOString(),
      observer: String(input.observer).trim(),
      notes: String(input.notes || '').trim(),
      photoRef: String(input.photoRef || '').trim(),
      confidence: input.confidence || 'probable',
      version: version,
      // Idempotency key: unique per edit instance (random suffix), stored
      // on the record. Re-sending the same edit after a dropped connection
      // reuses the stored key and is a safe no-op on the server; a different
      // device editing the same version mints a different key, so it is
      // correctly seen as a conflict rather than a duplicate.
      idempotencyKey: id + ':v' + version + ':' + newId().slice(0, 8),
      syncStatus: 'pending', // pending | synced
      createdAt: input.createdAt || now.toISOString(),
      updatedAt: now.toISOString()
    };
  }

  // Editing bumps the version, mints a fresh idempotency key and re-queues.
  function applyEdit(record, changes, now) {
    now = now || new Date();
    var merged = Object.assign({}, record, changes);
    var known = findSpecies(merged.species);
    if (known) { merged.species = known.common; merged.scientificName = known.scientific; merged.sensitive = known.sensitive; }
    merged.count = Number(merged.count);
    merged.latitude = Number(merged.latitude);
    merged.longitude = Number(merged.longitude);
    merged.timestamp = new Date(merged.timestamp).toISOString();
    merged.version = (record.version || 1) + 1;
    merged.idempotencyKey = merged.id + ':v' + merged.version + ':' + newId().slice(0, 8);
    merged.syncStatus = 'pending';
    merged.updatedAt = now.toISOString();
    return merged;
  }

  // ------------------------------------------------- sensitive-species fuzz
  // Standard conservation practice (e.g. GBIF sensitive-species guidance):
  // generalise coordinates to a coarse grid before sharing. Here: 0.1°
  // (~11 km at the equator), with the uncertainty declared in the export.
  var FUZZ_GRID_DEG = 0.1;
  var FUZZ_UNCERTAINTY_M = 11000;

  function fuzzCoordinate(value) {
    var v = Math.round(value / FUZZ_GRID_DEG) * FUZZ_GRID_DEG;
    v = Math.round(v * 10) / 10; // kill float noise like 6.300000000000001
    return v === 0 ? 0 : v;      // normalise -0
  }

  // Coordinates as they may be shared. Exact only when the caller has
  // explicitly opted into the private view AND the record is not sensitive,
  // or the caller passes { exact: true } after the UI warning.
  function sharedCoordinates(record, opts) {
    opts = opts || {};
    if (isSensitive(record) && !opts.exact) {
      return {
        latitude: fuzzCoordinate(record.latitude),
        longitude: fuzzCoordinate(record.longitude),
        uncertaintyM: FUZZ_UNCERTAINTY_M,
        generalised: true
      };
    }
    return {
      latitude: record.latitude,
      longitude: record.longitude,
      uncertaintyM: record.accuracyM,
      generalised: false
    };
  }

  // ----------------------------------------------------------------- export
  // Darwin Core-aligned terms (https://dwc.tdwg.org/terms/) so exports can
  // feed GBIF-style pipelines without renaming.
  var CSV_COLUMNS = [
    'occurrenceID', 'basisOfRecord', 'scientificName', 'vernacularName',
    'individualCount', 'behavior', 'habitat', 'decimalLatitude',
    'decimalLongitude', 'coordinateUncertaintyInMeters', 'eventDate',
    'recordedBy', 'identificationVerificationStatus', 'associatedMedia',
    'occurrenceRemarks', 'dataGeneralizations'
  ];

  function darwinCoreRow(record, opts) {
    var c = sharedCoordinates(record, opts);
    return {
      occurrenceID: record.id,
      basisOfRecord: 'HumanObservation',
      scientificName: record.scientificName || '',
      vernacularName: record.species,
      individualCount: record.count,
      behavior: record.behaviour || '',
      habitat: record.habitat || '',
      decimalLatitude: c.latitude,
      decimalLongitude: c.longitude,
      coordinateUncertaintyInMeters: c.uncertaintyM == null ? '' : c.uncertaintyM,
      eventDate: record.timestamp,
      recordedBy: record.observer,
      identificationVerificationStatus: record.confidence || '',
      associatedMedia: record.photoRef || '',
      occurrenceRemarks: record.notes || '',
      dataGeneralizations: c.generalised
        ? 'Coordinates generalised to a 0.1 degree grid: sensitive species, exact location withheld.'
        : ''
    };
  }

  function csvEscape(value) {
    var s = value == null ? '' : String(value);
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function toCSV(records, opts) {
    var lines = [CSV_COLUMNS.join(',')];
    records.forEach(function (r) {
      var row = darwinCoreRow(r, opts);
      lines.push(CSV_COLUMNS.map(function (col) { return csvEscape(row[col]); }).join(','));
    });
    return lines.join('\r\n') + '\r\n';
  }

  function toGeoJSON(records, opts) {
    return {
      type: 'FeatureCollection',
      features: records.map(function (r) {
        var row = darwinCoreRow(r, opts);
        return {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [row.decimalLongitude, row.decimalLatitude] },
          properties: row
        };
      })
    };
  }

  // ------------------------------------------------------------------ stats
  function computeStats(records) {
    var perSpecies = {};
    var perDay = {};
    var pending = 0;
    var sensitive = 0;
    var individuals = 0;
    records.forEach(function (r) {
      perSpecies[r.species] = (perSpecies[r.species] || 0) + 1;
      var day = String(r.timestamp).slice(0, 10);
      perDay[day] = (perDay[day] || 0) + 1;
      if (r.syncStatus !== 'synced') pending++;
      if (isSensitive(r)) sensitive++;
      individuals += Number(r.count) || 0;
    });
    return {
      total: records.length,
      pending: pending,
      synced: records.length - pending,
      sensitive: sensitive,
      individuals: individuals,
      perSpecies: perSpecies,
      perDay: perDay
    };
  }

  function filterRecords(records, filter) {
    filter = filter || {};
    return records.filter(function (r) {
      if (filter.query) {
        var q = filter.query.toLowerCase();
        var hay = (r.species + ' ' + (r.scientificName || '') + ' ' + r.observer + ' ' + (r.notes || '')).toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      if (filter.status && r.syncStatus !== filter.status) return false;
      if (filter.from && r.timestamp < filter.from) return false;
      if (filter.to && r.timestamp > filter.to) return false;
      return true;
    });
  }

  // ---------------------------------------------------------------- storage
  // One async interface, three backends:
  //  - MemoryStore      (tests, fallback)
  //  - LocalStorageStore (small datasets / IndexedDB unavailable)
  //  - IndexedDBStore    (browser, in app.js — real offline persistence)
  function MemoryStore() { this.map = new Map(); }
  MemoryStore.prototype.put = function (r) { this.map.set(r.id, JSON.parse(JSON.stringify(r))); return Promise.resolve(r); };
  MemoryStore.prototype.get = function (id) { var r = this.map.get(id); return Promise.resolve(r ? JSON.parse(JSON.stringify(r)) : null); };
  MemoryStore.prototype.all = function () {
    return Promise.resolve(Array.from(this.map.values()).map(function (r) { return JSON.parse(JSON.stringify(r)); }));
  };
  MemoryStore.prototype.remove = function (id) { this.map.delete(id); return Promise.resolve(); };
  MemoryStore.prototype.clear = function () { this.map.clear(); return Promise.resolve(); };

  function LocalStorageStore(storage, key) {
    this.storage = storage; // anything with getItem/setItem (localStorage or a fake)
    this.key = key || 'field-data-records-v1';
  }
  LocalStorageStore.prototype._read = function () {
    try { return JSON.parse(this.storage.getItem(this.key) || '[]'); } catch (e) { return []; }
  };
  LocalStorageStore.prototype._write = function (rows) { this.storage.setItem(this.key, JSON.stringify(rows)); };
  LocalStorageStore.prototype.put = function (r) {
    var rows = this._read().filter(function (x) { return x.id !== r.id; });
    rows.push(r); this._write(rows); return Promise.resolve(r);
  };
  LocalStorageStore.prototype.get = function (id) {
    var found = this._read().filter(function (x) { return x.id === id; })[0];
    return Promise.resolve(found || null);
  };
  LocalStorageStore.prototype.all = function () { return Promise.resolve(this._read()); };
  LocalStorageStore.prototype.remove = function (id) {
    this._write(this._read().filter(function (x) { return x.id !== id; }));
    return Promise.resolve();
  };
  LocalStorageStore.prototype.clear = function () { this._write([]); return Promise.resolve(); };

  // ------------------------------------------------------------------- sync
  /*
   * Sync protocol (implemented by the bundled mock server; a real backend
   * would implement the same contract):
   *   POST {endpoint}  { records: [...] }
   *   -> 200 { results: [{ id, idempotencyKey,
   *          status: 'accepted' | 'duplicate' | 'conflict',
   *          serverVersion, serverRecord? }] }
   *
   *  - Idempotency: the server remembers every idempotencyKey it has
   *    applied. A retry after a dropped connection returns 'duplicate'
   *    and changes nothing — safe to resend whole batches.
   *  - Version check: a record whose version is older than the server's
   *    (edited on two devices) returns 'conflict' with the server copy.
   *  - Conflict policy: last-write-wins by updatedAt. If the server copy
   *    is newer, the client adopts it. If the local copy is newer, the
   *    client bumps its version past the server's and re-queues it.
   */
  function syncBatch(store, endpoint, fetchFn, opts) {
    opts = opts || {};
    var batchSize = opts.batchSize || 20;
    return store.all().then(function (all) {
      var pending = all.filter(function (r) { return r.syncStatus !== 'synced'; })
                       .sort(function (a, b) { return a.updatedAt < b.updatedAt ? -1 : 1; })
                       .slice(0, batchSize);
      if (!pending.length) return { sent: 0, accepted: 0, duplicates: 0, conflicts: 0, remaining: 0 };
      return fetchFn(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ records: pending })
      }).then(function (res) {
        if (!res.ok) throw new Error('Sync server responded ' + res.status);
        return res.json();
      }).then(function (payload) {
        var summary = { sent: pending.length, accepted: 0, duplicates: 0, conflicts: 0, remaining: 0 };
        var byId = {};
        pending.forEach(function (r) { byId[r.id] = r; });
        var chain = Promise.resolve();
        (payload.results || []).forEach(function (result) {
          chain = chain.then(function () {
            var local = byId[result.id];
            if (!local) return;
            if (result.status === 'accepted' || result.status === 'duplicate') {
              if (result.status === 'accepted') summary.accepted++; else summary.duplicates++;
              // Only mark synced if the record was not edited mid-flight.
              return store.get(local.id).then(function (current) {
                if (current && current.version === local.version) {
                  current.syncStatus = 'synced';
                  return store.put(current);
                }
              });
            }
            if (result.status === 'conflict') {
              summary.conflicts++;
              var server = result.serverRecord;
              if (server && server.updatedAt >= local.updatedAt) {
                server.syncStatus = 'synced'; // server wins (last-write-wins)
                return store.put(server);
              }
              // Local is newer: jump the version past the server and re-queue.
              local.version = (result.serverVersion || local.version) + 1;
              local.idempotencyKey = local.id + ':v' + local.version + ':' + newId().slice(0, 8);
              local.syncStatus = 'pending';
              return store.put(local);
            }
          });
        });
        return chain.then(function () { return store.all(); }).then(function (after) {
          summary.remaining = after.filter(function (r) { return r.syncStatus !== 'synced'; }).length;
          return summary;
        });
      });
    });
  }

  // Drain the whole queue in batches.
  function syncAll(store, endpoint, fetchFn, opts) {
    opts = opts || {};
    var total = { sent: 0, accepted: 0, duplicates: 0, conflicts: 0, remaining: 0, batches: 0 };
    function step() {
      return syncBatch(store, endpoint, fetchFn, opts).then(function (s) {
        total.sent += s.sent; total.accepted += s.accepted;
        total.duplicates += s.duplicates; total.conflicts += s.conflicts;
        total.remaining = s.remaining;
        if (s.sent > 0) total.batches++;
        // Stop when nothing was sent, or a batch made no progress
        // (e.g. conflicts re-queued) to avoid an infinite loop.
        if (s.sent === 0 || s.remaining === 0 || (s.accepted + s.duplicates) === 0) return total;
        return step();
      });
    }
    return step();
  }

  // Retry with exponential backoff + jitter. delayFn/sleep injectable for tests.
  function syncWithRetry(store, endpoint, fetchFn, opts) {
    opts = opts || {};
    var maxAttempts = opts.maxAttempts || 4;
    var baseMs = opts.baseMs == null ? 500 : opts.baseMs;
    var sleep = opts.sleep || function (ms) { return new Promise(function (res) { setTimeout(res, ms); }); };
    var attempt = 0;
    function tryOnce() {
      attempt++;
      return syncAll(store, endpoint, fetchFn, opts).catch(function (err) {
        if (attempt >= maxAttempts) throw err;
        var delay = baseMs * Math.pow(2, attempt - 1) + Math.random() * baseMs;
        return sleep(delay).then(tryOnce);
      });
    }
    return tryOnce();
  }

  // ------------------------------------------------------------ demo data
  // SYNTHETIC demo records — invented for demonstrating the app.
  // Not real survey data. Coordinates are illustrative points in/near
  // Nigerian protected areas, deliberately not exact animal locations.
  function demoRecords(now) {
    now = now || new Date();
    function daysAgo(d, h) { return new Date(now.getTime() - d * 864e5 - (h || 0) * 36e5).toISOString(); }
    var rows = [
      { species: 'White-bellied pangolin', count: 1, behaviour: 'moving', habitat: 'lowland rainforest', latitude: 5.42, longitude: 8.55, accuracyM: 8, timestamp: daysAgo(2, 3), observer: 'Demo Observer', notes: 'SYNTHETIC DEMO RECORD — not a real sighting.', confidence: 'confirmed' },
      { species: 'Mona monkey', count: 14, behaviour: 'feeding', habitat: 'lowland rainforest', latitude: 5.44, longitude: 8.57, accuracyM: 12, timestamp: daysAgo(2, 1), observer: 'Demo Observer', notes: 'SYNTHETIC DEMO RECORD — not a real sighting.', confidence: 'confirmed' },
      { species: 'Red-capped mangabey', count: 9, behaviour: 'social', habitat: 'wetland/swamp', latitude: 5.41, longitude: 8.53, accuracyM: 15, timestamp: daysAgo(1, 5), observer: 'Demo Observer', notes: 'SYNTHETIC DEMO RECORD — not a real sighting.', confidence: 'probable' },
      { species: 'African forest elephant', count: 3, behaviour: 'tracks/signs only', habitat: 'lowland rainforest', latitude: 5.39, longitude: 8.59, accuracyM: 20, timestamp: daysAgo(1, 2), observer: 'Demo Observer', notes: 'SYNTHETIC DEMO RECORD — dung and tracks, invented for demo.', confidence: 'probable' },
      { species: 'Black crowned crane', count: 2, behaviour: 'feeding', habitat: 'wetland/swamp', latitude: 12.51, longitude: 13.62, accuracyM: 6, timestamp: daysAgo(0, 4), observer: 'Demo Observer', notes: 'SYNTHETIC DEMO RECORD — not a real sighting.', confidence: 'confirmed' },
      { species: "Maxwell's duiker", count: 1, behaviour: 'fleeing', habitat: 'farmland mosaic', latitude: 5.46, longitude: 8.51, accuracyM: 10, timestamp: daysAgo(0, 1), observer: 'Demo Observer', notes: 'SYNTHETIC DEMO RECORD — not a real sighting.', confidence: 'possible' }
    ];
    return rows.map(function (r) { return createRecord(r, now); });
  }

  var api = {
    SPECIES: SPECIES, BEHAVIOURS: BEHAVIOURS, HABITATS: HABITATS, CONFIDENCE: CONFIDENCE,
    NIGERIA_BBOX: NIGERIA_BBOX, findSpecies: findSpecies, isSensitive: isSensitive,
    validateRecord: validateRecord, createRecord: createRecord, applyEdit: applyEdit,
    FUZZ_GRID_DEG: FUZZ_GRID_DEG, FUZZ_UNCERTAINTY_M: FUZZ_UNCERTAINTY_M,
    fuzzCoordinate: fuzzCoordinate, sharedCoordinates: sharedCoordinates,
    CSV_COLUMNS: CSV_COLUMNS, darwinCoreRow: darwinCoreRow, toCSV: toCSV, toGeoJSON: toGeoJSON,
    computeStats: computeStats, filterRecords: filterRecords,
    MemoryStore: MemoryStore, LocalStorageStore: LocalStorageStore,
    syncBatch: syncBatch, syncAll: syncAll, syncWithRetry: syncWithRetry,
    demoRecords: demoRecords, newId: newId
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.FieldCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
