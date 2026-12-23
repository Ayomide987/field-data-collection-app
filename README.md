# Field Data Collection App — Offline-First Wildlife Sighting Recorder

**Lab project** by **Ayomide Titus Alonge** (Ibadan, Nigeria) — conservation
tech track. Built to demonstrate offline-first design, sync engineering and
responsible handling of sensitive species locations. All demo data is
**synthetic and labelled**; this app contains no real survey records.

## The problem

Wildlife field work in Nigeria — Cross River rainforest, Yankari, the
Hadejia-Nguru wetlands — happens exactly where mobile data doesn't. Paper
forms get lost, wet, or transcribed weeks later with errors; cloud-first
apps simply stop working. A field recorder has to assume **zero
connectivity for days**, capture structured records on the device, and sync
safely when a signal appears — without duplicates, without losing edits,
and without leaking the exact locations of species that poachers target.

## What it does

- **Capture** — species (built-in list of 22 Nigerian species with scientific
  names, plus free text), count, behaviour, habitat, GPS coordinates
  (device geolocation with manual fallback and accuracy display),
  timestamp, observer, confidence level, notes, photo filename reference.
  Validation distinguishes *errors* (block saving) from *warnings*
  (outside-Nigeria coordinates, 0,0 "no GPS fix", poor accuracy) that flag
  a record without losing it.
- **Offline-first storage** — records persist on-device in **IndexedDB**
  (localStorage and in-memory fallbacks behind the same async interface),
  each with a `pending`/`synced` status. Edit and delete work offline;
  editing re-queues the record for sync. Search/filter by text, status and
  date range.
- **PWA shell** — manifest + service worker cache the app so it opens with
  no connectivity after first load and can be installed to a home screen.
  API calls are never cached.
- **Sync engine** — configurable endpoint, batched upload, **idempotency
  keys** unique per edit instance, **retry with exponential backoff and
  jitter**, queue auto-drains on the browser `online` event, and
  **version-checked conflict handling** (last-write-wins by `updatedAt`;
  the losing device adopts the newer copy, or re-queues past the server
  version if its edit is newer). A bundled **mock sync server**
  (Node built-ins) implements the same contract, so the full loop is
  demonstrable locally.
- **Offline map** — canvas scatter plot with auto-fitted bounding box and
  coordinate grid. No map tiles: tiles need connectivity and would break
  the offline promise.
- **Stats** — totals, individuals, pending/synced, sensitive-species count,
  sightings per species and per day.
- **Export** — CSV and GeoJSON using **Darwin Core**-aligned field names
  (`occurrenceID`, `scientificName`, `decimalLatitude`,
  `coordinateUncertaintyInMeters`, `eventDate`, `recordedBy`,
  `dataGeneralizations`, …), so exports can feed GBIF-style biodiversity
  pipelines without renaming.

## Sensitive-species ethics (implemented, not just described)

