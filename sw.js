/* Service worker: cache the app shell so the recorder opens with zero
 * connectivity after the first load. API calls are never cached — sync
 * must always hit the network (and fail visibly when offline, leaving
 * records safely queued in IndexedDB).
 */
'use strict';

var CACHE = 'field-data-shell-v1';
var SHELL = [
  './',
  'index.html',
  'styles.css',
  'app.js',
  'src/core.js',
  'manifest.webmanifest',
  'icon.svg'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE)
      .then(function (cache) { return cache.addAll(SHELL); })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE; })
        .map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (event) {
  var url = new URL(event.request.url);
  if (url.pathname.indexOf('/api/') !== -1 || event.request.method !== 'GET') {
    return; // network only; browser default handling
  }
  event.respondWith(
    caches.match(event.request).then(function (cached) {
      var network = fetch(event.request).then(function (res) {
        if (res.ok && url.origin === self.location.origin) {
          var copy = res.clone();
          caches.open(CACHE).then(function (cache) { cache.put(event.request, copy); });
        }
        return res;
      }).catch(function () { return cached; });
      // Cache-first for instant offline open, refreshed in the background.
      return cached || network;
    })
  );
});
