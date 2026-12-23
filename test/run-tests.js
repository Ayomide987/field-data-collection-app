/* Tests for the Field Data Collection App.
 * Run: npm test   (node test/run-tests.js)
 * Exercises the same src/core.js the browser loads, plus the real mock
 * sync server over HTTP on an ephemeral port. No external network.
 */
'use strict';

const assert = require('assert');
const C = require('../src/core.js');
const { createServer } = require('../server.js');

let passed = 0;
let failed = 0;
const failures = [];

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log('ok - ' + name);
  } catch (err) {
    failed++;
    failures.push(name + ': ' + err.message);
    console.log('FAIL - ' + name + '\n     ' + err.message);
  }
}

const NOW = new Date('2026-12-23T12:00:00.000Z');
function validInput(overrides) {
  return Object.assign({
    species: 'Mona monkey', count: 5, behaviour: 'feeding',
    habitat: 'lowland rainforest', latitude: 5.42, longitude: 8.55,
    accuracyM: 9, timestamp: '2026-12-23T08:30:00.000Z',
    observer: 'Test Observer', notes: '', photoRef: 'IMG_1.jpg',
    confidence: 'confirmed'
  }, overrides || {});
}

async function main() {
  // ---------------------------------------------------------- validation
  await test('valid record passes validation', () => {
    const r = C.validateRecord(validInput(), NOW);
    assert.strictEqual(r.valid, true, JSON.stringify(r.errors));
  });

  await test('missing species, observer and timestamp are rejected', () => {
    const r = C.validateRecord(validInput({ species: '', observer: '', timestamp: '' }), NOW);
    assert.strictEqual(r.valid, false);
    assert.ok(r.errors.species && r.errors.observer && r.errors.timestamp);
  });

  await test('count must be a positive whole number', () => {
    for (const bad of [0, -3, 2.5, 'many']) {
      assert.strictEqual(C.validateRecord(validInput({ count: bad }), NOW).valid, false, 'count=' + bad);
    }
  });

  await test('out-of-range coordinates are rejected', () => {
    assert.ok(C.validateRecord(validInput({ latitude: 91 }), NOW).errors.latitude);
    assert.ok(C.validateRecord(validInput({ longitude: -181 }), NOW).errors.longitude);
    assert.ok(C.validateRecord(validInput({ latitude: '' }), NOW).errors.latitude);
  });

  await test('future timestamp is rejected (device-clock guard)', () => {
    const r = C.validateRecord(validInput({ timestamp: '2027-01-01T00:00:00.000Z' }), NOW);
    assert.ok(r.errors.timestamp);
  });

  await test('coordinates outside Nigeria warn but do not block', () => {
    const r = C.validateRecord(validInput({ latitude: 51.5, longitude: -0.12 }), NOW);
    assert.strictEqual(r.valid, true);
    assert.ok(r.warnings.some((w) => w.includes('outside Nigeria')));
  });

  await test('0,0 coordinates and poor GPS accuracy warn', () => {
    const r = C.validateRecord(validInput({ latitude: 0, longitude: 0, accuracyM: 900 }), NOW);
    assert.ok(r.warnings.some((w) => w.includes('0, 0')));
    assert.ok(r.warnings.some((w) => w.includes('accuracy')));
  });

  await test('photo reference must be a filename, not a path', () => {
    assert.ok(C.validateRecord(validInput({ photoRef: '/home/user/secret.jpg' }), NOW).errors.photoRef);
  });

  await test('unknown confidence/behaviour/habitat values are rejected', () => {
    assert.ok(C.validateRecord(validInput({ confidence: 'certain' }), NOW).errors.confidence);
    assert.ok(C.validateRecord(validInput({ behaviour: 'dancing' }), NOW).errors.behaviour);
    assert.ok(C.validateRecord(validInput({ habitat: 'moon' }), NOW).errors.habitat);
  });

  // ------------------------------------------------------- record creation
  await test('createRecord resolves scientific name + sensitivity from the species list', () => {
    const r = C.createRecord(validInput({ species: 'White-bellied pangolin' }), NOW);
    assert.strictEqual(r.scientificName, 'Phataginus tricuspis');
    assert.strictEqual(r.sensitive, true);
    assert.strictEqual(r.syncStatus, 'pending');
    assert.strictEqual(r.version, 1);
    assert.ok(r.idempotencyKey.startsWith(r.id + ':v1:'), r.idempotencyKey);
  });

  await test('free-text species are accepted and default to non-sensitive', () => {
    const r = C.createRecord(validInput({ species: 'Unidentified hornbill' }), NOW);
    assert.strictEqual(r.species, 'Unidentified hornbill');
    assert.strictEqual(r.sensitive, false);
  });

  await test('applyEdit bumps version, mints a new idempotency key, re-queues sync', () => {
    const r = C.createRecord(validInput(), NOW);
    r.syncStatus = 'synced';
    const edited = C.applyEdit(r, { count: 7 }, new Date(NOW.getTime() + 60000));
    assert.strictEqual(edited.version, 2);
    assert.ok(edited.idempotencyKey.startsWith(r.id + ':v2:'), edited.idempotencyKey);
    assert.notStrictEqual(edited.idempotencyKey, r.idempotencyKey);
    assert.strictEqual(edited.syncStatus, 'pending');
    assert.strictEqual(edited.count, 7);
    assert.strictEqual(edited.createdAt, r.createdAt);
  });

  // ------------------------------------------------- sensitive-species fuzz
  await test('fuzzCoordinate rounds to the 0.1 degree grid', () => {
    assert.strictEqual(C.fuzzCoordinate(5.42), 5.4);
    assert.strictEqual(C.fuzzCoordinate(5.46), 5.5);
    assert.strictEqual(C.fuzzCoordinate(8.55), 8.6);
    assert.strictEqual(C.fuzzCoordinate(-0.04), 0);
  });

  await test('sensitive species coordinates are generalised by default', () => {
    const r = C.createRecord(validInput({ species: 'White-bellied pangolin', latitude: 5.4231, longitude: 8.5542 }), NOW);
    const shared = C.sharedCoordinates(r);
    assert.strictEqual(shared.generalised, true);
    assert.strictEqual(shared.latitude, 5.4);
    assert.strictEqual(shared.longitude, 8.6);
    assert.strictEqual(shared.uncertaintyM, C.FUZZ_UNCERTAINTY_M);
  });

  await test('non-sensitive species keep exact coordinates and GPS accuracy', () => {
    const r = C.createRecord(validInput(), NOW);
    const shared = C.sharedCoordinates(r);
    assert.strictEqual(shared.generalised, false);
    assert.strictEqual(shared.latitude, 5.42);
    assert.strictEqual(shared.uncertaintyM, 9);
  });

  await test('exact sensitive coordinates require the explicit private-view opt-in', () => {
    const r = C.createRecord(validInput({ species: 'Drill', latitude: 5.4231, longitude: 8.5542 }), NOW);
    assert.strictEqual(C.sharedCoordinates(r, { exact: true }).latitude, 5.4231);
    assert.strictEqual(C.sharedCoordinates(r, {}).generalised, true);
    assert.strictEqual(C.sharedCoordinates(r).generalised, true);
  });

  // ---------------------------------------------------------------- exports
  await test('CSV export uses Darwin Core columns and generalises sensitive rows', () => {
    const pangolin = C.createRecord(validInput({ species: 'White-bellied pangolin', latitude: 5.4231, longitude: 8.5542 }), NOW);
    const monkey = C.createRecord(validInput(), NOW);
    const csv = C.toCSV([pangolin, monkey]);
    const lines = csv.trim().split('\r\n');
    assert.strictEqual(lines.length, 3);
    assert.ok(lines[0].startsWith('occurrenceID,basisOfRecord,scientificName,vernacularName'));
    assert.ok(lines[1].includes('Phataginus tricuspis'));
    assert.ok(lines[1].includes('generalised to a 0.1 degree grid'));
    assert.ok(!csv.includes('5.4231'), 'exact sensitive latitude must not appear in export');
    assert.ok(!csv.includes('8.5542'), 'exact sensitive longitude must not appear in export');
    assert.ok(lines[2].includes('5.42'), 'non-sensitive exact latitude is exported');
  });

  await test('CSV export escapes commas, quotes and newlines in notes', () => {
    const r = C.createRecord(validInput({ notes: 'Group of "adults", one juvenile\nnear stream' }), NOW);
    const csv = C.toCSV([r]);
    assert.ok(csv.includes('"Group of ""adults"", one juvenile\nnear stream"'));
  });

  await test('GeoJSON export is a FeatureCollection with [lng, lat] points', () => {
    const pangolin = C.createRecord(validInput({ species: 'Grey parrot', latitude: 5.4231, longitude: 8.5542 }), NOW);
    const gj = C.toGeoJSON([pangolin]);
    assert.strictEqual(gj.type, 'FeatureCollection');
    assert.strictEqual(gj.features.length, 1);
    assert.deepStrictEqual(gj.features[0].geometry.coordinates, [8.6, 5.4]); // fuzzed, lng first
    assert.strictEqual(gj.features[0].properties.scientificName, 'Psittacus erithacus');
    assert.ok(gj.features[0].properties.dataGeneralizations.includes('withheld'));
  });

  // ------------------------------------------------------------------ stats
  await test('computeStats counts totals, pending, sensitive, per-species and per-day', () => {
    const a = C.createRecord(validInput(), NOW);
    const b = C.createRecord(validInput({ species: 'White-bellied pangolin', count: 1, timestamp: '2026-12-22T08:00:00.000Z' }), NOW);
    b.syncStatus = 'synced';
    const s = C.computeStats([a, b]);
    assert.strictEqual(s.total, 2);
    assert.strictEqual(s.pending, 1);
    assert.strictEqual(s.synced, 1);
    assert.strictEqual(s.sensitive, 1);
    assert.strictEqual(s.individuals, 6);
    assert.strictEqual(s.perSpecies['Mona monkey'], 1);
    assert.strictEqual(s.perDay['2026-12-23'], 1);
    assert.strictEqual(s.perDay['2026-12-22'], 1);
  });

  await test('filterRecords filters by query, status and date range', () => {
    const a = C.createRecord(validInput(), NOW);
    const b = C.createRecord(validInput({ species: 'Serval', observer: 'Adaeze', timestamp: '2026-12-20T08:00:00.000Z' }), NOW);
    b.syncStatus = 'synced';
    assert.strictEqual(C.filterRecords([a, b], { query: 'serval' }).length, 1);
    assert.strictEqual(C.filterRecords([a, b], { query: 'adaeze' }).length, 1);
    assert.strictEqual(C.filterRecords([a, b], { status: 'pending' }).length, 1);
    assert.strictEqual(C.filterRecords([a, b], { from: '2026-12-21T00:00:00.000Z' }).length, 1);
    assert.strictEqual(C.filterRecords([a, b], { to: '2026-12-21T00:00:00.000Z' }).length, 1);
    assert.strictEqual(C.filterRecords([a, b], {}).length, 2);
  });

  // ---------------------------------------------------------------- storage
  await test('MemoryStore round-trips, updates and deletes', async () => {
    const store = new C.MemoryStore();
    const r = C.createRecord(validInput(), NOW);
    await store.put(r);
    assert.strictEqual((await store.get(r.id)).species, 'Mona monkey');
    await store.put(C.applyEdit(r, { count: 11 }, NOW));
    assert.strictEqual((await store.all()).length, 1);
    assert.strictEqual((await store.get(r.id)).count, 11);
    await store.remove(r.id);
    assert.strictEqual((await store.all()).length, 0);
    assert.strictEqual(await store.get(r.id), null);
  });

  await test('LocalStorageStore persists through a storage adapter', async () => {
    const backing = {};
    const fake = {
      getItem: (k) => (k in backing ? backing[k] : null),
      setItem: (k, v) => { backing[k] = String(v); }
    };
    const store = new C.LocalStorageStore(fake);
    const r = C.createRecord(validInput(), NOW);
    await store.put(r);
    // A fresh store instance over the same backing sees the record (reload).
    const reopened = new C.LocalStorageStore(fake);
    assert.strictEqual((await reopened.all()).length, 1);
    assert.strictEqual((await reopened.get(r.id)).id, r.id);
    await reopened.clear();
    assert.strictEqual((await reopened.all()).length, 0);
  });

  await test('demo records are synthetic-labelled and include sensitive species', () => {
    const demos = C.demoRecords(NOW);
    assert.ok(demos.length >= 5);
    assert.ok(demos.every((r) => r.notes.includes('SYNTHETIC DEMO RECORD')));
    assert.ok(demos.some((r) => C.isSensitive(r)));
    assert.ok(demos.every((r) => C.validateRecord(r, NOW).valid));
  });

  // --------------------------------------------------- sync vs mock server
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  const endpoint = base + '/api/sync';
  const fetchFn = (url, opts) => fetch(url, opts);

  try {
    await test('sync uploads pending records and marks them synced', async () => {
      const store = new C.MemoryStore();
      await store.put(C.createRecord(validInput(), NOW));
      await store.put(C.createRecord(validInput({ species: 'Serval', count: 1 }), NOW));
      const s = await C.syncAll(store, endpoint, fetchFn);
      assert.strictEqual(s.accepted, 2);
      assert.strictEqual(s.remaining, 0);
      assert.ok((await store.all()).every((r) => r.syncStatus === 'synced'));
      const health = await (await fetch(base + '/api/health')).json();
      assert.strictEqual(health.records, 2);
    });

    await test('re-syncing the same version is an idempotent duplicate, not a second copy', async () => {
      const store = new C.MemoryStore();
      const r = C.createRecord(validInput({ species: 'African civet', count: 1 }), NOW);
      await store.put(r);
      const first = await C.syncAll(store, endpoint, fetchFn);
      assert.strictEqual(first.accepted, 1);
      // Simulate a lost response: client thinks it never synced, resends v1.
      const again = await store.get(r.id);
      again.syncStatus = 'pending';
      await store.put(again);
      const second = await C.syncAll(store, endpoint, fetchFn);
      assert.strictEqual(second.duplicates, 1);
      assert.strictEqual(second.accepted, 0);
      const serverRecords = (await (await fetch(base + '/api/records')).json()).records;
      assert.strictEqual(serverRecords.filter((x) => x.id === r.id).length, 1);
    });

    await test('edited records sync as a new version and replace the server copy', async () => {
      const store = new C.MemoryStore();
      const r = C.createRecord(validInput({ species: 'Bushbuck', count: 2 }), NOW);
      await store.put(r);
      await C.syncAll(store, endpoint, fetchFn);
      await store.put(C.applyEdit(await store.get(r.id), { count: 4 }, new Date(NOW.getTime() + 1000)));
      const s = await C.syncAll(store, endpoint, fetchFn);
      assert.strictEqual(s.accepted, 1);
      const serverCopy = (await (await fetch(base + '/api/records')).json()).records
        .find((x) => x.id === r.id);
      assert.strictEqual(serverCopy.count, 4);
      assert.strictEqual(serverCopy.version, 2);
    });

    await test('conflict: newer server copy wins (last-write-wins)', async () => {
      // Device A creates + syncs, then edits and syncs v2.
      const deviceA = new C.MemoryStore();
      const r = C.createRecord(validInput({ species: 'Olive baboon', count: 20 }), NOW);
      await deviceA.put(r);
      await C.syncAll(deviceA, endpoint, fetchFn);
      await deviceA.put(C.applyEdit(await deviceA.get(r.id), { count: 25 }, new Date(NOW.getTime() + 3600000)));
      await C.syncAll(deviceA, endpoint, fetchFn);
      // Device B still holds v1 with an older edit, tries to sync it.
      const deviceB = new C.MemoryStore();
      const stale = C.applyEdit(r, { count: 21 }, new Date(NOW.getTime() + 60000));
      await deviceB.put(stale);
      const s = await C.syncAll(deviceB, endpoint, fetchFn);
      assert.strictEqual(s.conflicts, 1);
      const adopted = await deviceB.get(r.id);
      assert.strictEqual(adopted.count, 25, 'device B adopts the newer server copy');
      assert.strictEqual(adopted.syncStatus, 'synced');
    });

    await test('conflict: newer local copy re-queues past the server version', async () => {
      const deviceA = new C.MemoryStore();
      const r = C.createRecord(validInput({ species: 'Red river hog', count: 3 }), NOW);
      await deviceA.put(r);
      await C.syncAll(deviceA, endpoint, fetchFn);
      await deviceA.put(C.applyEdit(await deviceA.get(r.id), { count: 4 }, new Date(NOW.getTime() + 60000)));
      await C.syncAll(deviceA, endpoint, fetchFn); // server now at v2
      // Device B edited v1 later than A's v2 edit -> local is newer.
      const deviceB = new C.MemoryStore();
      await deviceB.put(C.applyEdit(r, { count: 6 }, new Date(NOW.getTime() + 7200000)));
      const s = await C.syncAll(deviceB, endpoint, fetchFn);
      assert.strictEqual(s.conflicts, 1);
      const requeued = await deviceB.get(r.id);
      assert.strictEqual(requeued.version, 3);
      assert.strictEqual(requeued.syncStatus, 'pending');
      // Next sync pushes v3 through.
      const s2 = await C.syncAll(deviceB, endpoint, fetchFn);
      assert.strictEqual(s2.accepted, 1);
      const serverCopy = (await (await fetch(base + '/api/records')).json()).records
        .find((x) => x.id === r.id);
      assert.strictEqual(serverCopy.count, 6);
    });

    await test('syncWithRetry recovers from transient network failures with backoff', async () => {
      const store = new C.MemoryStore();
      await store.put(C.createRecord(validInput({ species: 'Nile crocodile', count: 1 }), NOW));
      let attempts = 0;
      const delays = [];
      const flaky = (url, opts) => {
        attempts++;
        if (attempts < 3) return Promise.reject(new Error('network down'));
        return fetch(url, opts);
      };
      const s = await C.syncWithRetry(store, endpoint, flaky, {
        maxAttempts: 4, baseMs: 100,
        sleep: (ms) => { delays.push(ms); return Promise.resolve(); }
      });
      assert.strictEqual(s.accepted, 1);
      assert.strictEqual(attempts, 3);
      assert.strictEqual(delays.length, 2);
      assert.ok(delays[1] > delays[0], 'backoff delay grows between attempts');
    });

    await test('syncWithRetry gives up after maxAttempts and keeps records queued', async () => {
      const store = new C.MemoryStore();
      await store.put(C.createRecord(validInput({ species: 'Serval', count: 1 }), NOW));
      const dead = () => Promise.reject(new Error('offline'));
      await assert.rejects(
        C.syncWithRetry(store, endpoint, dead, { maxAttempts: 3, sleep: () => Promise.resolve() }),
        /offline/
      );
      assert.strictEqual((await store.all())[0].syncStatus, 'pending');
    });

    await test('large queues drain in batches', async () => {
      const store = new C.MemoryStore();
      for (let i = 0; i < 45; i++) {
        await store.put(C.createRecord(validInput({ species: 'Mona monkey', count: i + 1 }), NOW));
      }
      const s = await C.syncAll(store, endpoint, fetchFn, { batchSize: 20 });
      assert.strictEqual(s.accepted, 45);
      assert.strictEqual(s.batches, 3);
      assert.strictEqual(s.remaining, 0);
    });

    await test('mock server rejects malformed sync payloads', async () => {
      const res = await fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nope: true })
      });
      assert.strictEqual(res.status, 400);
    });

    await test('static host serves the app shell and blocks path traversal', async () => {
      const home = await fetch(base + '/');
      assert.strictEqual(home.status, 200);
      assert.ok((await home.text()).includes('Field Data'));
      const traversal = await fetch(base + '/..%2f..%2fetc%2fpasswd');
      assert.ok([403, 404].includes(traversal.status));
    });
  } finally {
    server.close();
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed, ' + (passed + failed) + ' total');
  if (failures.length) {
    console.log('Failures:\n - ' + failures.join('\n - '));
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
