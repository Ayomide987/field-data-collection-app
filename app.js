/* Field Data Collection App — browser UI.
 * All domain logic lives in src/core.js (window.FieldCore) so it is
 * identical to what the Node tests exercise. This file is DOM + storage
 * wiring only. Zero dependencies, no CDN.
 */
(function () {
  'use strict';
  var C = window.FieldCore;
  var $ = function (id) { return document.getElementById(id); };

  // ---------------------------------------------------- IndexedDB backend
  // Real offline persistence on the device. Falls back to localStorage,
  // then memory, if IndexedDB is unavailable (private mode, old browser).
  function IndexedDBStore(dbName) { this.dbName = dbName || 'field-data-app'; this._db = null; }
  IndexedDBStore.prototype._open = function () {
    var self = this;
    if (self._db) return Promise.resolve(self._db);
    return new Promise(function (resolve, reject) {
      var req = indexedDB.open(self.dbName, 1);
      req.onupgradeneeded = function () {
        req.result.createObjectStore('records', { keyPath: 'id' });
      };
      req.onsuccess = function () { self._db = req.result; resolve(self._db); };
      req.onerror = function () { reject(req.error); };
    });
  };
  IndexedDBStore.prototype._tx = function (mode, fn) {
    return this._open().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction('records', mode);
        var store = tx.objectStore('records');
        var request = fn(store);
        tx.oncomplete = function () { resolve(request && request.result); };
        tx.onerror = function () { reject(tx.error); };
      });
    });
  };
  IndexedDBStore.prototype.put = function (r) {
    return this._tx('readwrite', function (s) { return s.put(r); }).then(function () { return r; });
  };
  IndexedDBStore.prototype.get = function (id) {
    return this._tx('readonly', function (s) { return s.get(id); })
      .then(function (r) { return r || null; });
  };
  IndexedDBStore.prototype.all = function () {
    return this._tx('readonly', function (s) { return s.getAll(); })
      .then(function (rows) { return rows || []; });
  };
  IndexedDBStore.prototype.remove = function (id) {
    return this._tx('readwrite', function (s) { return s.delete(id); });
  };
  IndexedDBStore.prototype.clear = function () {
    return this._tx('readwrite', function (s) { return s.clear(); });
  };

  function pickStore() {
    if (window.indexedDB) return new IndexedDBStore();
    try {
      var probe = '__field_data_probe__';
      window.localStorage.setItem(probe, '1');
      window.localStorage.removeItem(probe);
      return new C.LocalStorageStore(window.localStorage);
    } catch (e) {
      return new C.MemoryStore();
    }
  }
  var store = pickStore();
  var records = [];

  // ------------------------------------------------------------ form setup
  var speciesList = $('speciesList');
  C.SPECIES.forEach(function (s) {
    var opt = document.createElement('option');
    opt.value = s.common;
    opt.label = s.scientific + (s.sensitive ? ' · sensitive' : '');
    speciesList.appendChild(opt);
  });
  function fillSelect(id, values, blankLabel) {
    var sel = $(id);
    var blank = document.createElement('option');
    blank.value = ''; blank.textContent = blankLabel;
    sel.appendChild(blank);
    values.forEach(function (v) {
      var o = document.createElement('option');
      o.value = v; o.textContent = v;
      sel.appendChild(o);
    });
  }
  fillSelect('behaviour', C.BEHAVIOURS, '— not recorded —');
  fillSelect('habitat', C.HABITATS, '— not recorded —');

  function setTimestampNow() {
    var now = new Date();
    now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
    $('timestamp').value = now.toISOString().slice(0, 16);
  }
  setTimestampNow();
  $('observer').value = window.localStorage.getItem('field-data-observer') || '';

  $('species').addEventListener('input', function () {
    var known = C.findSpecies($('species').value);
    $('sensitiveNote').hidden = !(known && known.sensitive);
  });

  // ------------------------------------------------------------------ GPS
  $('gpsBtn').addEventListener('click', function () {
    if (!navigator.geolocation) {
      $('gpsStatus').textContent = 'Geolocation is not available on this device — enter coordinates manually.';
      return;
    }
    $('gpsStatus').textContent = 'Getting GPS fix…';
    navigator.geolocation.getCurrentPosition(
      function (pos) {
        $('latitude').value = pos.coords.latitude.toFixed(6);
        $('longitude').value = pos.coords.longitude.toFixed(6);
        $('accuracyM').value = Math.round(pos.coords.accuracy);
        $('gpsStatus').textContent = 'GPS fix: ±' + Math.round(pos.coords.accuracy) + ' m.';
      },
      function (err) {
        $('gpsStatus').textContent = 'GPS failed (' + err.message + ') — enter coordinates manually.';
      },
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 }
    );
  });

  // -------------------------------------------------------------- save/edit
  function readForm() {
    return {
      species: $('species').value,
      count: $('count').value,
      behaviour: $('behaviour').value,
      habitat: $('habitat').value,
      latitude: $('latitude').value,
      longitude: $('longitude').value,
      accuracyM: $('accuracyM').value,
      timestamp: $('timestamp').value ? new Date($('timestamp').value).toISOString() : '',
      observer: $('observer').value,
      photoRef: $('photoRef').value,
      notes: $('notes').value,
      confidence: $('confidence').value
    };
  }

  function showErrors(errors) {
    document.querySelectorAll('[data-error-for]').forEach(function (el) {
      el.textContent = errors[el.getAttribute('data-error-for')] || '';
    });
  }

  $('recordForm').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var input = readForm();
    var check = C.validateRecord(input);
    showErrors(check.errors);
    $('formWarnings').textContent = check.warnings.join(' ');
    if (!check.valid) return;

    window.localStorage.setItem('field-data-observer', input.observer.trim());
    var editingId = $('editingId').value;
    var save;
    if (editingId) {
      save = store.get(editingId).then(function (existing) {
        return store.put(C.applyEdit(existing, input));
      });
    } else {
      save = store.put(C.createRecord(input));
    }
    save.then(function () {
      resetForm();
      return refresh();
    }).then(function () {
      $('syncStatus').textContent = navigator.onLine
        ? 'Saved on device. Use Sync now to upload.'
        : 'Saved on device (offline). It will sync when you reconnect.';
    });
  });

  function resetForm() {
    $('recordForm').reset();
    $('editingId').value = '';
    $('count').value = 1;
    $('confidence').value = 'probable';
    $('observer').value = window.localStorage.getItem('field-data-observer') || '';
    $('sensitiveNote').hidden = true;
    $('saveBtn').textContent = 'Save record (works offline)';
    $('cancelEditBtn').hidden = true;
    showErrors({});
    setTimestampNow();
  }
  $('cancelEditBtn').addEventListener('click', resetForm);

  function startEdit(record) {
    $('editingId').value = record.id;
    $('species').value = record.species;
    $('count').value = record.count;
    $('behaviour').value = record.behaviour || '';
    $('habitat').value = record.habitat || '';
    $('latitude').value = record.latitude;
    $('longitude').value = record.longitude;
    $('accuracyM').value = record.accuracyM == null ? '' : record.accuracyM;
    var ts = new Date(record.timestamp);
    ts.setMinutes(ts.getMinutes() - ts.getTimezoneOffset());
    $('timestamp').value = ts.toISOString().slice(0, 16);
    $('observer').value = record.observer;
    $('photoRef').value = record.photoRef || '';
    $('notes').value = record.notes || '';
    $('confidence').value = record.confidence || 'probable';
    $('sensitiveNote').hidden = !C.isSensitive(record);
    $('saveBtn').textContent = 'Save changes (re-queues for sync)';
    $('cancelEditBtn').hidden = false;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  // ------------------------------------------------------------------ sync
  function doSync() {
    var endpoint = $('endpoint').value.trim() || '/api/sync';
    $('syncStatus').textContent = 'Syncing…';
    C.syncWithRetry(store, endpoint, window.fetch.bind(window), { maxAttempts: 4 })
      .then(function (s) {
        $('syncStatus').textContent =
          'Sync complete: ' + s.accepted + ' accepted, ' + s.duplicates +
          ' duplicates (safe retries), ' + s.conflicts + ' conflicts resolved, ' +
          s.remaining + ' still pending.';
        return refresh();
      })
      .catch(function (err) {
        $('syncStatus').textContent =
          'Sync failed (' + err.message + '). Records stay safely queued on this device.';
      });
  }
  $('syncBtn').addEventListener('click', doSync);

  // Queue drains automatically when connectivity returns.
  window.addEventListener('online', function () { updateNetStatus(); doSync(); });
  window.addEventListener('offline', updateNetStatus);
  function updateNetStatus() {
    $('netStatus').textContent = navigator.onLine ? '● online' : '○ offline — recording still works';
  }
  updateNetStatus();

  $('demoBtn').addEventListener('click', function () {
    var demos = C.demoRecords();
    Promise.all(demos.map(function (r) { return store.put(r); })).then(refresh).then(function () {
      $('syncStatus').textContent = 'Loaded ' + demos.length + ' synthetic demo records (labelled, not real sightings).';
    });
  });

  // --------------------------------------------------------------- exports
  function download(filename, text, type) {
    var blob = new Blob([text], { type: type });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    URL.revokeObjectURL(a.href);
  }
  function currentFilter() {
    return {
      query: $('filterQuery').value.trim(),
      status: $('filterStatus').value,
      from: $('filterFrom').value ? $('filterFrom').value + 'T00:00:00.000Z' : '',
      to: $('filterTo').value ? $('filterTo').value + 'T23:59:59.999Z' : ''
    };
  }
  // Exports NEVER include exact sensitive coordinates — no toggle overrides this.
  $('exportCsvBtn').addEventListener('click', function () {
    download('sightings-darwin-core.csv', C.toCSV(C.filterRecords(records, currentFilter())), 'text/csv');
  });
  $('exportGeoBtn').addEventListener('click', function () {
    download('sightings.geojson',
      JSON.stringify(C.toGeoJSON(C.filterRecords(records, currentFilter())), null, 2),
      'application/geo+json');
  });
  ['filterQuery', 'filterStatus', 'filterFrom', 'filterTo'].forEach(function (id) {
    $(id).addEventListener('input', render);
  });
  $('exactToggle').addEventListener('change', function () {
    if ($('exactToggle').checked) {
      var ok = window.confirm(
        'Show exact coordinates, including sensitive species?\n\n' +
        'Only do this in private. Never share screenshots of exact ' +
        'pangolin / ape / elephant locations.');
      if (!ok) { $('exactToggle').checked = false; return; }
    }
    $('exactWarning').hidden = !$('exactToggle').checked;
    render();
  });

  // -------------------------------------------------------------- rendering
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function renderStats() {
    var s = C.computeStats(records);
    var cells = [
      [s.total, 'records'], [s.individuals, 'individuals'],
      [s.pending, 'pending sync'], [s.synced, 'synced'],
      [s.sensitive, 'sensitive spp.']
    ];
    $('stats').innerHTML = cells.map(function (c) {
      return '<div class="stat"><b>' + c[0] + '</b>' + c[1] + '</div>';
    }).join('');
    var species = Object.keys(s.perSpecies).sort(function (a, b) { return s.perSpecies[b] - s.perSpecies[a]; });
    $('perSpecies').textContent = species.length
      ? 'By species: ' + species.map(function (k) { return k + ' ×' + s.perSpecies[k]; }).join(' · ')
      : 'No records yet — record a sighting above, or load the synthetic demo set.';
    var badge = $('pendingBadge');
    badge.hidden = s.pending === 0;
    badge.textContent = s.pending + ' pending sync';
  }

  function renderMap() {
    var canvas = $('mapCanvas');
    var ctx = canvas.getContext('2d');
    var exact = $('exactToggle').checked;
    var visible = C.filterRecords(records, currentFilter());
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#eef4ee';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (!visible.length) {
      ctx.fillStyle = '#5b6b62';
      ctx.font = '16px system-ui, sans-serif';
      ctx.fillText('No records to plot.', 16, 32);
      return;
    }
    var pts = visible.map(function (r) {
      var c = C.sharedCoordinates(r, { exact: exact });
      return { r: r, lat: c.latitude, lng: c.longitude, generalised: c.generalised };
    });
    var lats = pts.map(function (p) { return p.lat; });
    var lngs = pts.map(function (p) { return p.lng; });
    var minLat = Math.min.apply(null, lats), maxLat = Math.max.apply(null, lats);
    var minLng = Math.min.apply(null, lngs), maxLng = Math.max.apply(null, lngs);
    // Pad the bounding box so single points / tight clusters still render.
    var padLat = Math.max((maxLat - minLat) * 0.15, 0.02);
    var padLng = Math.max((maxLng - minLng) * 0.15, 0.02);
    minLat -= padLat; maxLat += padLat; minLng -= padLng; maxLng += padLng;
    var pad = 36;
    function x(lng) { return pad + (lng - minLng) / (maxLng - minLng) * (canvas.width - pad * 2); }
    function y(lat) { return canvas.height - pad - (lat - minLat) / (maxLat - minLat) * (canvas.height - pad * 2); }

    ctx.strokeStyle = '#c9d6cc';
    ctx.fillStyle = '#5b6b62';
    ctx.font = '11px system-ui, sans-serif';
    for (var i = 0; i <= 4; i++) {
      var lat = minLat + (maxLat - minLat) * i / 4;
      var lng = minLng + (maxLng - minLng) * i / 4;
      ctx.beginPath(); ctx.moveTo(pad, y(lat)); ctx.lineTo(canvas.width - pad, y(lat)); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x(lng), pad); ctx.lineTo(x(lng), canvas.height - pad); ctx.stroke();
      ctx.fillText(lat.toFixed(2) + '°', 2, y(lat) + 3);
      ctx.fillText(lng.toFixed(2) + '°', x(lng) - 14, canvas.height - 8);
    }
    pts.forEach(function (p) {
      ctx.beginPath();
      ctx.arc(x(p.lng), y(p.lat), 6, 0, Math.PI * 2);
      ctx.fillStyle = C.isSensitive(p.r) ? '#d97706' : '#15803d';
      ctx.fill();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = '#1c2420';
      ctx.font = '11px system-ui, sans-serif';
      ctx.fillText(p.r.species + (p.generalised ? ' (generalised)' : ''), x(p.lng) + 9, y(p.lat) + 3);
    });
  }

  function renderList() {
    var exact = $('exactToggle').checked;
    var visible = C.filterRecords(records, currentFilter())
      .slice().sort(function (a, b) { return a.timestamp < b.timestamp ? 1 : -1; });
    var list = $('recordList');
    if (!visible.length) {
      list.innerHTML = '<li class="muted">No records match.</li>';
      return;
    }
    list.innerHTML = '';
    visible.forEach(function (r) {
      var c = C.sharedCoordinates(r, { exact: exact });
      var li = document.createElement('li');
      li.innerHTML =
        '<div><strong>' + esc(r.species) + '</strong> ×' + r.count +
        (C.isSensitive(r) ? ' <span class="pill pill-sensitive">sensitive</span>' : '') +
        ' <span class="pill ' + (r.syncStatus === 'synced' ? 'pill-synced' : 'pill-pending') + '">' +
        r.syncStatus + '</span>' +
        '<div class="meta">' + esc(new Date(r.timestamp).toLocaleString()) + ' · ' +
        c.latitude.toFixed(c.generalised ? 1 : 5) + ', ' + c.longitude.toFixed(c.generalised ? 1 : 5) +
        (c.generalised ? ' (generalised)' : '') + ' · ' + esc(r.observer) + '</div></div>' +
        '<div class="row">' +
        '<button type="button" class="btn btn-small" data-act="view">View</button>' +
        '<button type="button" class="btn btn-small" data-act="edit">Edit</button>' +
        '<button type="button" class="btn btn-small btn-danger" data-act="delete">Delete</button>' +
        '</div>';
      li.querySelector('[data-act="view"]').addEventListener('click', function () { showDetail(r); });
      li.querySelector('[data-act="edit"]').addEventListener('click', function () { startEdit(r); });
      li.querySelector('[data-act="delete"]').addEventListener('click', function () {
        if (window.confirm('Delete this record from this device?')) {
          store.remove(r.id).then(refresh);
        }
      });
      list.appendChild(li);
    });
  }

  function showDetail(r) {
    var exact = $('exactToggle').checked;
    var c = C.sharedCoordinates(r, { exact: exact });
    var rows = [
      ['Species', r.species + (r.scientificName ? ' (' + r.scientificName + ')' : '')],
      ['Count', r.count],
      ['Behaviour', r.behaviour || '—'],
      ['Habitat', r.habitat || '—'],
      ['Coordinates', c.latitude + ', ' + c.longitude + (c.generalised ? ' (generalised to 0.1° grid — sensitive species)' : '')],
      ['GPS accuracy', r.accuracyM == null ? '—' : '±' + r.accuracyM + ' m'],
      ['Date/time', new Date(r.timestamp).toLocaleString()],
      ['Observer', r.observer],
      ['Confidence', r.confidence],
      ['Photo ref', r.photoRef || '—'],
      ['Notes', r.notes || '—'],
      ['Sync', r.syncStatus + ' · version ' + r.version]
    ];
    var box = $('recordDetail');
    box.hidden = false;
    box.innerHTML = '<h3>Record detail</h3><table>' + rows.map(function (row) {
      return '<tr><th>' + esc(row[0]) + '</th><td>' + esc(row[1]) + '</td></tr>';
    }).join('') + '</table>';
    box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function render() { renderStats(); renderMap(); renderList(); }
  function refresh() {
    return store.all().then(function (rows) { records = rows; render(); });
  }
  refresh();

  // ---------------------------------------------------------- service worker
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(function () {
      // Offline shell caching is progressive enhancement; the app still
      // works (records persist in IndexedDB) without it.
    });
  }
})();
