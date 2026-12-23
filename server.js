/*
 * Mock sync server + static host for the Field Data Collection App.
 * Node.js built-ins only, zero dependencies.
 *
 *   node server.js            -> http://localhost:4181
 *   PORT=5000 node server.js
 *
 * Endpoints:
 *   GET  /api/health   -> { ok: true, records: n }
 *   GET  /api/records  -> all records the server holds (demo inspection)
 *   POST /api/sync     -> { records: [...] } batch upload (see src/core.js
 *                         for the idempotency / version-check contract)
 *
 * State is in-memory only: restarting clears it. This is a demonstration
 * backend, not a production service — no auth, no persistence.
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.md': 'text/markdown; charset=utf-8'
};

function createSyncState() {
  return {
    records: new Map(),        // id -> record
    appliedKeys: new Set()     // idempotencyKeys already applied
  };
}

// Pure sync logic, exported for tests.
function applySyncBatch(state, incoming) {
  const results = [];
  for (const record of incoming || []) {
    if (!record || !record.id || !record.idempotencyKey) {
      results.push({ id: record && record.id, status: 'conflict', serverVersion: 0 });
      continue;
    }
    if (state.appliedKeys.has(record.idempotencyKey)) {
      // Retry of an already-applied version: safe no-op.
      const existing = state.records.get(record.id);
      results.push({
        id: record.id, idempotencyKey: record.idempotencyKey,
        status: 'duplicate', serverVersion: existing ? existing.version : record.version
      });
      continue;
    }
    const existing = state.records.get(record.id);
    if (existing && existing.version >= record.version) {
      // Someone else already pushed this or a newer version.
      results.push({
        id: record.id, idempotencyKey: record.idempotencyKey,
        status: 'conflict', serverVersion: existing.version, serverRecord: existing
      });
      continue;
    }
    const stored = Object.assign({}, record, { syncStatus: 'synced' });
    state.records.set(record.id, stored);
    state.appliedKeys.add(record.idempotencyKey);
    results.push({
      id: record.id, idempotencyKey: record.idempotencyKey,
      status: 'accepted', serverVersion: record.version
    });
  }
  return results;
}

function createServer(state) {
  state = state || createSyncState();
  return http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');

    if (url.pathname === '/api/health') {
      return sendJson(res, 200, { ok: true, records: state.records.size, mock: true });
    }
    if (url.pathname === '/api/records' && req.method === 'GET') {
      return sendJson(res, 200, { records: Array.from(state.records.values()) });
    }
    if (url.pathname === '/api/sync' && req.method === 'POST') {
      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
        if (body.length > 2 * 1024 * 1024) req.destroy(); // 2 MB cap
      });
      req.on('end', () => {
        let payload;
        try { payload = JSON.parse(body || '{}'); }
        catch (e) { return sendJson(res, 400, { error: 'Invalid JSON body.' }); }
        if (!Array.isArray(payload.records)) {
          return sendJson(res, 400, { error: 'Expected { records: [...] }.' });
        }
        return sendJson(res, 200, { results: applySyncBatch(state, payload.records) });
      });
      return;
    }
    if (url.pathname.startsWith('/api/')) {
      return sendJson(res, 404, { error: 'Unknown API endpoint.' });
    }
    return serveStatic(url.pathname, res);
  });
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body);
}

function serveStatic(pathname, res) {
  const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const filePath = path.join(ROOT, rel);
  // Path-traversal guard: resolved path must stay inside the app folder.
  if (!filePath.startsWith(ROOT + path.sep) && filePath !== ROOT) {
    res.writeHead(403); return res.end('Forbidden');
  }
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream',
      // The service worker manages offline caching; HTML stays fresh.
      'Cache-Control': path.extname(filePath) === '.html' ? 'no-cache' : 'public, max-age=3600'
    });
    res.end(data);
  });
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 4181;
  createServer().listen(port, () => {
    console.log('Field Data Collection App (mock backend)');
    console.log('  App:    http://localhost:' + port + '/');
    console.log('  Health: http://localhost:' + port + '/api/health');
    console.log('  State is in-memory; Ctrl+C stops and clears it.');
  });
}

module.exports = { createServer, createSyncState, applySyncBatch };
