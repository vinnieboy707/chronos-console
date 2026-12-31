// PURPOSE: Venues.test module or file in chronos-console.
'use strict';
// venues.json is the file the owner edits by hand. Audit 2026-11-29: seven call sites parsed it bare, so one stray
// comma crashed the engine loop, the dashboard, deploy, research and watch-allow with a raw SyntaxError and no file
// name. Every read now goes through lib/venues.cjs: fail-closed with the file name and a preview, shape checked,
// duplicate ids refused. This test pins both halves: the loader's errors, and that no caller parses the file itself.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const V = require('../lib/venues.cjs');

const tmp = (body) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-venues-')); const f = path.join(d, 'venues.json'); fs.writeFileSync(f, body); return f; };
const throwsWith = (fn, re) => assert.throws(fn, (e) => re.test(e.message) && e.message.length < 600);

test('a valid venues file loads its list; an explicit path wins, else CHRONOS_VENUES_FILE', () => {
  const f = tmp(JSON.stringify({ venues: [{ id: 'uniswap_v3', kind: 'v3' }, { id: 'curve', kind: 'curve' }] }));
  assert.deepStrictEqual(V.loadList(f).map((v) => v.id), ['uniswap_v3', 'curve']);
  assert.strictEqual(V.loadDoc(f).venues.length, 2);
  const old = process.env.CHRONOS_VENUES_FILE;
  process.env.CHRONOS_VENUES_FILE = f;
  try { assert.strictEqual(V.loadList().length, 2); } finally { if (old === undefined) delete process.env.CHRONOS_VENUES_FILE; else process.env.CHRONOS_VENUES_FILE = old; }
});

test('a corrupt file fails closed: names the file, gives a preview, never a bare SyntaxError', () => {
  const f = tmp('{ "venues": [ { "id": "uniswap_v3", } ] }');
  throwsWith(() => V.loadList(f), /invalid JSON in venues \(/);
  throwsWith(() => V.loadList(f), /First 200 chars/);
});

test('a missing file, the wrong shape and a bad entry each name the problem', () => {
  throwsWith(() => V.loadList(path.join(os.tmpdir(), 'chronos-venues-does-not-exist', 'venues.json')), /venues: file not found/);
  throwsWith(() => V.loadList(tmp(JSON.stringify({ venues: {} }))), /expected \{ "venues": \[ … \] \}/);
  throwsWith(() => V.loadList(tmp(JSON.stringify([]))), /expected \{ "venues": \[ … \] \}/);
  throwsWith(() => V.loadList(tmp(JSON.stringify({ venues: [{ id: 'a' }, null] }))), /entry 1 is not an object/);
  throwsWith(() => V.loadList(tmp(JSON.stringify({ venues: [{ kind: 'v3' }] }))), /entry 0 has no id/);
  throwsWith(() => V.loadList(tmp(JSON.stringify({ venues: [{ id: '  ' }] }))), /entry 0 has no id/);
});

test('two venues with one id are refused (they would merge in the engine)', () => {
  const f = tmp(JSON.stringify({ venues: [{ id: 'uniswap_v3' }, { id: 'uniswap_v3' }] }));
  throwsWith(() => V.loadList(f), /duplicate venue id "uniswap_v3"/);
});

test('no code file parses venues.json itself any more', () => {
  const root = path.join(__dirname, '..');
  const files = [];
  for (const d of ['lib', 'bin', 'tui']) for (const f of fs.readdirSync(path.join(root, d)).filter((x) => x.endsWith('.cjs'))) files.push(path.join(d, f));
  const bare = /JSON\.parse\(\s*(?:require\('fs'\)\.|fs\.)?\s*readFileSync\([^)]*venues\.json/;
  for (const rel of files) {
    const s = fs.readFileSync(path.join(root, rel), 'utf8');
    assert.ok(!bare.test(s), `${rel} still parses venues.json bare — use lib/venues.cjs`);
  }
  for (const rel of ['tui/research.cjs', 'tui/deploy.cjs', 'tui/app.cjs', 'lib/daemon.cjs', 'lib/autopilot.cjs', 'lib/realcheck.cjs', 'bin/chronos.cjs']) {
    assert.match(fs.readFileSync(path.join(root, rel), 'utf8'), /venues\.cjs'/, `${rel} must read venues through lib/venues.cjs`);
  }
});

test('the shipped venues.json loads through the loader', () => {
  const list = V.loadList();
  assert.ok(list.length >= 10, `only ${list.length} venues`);
  assert.strictEqual(new Set(list.map((v) => v.id)).size, list.length);
});
