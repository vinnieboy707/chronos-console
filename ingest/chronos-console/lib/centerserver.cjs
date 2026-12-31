// PURPOSE: Centerserver module or file in chronos-console.
'use strict';
// The command center's only network surface: read-only HTTP, loopback by default and another address only when the
// caller asks for one (0.0.0.0 is how a cloud preview reaches it).
//   GET /              the page
//   GET /app.js        its script
//   GET /style.css     its style
//   GET /api/telemetry the JSON snapshot from lib/center.cjs
// Everything else is 404. Every non-GET method is 405 with Allow: GET, HEAD — there is deliberately no POST route,
// no upload, no evaluation and no signing: a page that can only read cannot send a transaction, whatever is in it.
const http = require('http');
const fs = require('fs');
const path = require('path');

const ASSETS = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
};

function send(res, code, type, body, extra = {}) {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra });
  res.end(body);
}

/**
 * @param {{ dir: string, snapshot: () => (object|Promise<object>), host?: string }} opts
 * `dir` is the folder holding index.html/app.js/style.css; `snapshot` returns the telemetry document.
 */
function createCenterServer({ dir, snapshot, host = '127.0.0.1' }) {
  if (typeof snapshot !== 'function') throw new Error('createCenterServer needs a snapshot() function');
  const server = http.createServer(async (req, res) => {
    const url = String(req.url || '/').split('?')[0];
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      // the one rule the page can never talk its way out of
      return send(res, 405, 'application/json; charset=utf-8', JSON.stringify({ error: 'the command center is read-only: no POST, no send' }), { Allow: 'GET, HEAD' });
    }
    if (url === '/api/telemetry') {
      try {
        const body = JSON.stringify(await snapshot());
        return send(res, 200, 'application/json; charset=utf-8', req.method === 'HEAD' ? '' : body);
      } catch (e) {
        return send(res, 500, 'application/json; charset=utf-8', JSON.stringify({ error: String((e && e.message) || e) }));
      }
    }
    const asset = ASSETS[url];
    if (!asset) return send(res, 404, 'application/json; charset=utf-8', JSON.stringify({ error: 'not found' }));
    fs.readFile(path.join(dir, asset[0]), (err, buf) => {
      if (err) return send(res, 404, 'application/json; charset=utf-8', JSON.stringify({ error: 'not found' }));
      send(res, 200, asset[1], req.method === 'HEAD' ? '' : buf);
    });
  });
  server.centerHost = host;
  return server;
}

/** Start it (loopback unless a host is given); resolves with the URL the owner should open. */
function listen(server, { port = 8787, host = '127.0.0.1' } = {}) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      const p = server.address().port;
      resolve({ url: `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${p}/`, port: p, host });
    });
  });
}

module.exports = { ASSETS, createCenterServer, listen };
