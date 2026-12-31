// PURPOSE: Handoffreport.test module or file in chronos-console.
'use strict';
// The handoff command files HANDOFF.md in Supabase reports (kind 'handoff') only when the text holds no secret.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const HR = require('../lib/handoffreport.cjs');

const CLEAN = '# HANDOFF — Chronos 2.9.21\n\nNo secrets here. Scan block 528083899: 9/9 venues, 417 pools.\n';
const tmp = (name, text) => { const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hr-')), name); fs.writeFileSync(f, text); return f; };

test('secret-looking text is refused before anything is sent', () => {
  for (const [text, why] of [
    ['key: 0x' + 'ab'.repeat(32), '64-hex'],
    ['token sk-abc123xyz789', 'sk-'],
    ['token fc-abc123xyz789', 'fc-'],
    ['jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig', 'eyJ'],
    ['my PRIVATE KEY is here', 'private key words'],
    ['-----BEGIN EC PRIVATE KEY-----\nabc', 'PEM block'],
  ]) assert.ok(HR.secretHit(text), `${why} must be caught`);
  // a setting name is not a secret: the handoff must be able to name the Secret it asks the owner to delete
  assert.strictEqual(HR.secretHit('delete the GAS_WALLET_PRIVATE_KEY Secret, then use chronos owner save'), null, 'an env-var name passes');
  assert.strictEqual(HR.secretHit('the three *_WALLET_PRIVATE_KEY entries in Settings → Secrets'), null, 'the wildcard name passes');
  assert.ok(HR.secretHit('GAS_WALLET_PRIVATE_KEY=0x' + 'ef'.repeat(32)), 'a named key with material is still refused');
  assert.strictEqual(HR.secretHit(CLEAN), null, 'a clean handoff passes');
  assert.strictEqual(HR.secretHit('the 0x1a3c factory and 0xB1026b8e pool (40-hex addresses) are fine'), null, 'contract addresses are not secrets');
});

test('the row carries kind handoff, the LA day, the first line as title, and version plus host', () => {
  const row = HR.buildRow({ text: CLEAN, version: '9.9.9', host: 'phone', day: '2026-11-27' });
  assert.deepStrictEqual([row.day, row.kind, row.critical], ['2026-11-27', 'handoff', false]);
  assert.strictEqual(row.title, 'HANDOFF — Chronos 2.9.21');
  assert.strictEqual(row.body.text, CLEAN);
  assert.strictEqual(row.body.version, '9.9.9');
  assert.strictEqual(row.body.host, 'phone');
  assert.match(HR.laDay(new Date('2026-11-27T08:00:00Z')), /^\d{4}-\d{2}-\d{2}$/, 'LA day is YYYY-MM-DD');
});

const serve = (handler) => new Promise((resolve) => { const s = http.createServer(handler); s.listen(0, '127.0.0.1', () => resolve(s)); });

test('run posts one row to /rest/v1/reports with the service key, then reports success', async () => {
  const KEY = 'test-service-key-' + 'x'.repeat(30);
  const seen = [];
  const s = await serve((req, res) => {
    let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => { seen.push({ method: req.method, url: req.url, apikey: req.headers.apikey, auth: req.headers.authorization, body: JSON.parse(b) }); res.writeHead(201); res.end(); });
  });
  const out = [];
  const code = await HR.run({ file: tmp('HANDOFF.md', CLEAN), get: (k) => (k === 'SUPABASE_URL' ? `http://127.0.0.1:${s.address().port}` : KEY), log: (x) => out.push(x), host: 'phone', day: '2026-11-27', version: '9.9.9' });
  s.close();
  assert.strictEqual(code, 0);
  assert.strictEqual(seen.length, 1, 'exactly one request');
  assert.deepStrictEqual([seen[0].method, seen[0].url], ['POST', '/rest/v1/reports']);
  assert.strictEqual(seen[0].apikey, KEY, 'service key as apikey');
  assert.strictEqual(seen[0].auth, `Bearer ${KEY}`, 'service key as bearer');
  assert.strictEqual(seen[0].body.kind, 'handoff');
  assert.strictEqual(seen[0].body.critical, false);
  assert.match(out.join('\n'), /✓ handoff filed/);
});

test('a secret in the file refuses without any request, and failures never echo env values', async () => {
  let calls = 0;
  const KEY = 'test-service-key-' + 'y'.repeat(30);
  const URL = 'http://127.0.0.1:9';
  const bad = tmp('HANDOFF.md', CLEAN + '\nkey sk-abc123xyz789\n');
  const out1 = [];
  assert.strictEqual(await HR.run({ file: bad, get: () => URL, fetchImpl: async () => { calls++; throw new Error('must not send'); }, log: (x) => out1.push(x) }), 1);
  assert.strictEqual(calls, 0, 'refused before any request');
  assert.match(out1.join('\n'), /refused.*secret/);
  // missing key: the message must not contain the URL or the key
  const out2 = [];
  assert.strictEqual(await HR.run({ file: tmp('HANDOFF.md', CLEAN), get: (k) => (k === 'SUPABASE_URL' ? URL : ''), log: (x) => out2.push(x), host: 'h', day: '2026-11-27' }), 1);
  assert.ok(!out2.join('\n').includes(URL), 'the URL is never printed');
  // a refusing database: the message carries the status, never the key
  const s = await serve((req, res) => { res.writeHead(422, { 'content-type': 'application/json' }); res.end(JSON.stringify({ message: 'new row violates check constraint' })); });
  const out3 = [];
  const code = await HR.run({ file: tmp('HANDOFF.md', CLEAN), get: (k) => (k === 'SUPABASE_URL' ? `http://127.0.0.1:${s.address().port}` : KEY), log: (x) => out3.push(x), host: 'h', day: '2026-11-27' });
  s.close();
  assert.strictEqual(code, 1);
  assert.ok(!out3.join('\n').includes(KEY), 'the key is never printed');
  assert.match(out3.join('\n'), /HTTP 422/);
});
