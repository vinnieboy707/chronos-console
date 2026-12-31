// PURPOSE: Daycap.test module or file in chronos-console.
'use strict';
// The per-host daily call cap (lib/daycap.cjs): count, refusal, UTC rollover and the setting, on a fake clock; then the
// same cap in front of a real local HTTP server over real fetch, so the stand-in clock is not the only proof; then a live
// read of the real host, which runs only when its key is present and says why when it does not.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const D = require('../lib/daycap.cjs');
const { Etherscan } = require('../lib/etherscan.cjs');
const { Blockscout } = require('../lib/blockscout.cjs');
const { EtherscanV2 } = require('../lib/liquidations.cjs');
const { HEADROOM } = require('../lib/providers.cjs');

const T0 = Date.UTC(2026, 11, 14, 12, 0, 0);
const quiet = () => ({ lines: [], notes: [] });
// a cap built for a test: memory only (file null), a settable clock, and the log and record captured instead of written
function capFor({ table = null, env = {}, file = null, clock = { t: T0 }, sink = quiet() } = {}) {
  const c = new D.DayCap({ file, now: () => clock.t, get: (k) => env[k], log: (m) => sink.lines.push(m), note: (ev) => sink.notes.push(ev), ...(table ? { table } : {}) });
  return { c, clock, sink };
}
const row = (cap, env = 'TEST_DAY_CAP') => ({ published: null, cap, env, read: (get) => get(env), source: 'test', judgment: 'test' });

test('the defaults are the published daily figures this repository records, times the node-plan headroom', () => {
  assert.strictEqual(D.TABLE['api.etherscan.io'].published, 100000);
  assert.strictEqual(D.TABLE['api.etherscan.io'].cap, Math.floor(100000 * HEADROOM));
  assert.strictEqual(D.TABLE['api.etherscan.io'].judgment, null, 'the Etherscan figure is published, not chosen');
  assert.strictEqual(D.TABLE['api.blockscout.com'].cap, Math.floor(100000 * HEADROOM));
  // the figures are read from where the repository records them, so the table cannot drift from its own source
  const es = fs.readFileSync(path.join(__dirname, '..', 'lib', 'etherscan.cjs'), 'utf8');
  const bs = fs.readFileSync(path.join(__dirname, '..', 'lib', 'blockscout.cjs'), 'utf8');
  assert.match(es, /100k\/day/);
  assert.match(bs, /100k credits\/day/);
  // a number nobody published is marked as a choice, every time
  for (const [k, r] of Object.entries(D.TABLE)) if (r.published === null) assert.ok(r.judgment && r.judgment.length > 20, `${k}: an unpublished cap must say it is a judgment`);
  const { c } = capFor();
  assert.strictEqual(c.limitFor('https://api.etherscan.io/v2/api').cap, 80000);
  assert.strictEqual(c.limitFor('https://arbitrum.blockscout.com/api/v2/blocks').key, 'blockscout.com');
  assert.strictEqual(c.limitFor('https://api.blockscout.com/42161/api/v2/blocks').key, 'api.blockscout.com', 'the exact host wins over the suffix');
  assert.strictEqual(c.limitFor('https://my-node.example/api/v2/blocks'), null, 'a host with no published allowance is not capped');
  assert.strictEqual(c.take('https://my-node.example/x'), null);
});

test('calls are counted up to the cap; the next one is refused with a named reason and is not counted as made', () => {
  const { c, sink } = capFor({ table: { 'h.test': row(3) } });
  for (let i = 1; i <= 3; i++) assert.deepStrictEqual(c.take('https://h.test/a'), { host: 'h.test', used: i, cap: 3, left: 3 - i });
  let err = null;
  try { c.take('https://h.test/a'); } catch (e) { err = e; }
  assert.ok(err instanceof D.DayCapError, 'the fourth call is refused');
  assert.strictEqual(err.code, 'DAY_CAP');
  assert.strictEqual(err.retry, false, 'the refusal says it must not be retried');
  assert.match(err.message, /h\.test day cap: 3 of 3 calls used on 2026-12-14 \(UTC\)/);
  assert.match(err.message, /until 00:00 UTC/);
  assert.match(err.message, /TEST_DAY_CAP/);
  assert.throws(() => c.take('https://h.test/b'), /day cap/);
  const s = c.status().find((r) => r.host === 'h.test');
  assert.strictEqual(s.used, 3, 'refused calls are not counted as made');
  assert.strictEqual(s.refused, 2);
  // said once a day per host, in the log and in the telemetry record, however many calls are refused
  assert.strictEqual(sink.lines.length, 1);
  assert.match(sink.lines[0], /h\.test day cap/);
  assert.strictEqual(sink.notes.length, 1);
  assert.strictEqual(sink.notes[0].kind, 'error');
  assert.strictEqual(sink.notes[0].host, 'h.test');
});