Exact locations of pangolins, great apes, elephants, drills and grey
parrots are poaching intelligence. Standard conservation data practice
(e.g. GBIF's sensitive-species guidance) is to **generalise coordinates
before sharing**. This app does that by construction:

- Species flagged sensitive in the built-in list are automatically
  generalised to a **0.1° grid (~11 km)** in the list view, the map,
  CSV and GeoJSON exports, with `coordinateUncertaintyInMeters` and a
  `dataGeneralizations` note declaring what was withheld and why.
- Exact coordinates exist only on the device. A "private view" toggle can
  reveal them locally, behind an explicit confirmation and a standing
  warning; **exports ignore the toggle** — there is no UI path that exports
  exact sensitive coordinates.
- The test suite asserts the exact sensitive latitude/longitude strings do
  not appear anywhere in the CSV export.

## Architecture

```
index.html / styles.css   mobile-first UI, no CDN, no frameworks
app.js                    DOM wiring + IndexedDB store
src/core.js               ALL domain logic — validation, species list,
                          fuzzing, Darwin Core export, stats, storage
                          abstraction, sync engine. Loaded by the browser
                          AND required by the Node tests, so the code that
                          is tested is the code that ships.
sw.js                     service worker: cache-first app shell,
                          network-only API
manifest.webmanifest      installable PWA metadata
server.js                 mock sync server + static host (Node built-ins)
test/run-tests.js         34 automated tests
```

Zero dependencies throughout. Sync contract:

```
POST /api/sync   { "records": [ ... ] }
200              { "results": [ { "id", "idempotencyKey",
                     "status": "accepted" | "duplicate" | "conflict",
                     "serverVersion", "serverRecord"? } ] }
```

Design decisions worth noting:

- **Idempotency keys are unique per edit, not per version.** An early
  version used `id:v2`; the conflict tests caught that two devices editing
  the same record would mint identical keys, making a genuine conflict look
  like a duplicate retry. Keys now carry a random suffix and are stored on
  the record, so retries of the *same* edit reuse the key (safe no-op)
  while a *different* device's edit is correctly detected as a conflict.
- **Records edited mid-sync are not marked synced.** The client only flips
  status if the stored version still matches what was uploaded.
- **Warnings vs errors in validation.** A ranger with a poor GPS fix still
  has a record worth keeping; the app flags it instead of refusing it.

## How to run

```bash
cd field-data-collection-app
node server.js          # app + mock backend at http://localhost:4181
npm test                # 34 tests, no network beyond localhost
```

Open the app, click **Load synthetic demo records** (invented, labelled),
toggle your connection off and keep recording, then reconnect and watch the
queue drain — or press **Sync now**. `GET /api/records` shows what the mock
server holds. Server state is in-memory and clears on restart.

To point the app at a real backend, implement the contract above and set
the endpoint in the Sync section.

## Tests

`npm test` → **34 passed, 0 failed**, covering: validation rules and
warnings; record creation/edit versioning; coordinate fuzzing and the
private-view opt-in; Darwin Core CSV/GeoJSON export (including proof exact
sensitive coordinates never appear, and CSV escaping); stats and filters;
memory + localStorage storage backends; and, against the real mock server
over HTTP: batch sync, idempotent re-sync, edited-version replacement,
both conflict directions, retry-with-backoff recovery and give-up,
45-record queue draining in batches, malformed-payload rejection and
path-traversal blocking on the static host.

## Limitations

- **Mock backend**: in-memory, no authentication, no persistence, no
  per-user data separation. It demonstrates the contract, not a deployment.
- **Browser storage quotas**: IndexedDB is generous but evictable under
  storage pressure, especially on iOS Safari; a production field tool
  needs a native wrapper or aggressive sync prompts.
- **GPS accuracy** under rainforest canopy can be tens of metres; the app
  records reported accuracy but cannot improve the fix.
- **Photos are filename references only** — no capture/upload pipeline.
- **Last-write-wins** is a deliberate, stated simplification; simultaneous
  edits to different fields of one record are not merged.
- The species list is a small demonstration subset, not a taxonomic
  authority; sensitivity flags are illustrative, not an official schedule.
- Service-worker offline behaviour requires a secure context
  (https or localhost) in real deployment.

## Production next steps

1. Real backend implementing the sync contract with auth (per-observer
   accounts), persistent storage and server-side sensitive-coordinate
   generalisation as defence in depth.
2. Native wrapper (or Capacitor) for reliable background sync, photo
   capture with on-device compression, and storage that the OS won't evict.
3. Full Nigerian species checklist with IUCN status, offline species ID
   guides, and transect/effort tracking (distance, duration) so sightings
   become analysable survey data, not just points.
4. Role-based exact-coordinate access with an audit log, aligned with
   organisational data-sharing agreements before any GBIF publication.

## Interview talking points

- Why offline-first is a data-integrity problem, not a UI feature: queue,
  idempotency, versioning and conflict policy are the product.
- The idempotency-key collision the tests caught, and why "unique per edit
  instance, stored on the record" is the correct shape.
- Sensitive-species generalisation as a safety property enforced in the
  export layer and asserted in tests — not a policy document.
- Darwin Core alignment: designing exports for the ecosystem the data
  eventually joins (GBIF), not just for the app.
- Trade-offs stated plainly: last-write-wins vs CRDTs, tile-less map vs
  offline guarantee, warnings vs hard validation in the field.

---

*Lab project — synthetic demo data only. Not affiliated with GBIF; Darwin
Core terms are used for interoperability. Author: Ayomide Titus Alonge,
Ibadan, Nigeria.*