test('the cap is per host: one host at its cap does not stop another', () => {
  const { c } = capFor({ table: { 'blockscout.com': row(1) } });
  c.take('https://arbitrum.blockscout.com/api/v2/blocks');
  assert.throws(() => c.take('https://arbitrum.blockscout.com/api/v2/blocks'), D.DayCapError);
  assert.strictEqual(c.take('https://base.blockscout.com/api/v2/blocks').used, 1, 'base keeps its own count under the same row');
});

test('the refusal lasts until 00:00 UTC and not a millisecond longer', () => {
  const clock = { t: Date.UTC(2026, 11, 14, 23, 59, 59, 0) };
  const { c, sink } = capFor({ table: { 'h.test': row(2) }, clock });
  c.take('https://h.test/'); c.take('https://h.test/');
  assert.throws(() => c.take('https://h.test/'), /2026-12-14/);
  clock.t = Date.UTC(2026, 11, 14, 23, 59, 59, 999);
  assert.throws(() => c.take('https://h.test/'), D.DayCapError, 'still the same UTC day');
  clock.t = Date.UTC(2026, 11, 15, 0, 0, 0, 0);
  assert.deepStrictEqual(c.take('https://h.test/'), { host: 'h.test', used: 1, cap: 2, left: 1 });
  assert.strictEqual(c.status().find((r) => r.host === 'h.test').day, '2026-12-15');
  c.take('https://h.test/');
  assert.throws(() => c.take('https://h.test/'), /2026-12-15/);
  assert.strictEqual(sink.lines.length, 2, 'said once on each day it was reached');
});

test('the setting overrides the cap; 0 refuses every call; a value that is not a whole number leaves the default and says so', () => {
  const env = {};
  const { c } = capFor({ env });
  env.CHRONOS_ETHERSCAN_DAY_CAP = '2';
  assert.strictEqual(c.limitFor('api.etherscan.io').cap, 2);
  assert.strictEqual(c.limitFor('api.etherscan.io').from, 'env');
  c.take('https://api.etherscan.io/v2/api'); c.take('https://api.etherscan.io/v2/api');
  assert.throws(() => c.take('https://api.etherscan.io/v2/api'), /CHRONOS_ETHERSCAN_DAY_CAP/);
  env.CHRONOS_BLOCKSCOUT_INSTANCE_DAY_CAP = '0';
  assert.throws(() => c.take('https://arbitrum.blockscout.com/api/v2/blocks'), /0 of 0 calls/);
  env.CHRONOS_BLOCKSCOUT_DAY_CAP = 'lots';
  const l = c.limitFor('api.blockscout.com');
  assert.strictEqual(l.cap, 80000);
  assert.strictEqual(l.from, 'default');
  assert.match(l.why, /not a whole number/);
  env.CHRONOS_BLOCKSCOUT_DAY_CAP = ' 5 ';
  assert.strictEqual(c.limitFor('api.blockscout.com').cap, 5, 'surrounding spaces are not a different number');
});

test('two processes on one file share the day: the second sees what the first spent', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-daycap-'));
  const file = path.join(dir, 'live', 'daycap.json');
  const table = { 'h.test': row(3) };
  const a = capFor({ table, file }).c;
  const b = capFor({ table, file }).c;
  a.take('https://h.test/'); a.take('https://h.test/');
  assert.strictEqual(b.take('https://h.test/').used, 3);
  assert.throws(() => a.take('https://h.test/'), D.DayCapError, 'the first process sees the second one\'s call');
  const st = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.strictEqual(st.day, '2026-12-14');
  assert.strictEqual(st.hosts['h.test'].used, 3);
  if (process.platform !== 'win32') assert.strictEqual(fs.statSync(file).mode & 0o777, 0o600, 'the count file is private');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a count file that cannot be written leaves the cap in force in memory and says why', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-daycap-'));
  const blocker = path.join(dir, 'not-a-dir');
  fs.writeFileSync(blocker, 'x');
  const { c } = capFor({ table: { 'h.test': row(1) }, file: path.join(blocker, 'daycap.json') });
  c.take('https://h.test/');
  assert.throws(() => c.take('https://h.test/'), D.DayCapError);
  assert.match(c.status().find((r) => r.host === 'h.test').ioError, /cannot (read|write) .*daycap\.json/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('every Etherscan and Blockscout client counts before it calls, and makes no call once refused', async () => {
  let calls = 0;
  const fetchImpl = async (u) => { calls += 1; return { ok: true, status: 200, json: async () => (String(u).includes('blockscout') ? { items: [{ height: 9 }] } : { result: '0x10', status: '1' }) }; };
  const env = { CHRONOS_ETHERSCAN_DAY_CAP: '1', CHRONOS_BLOCKSCOUT_INSTANCE_DAY_CAP: '1' };
  const { c } = capFor({ env });
  const es = new Etherscan('K', { fetchImpl, cap: c, pacer: { pace: async () => {} } });
  assert.strictEqual(await es.head(), 16);
  await assert.rejects(es.head(), (e) => e.code === 'DAY_CAP');
  assert.strictEqual(calls, 1, 'the refused Etherscan call never reached fetch');
  // the liquidation reader is a second Etherscan client; it counts against the same host
  const v2 = new EtherscanV2('K', 42161, { fetchImpl, cap: c, gapMs: 0 });
  await assert.rejects(v2.head(), (e) => e.code === 'DAY_CAP');
  assert.strictEqual(calls, 1);
  const bs = new Blockscout('https://arbitrum.blockscout.com', { fetchImpl, cap: c, pacer: { pace: async () => {} } });
  assert.strictEqual(await bs.head(), 9);
  await assert.rejects(bs.head(), (e) => e.code === 'DAY_CAP');
  assert.strictEqual(calls, 2);
});

// ---- the real counterpart: a real HTTP server on this machine, reached over the real fetch
function serve(handler) {
  return new Promise((resolve) => {
    const hits = [];
    const srv = http.createServer((req, res) => { hits.push(req.url); handler(req, res); });
    srv.listen(0, '127.0.0.1', () => resolve({ srv, hits, base: `http://127.0.0.1:${srv.address().port}` }));
  });
}
const json = (res, body) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };

test('real HTTP: the cap stops calls to a real server at the cap and the server sees exactly that many', async () => {
  const { srv, hits, base } = await serve((req, res) => json(res, { items: [{ height: 123 }] }));
  try {
    const { c, sink } = capFor({ table: { '127.0.0.1': row(2) } });
    const bs = new Blockscout(base, { cap: c, pacer: { pace: async () => {} } }); // the global fetch, a real socket
    assert.strictEqual(await bs.head(), 123);
    assert.strictEqual(await bs.head(), 123);
    await assert.rejects(bs.head(), (e) => e instanceof D.DayCapError && e.host === '127.0.0.1');
    await assert.rejects(bs.head(), (e) => e.code === 'DAY_CAP');
    assert.strictEqual(hits.length, 2, 'the server answered two calls and never saw the refused ones');
    assert.strictEqual(sink.lines.length, 1);
  } finally { srv.close(); }
});

test('real HTTP: Etherscan, pointed at a real local server, is counted under api.etherscan.io', async () => {
  const { srv, hits, base } = await serve((req, res) => json(res, { jsonrpc: '2.0', id: 1, result: '0x2a' }));
  try {
    const { c } = capFor({ env: { CHRONOS_ETHERSCAN_DAY_CAP: '2' } });
    // the real fetch, sent to the local server instead of the provider; the url the client builds is unchanged
    const fetchImpl = (u, o) => fetch(String(u).replace('https://api.etherscan.io', base), o);
    const es = new Etherscan('K', { fetchImpl, cap: c, pacer: { pace: async () => {} } });
    assert.strictEqual(await es.head(), 42);
    assert.strictEqual(await es.isContract('0x31837899Aa8e17a5EF802A17e86149216545D076'), true);
    await assert.rejects(es.head(), /api\.etherscan\.io day cap: 2 of 2/);
    assert.strictEqual(hits.length, 2);
    assert.match(hits[0], /^\/v2\/api\?chainid=42161&module=proxy&action=eth_blockNumber/);
    assert.strictEqual(c.status().find((r) => r.host === 'api.etherscan.io').used, 2);
  } finally { srv.close(); }
});

// ---- the live counterpart: the real provider, only with the real key
const ES_KEY = String(process.env.ETHERSCAN_API_KEY || '').trim();
test('live: one Etherscan V2 read on Arbitrum One is counted once by the cap', { skip: ES_KEY ? false : 'ETHERSCAN_API_KEY is not set in this shell: the live Etherscan read needs the real key, so it is not run (set it to run this test)' }, async () => {
  const { c } = capFor();
  const head = await new Etherscan(ES_KEY, { cap: c, timeoutMs: 15000 }).head();
  assert.ok(Number.isInteger(head) && head > 1e8, `Arbitrum One head from Etherscan: ${head}`);
  assert.strictEqual(c.status().find((r) => r.host === 'api.etherscan.io').used, 1);
});

const LIVE_BS = String(process.env.CHRONOS_LIVE_BLOCKSCOUT || '').trim();
test('live: one Blockscout read is counted once by the cap', { skip: LIVE_BS ? false : 'CHRONOS_LIVE_BLOCKSCOUT is not set: the keyless instance answers non-browser clients with a Cloudflare 403 and the keyed API needs a key (lib/blockscout.cjs, measured 2026-12-05), so the live read runs only when you point it at a base that answers (set it to that base url)' }, async () => {
  const { c } = capFor();
  const base = /^https?:\/\//.test(LIVE_BS) ? LIVE_BS.replace(/\/+$/, '') : 'https://arbitrum.blockscout.com';
  const head = await new Blockscout(base, { cap: c, timeoutMs: 15000 }).head();
  assert.ok(Number.isInteger(head) && head > 0, `head from ${base}: ${head}`);
  const host = new URL(base).hostname;
  const s = c.status().find((r) => r.host === host);
  assert.ok(!c.limitFor(base) || (s && s.used === 1), 'a capped live host is counted once');
});
