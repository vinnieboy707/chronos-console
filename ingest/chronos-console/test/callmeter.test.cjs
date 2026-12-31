// PURPOSE: Callmeter.test module or file in chronos-console.
'use strict';
// The call meter's proof: it counts by host and stores nothing else (a URL with ?apikey=... never reaches calls.json or
// the telemetry record), its windows roll on the clock, installing the fetch counter twice wraps fetch once, and it
// never throws into a caller. Every stand-in here has its real counterpart in the same file: the fake clock and fake
// fetch against a real fetch to a real local HTTP server and the real process-wide install, and the counted JSON-RPC
// provider against the repo's local EVM (EDR) over real HTTP and, when ARB_RPC_URL is set, Arbitrum One itself.
const os = require('os');
const fs = require('fs');
const http = require('http');
const path = require('path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-callmeter-'));
process.env.CHRONOS_DATA_DIR = dir;
const test = require('node:test');
const assert = require('node:assert');
const CM = require('../lib/callmeter.cjs');
const T = require('../lib/telemetry.cjs');

const SECRET = 'k3y' + 'Zq9'.repeat(8);
const MIN = 60 * 1000;
const T0 = Date.parse('2026-12-14T00:00:30.000Z');
const clock = (start = T0) => { const c = { t: start, now: () => c.t, go: (ms) => { c.t += ms; } }; return c; };
const sub = (name) => { const d = fs.mkdtempSync(path.join(dir, name + '-')); return d; };
const readAll = (d) => fs.readdirSync(d, { recursive: true }).map((f) => path.join(d, String(f))).filter((f) => fs.statSync(f).isFile()).map((f) => fs.readFileSync(f, 'utf8')).join('\n');

/** stand-in for globalThis.fetch: answers 200 with the URL it was asked for, without leaving the process */
function fakeFetchCounter(input) { return Promise.resolve({ status: 200, asked: String(input && input.url ? input.url : input) }); }

test('hostOf keeps the host and nothing else: no scheme, user, path, query, fragment or token-shaped label', () => {
  assert.equal(CM.hostOf(`https://arb-mainnet.g.alchemy.com/v2/${SECRET}?apikey=${SECRET}#x`), 'arb-mainnet.g.alchemy.com');
  assert.equal(CM.hostOf(`https://user:${SECRET}@api.etherscan.io/api?module=proxy&apikey=${SECRET}`), 'api.etherscan.io');
  assert.equal(CM.hostOf(new URL('https://ABC.supabase.co/rest/v1/heartbeats')), 'abc.supabase.co');
  assert.equal(CM.hostOf({ url: 'https://openrouter.ai/api/v1/chat/completions' }), 'openrouter.ai');
  assert.equal(CM.hostOf('http://127.0.0.1:8545'), '127.0.0.1:8545');
  assert.equal(CM.hostOf('api.resend.com'), 'api.resend.com');
  assert.equal(CM.hostOf(`https://a1b2c3d4e5f6a7b8c9d0e1f2a3b4.arbitrum.example/rpc`), '*.arbitrum.example', 'a token-shaped subdomain is masked');
  for (const bad of ['', null, undefined, '/relative/path?apikey=x', 'not a host at all', `?apikey=${SECRET}`]) assert.equal(CM.hostOf(bad), 'unknown', String(bad));
});

test('the windows roll on the clock: last hour and last 24 h, with the minutes each actually covers', () => {
  const c = clock();
  const m = CM.create({ now: c.now, dataDir: sub('win'), log: () => {} });
  m.count('https://rpc.example/a', { posts: 1, calls: 5, kind: 'rpc' });
  assert.deepStrictEqual(m.window(60).hosts['rpc.example'], { posts: 1, calls: 5, credits: 0 });
  assert.equal(m.window(60).coveredMin, 1);
  c.go(30 * MIN); m.count('https://rpc.example/b', { posts: 1, calls: 1, kind: 'rpc' });
  assert.equal(m.window(60).hosts['rpc.example'].calls, 6);
  c.go(31 * MIN); // 61 minutes after the first post: it left the hour, it is still in the day
  assert.equal(m.window(60).hosts['rpc.example'].calls, 1);
  assert.equal(m.window(1440).hosts['rpc.example'].calls, 6);
  assert.equal(m.window(60).coveredMin, 60);
  assert.equal(m.window(1440).coveredMin, 62);
  c.go(24 * 60 * MIN); m.count('https://other.example', {});
  const day = m.window(1440).hosts;
  assert.equal(day['rpc.example'], undefined, 'a post older than 24 h is gone');
  assert.deepStrictEqual(day['other.example'], { posts: 1, calls: 1, credits: 0 });
  assert.equal(m.window(1440).coveredMin, 1440);
});

test('calls.json holds hosts only, is written atomically at 0600, and keeps one record per process', () => {
  const d = sub('file'); const c = clock();
  const a = CM.create({ now: c.now, dataDir: d, name: 'engine', log: () => {} });
  const b = CM.create({ now: c.now, dataDir: d, name: 'console', log: () => {} });
  a.count(`https://api.etherscan.io/v2/api?chainid=42161&apikey=${SECRET}`, { kind: 'fetch' });
  a.count(`https://arb.example/v3/${SECRET}`, { posts: 1, calls: 3, credits: 240, kind: 'rpc' });
  b.count(`https://api.etherscan.io/v2/api?apikey=${SECRET}`, { kind: 'fetch' });
  assert.equal(a.flush(), true); assert.equal(b.flush(), true);
  const f = CM.file({ dataDir: d });
  const raw = fs.readFileSync(f, 'utf8');
  assert.ok(!raw.includes(SECRET) && !raw.includes('apikey') && !raw.includes('/v2/') && !raw.includes('?'), 'no path, query or key in calls.json');
  assert.equal(fs.statSync(f).mode & 0o777, 0o600);
  assert.deepStrictEqual(fs.readdirSync(path.dirname(f)).filter((x) => x.endsWith('.tmp')), [], 'no temporary file is left behind');
  const r = CM.read({ dataDir: d, nowMs: c.t });
  assert.deepStrictEqual(r.processes.map((p) => p.name).sort(), ['console', 'engine']);
  const es = r.hosts.find((h) => h.host === 'api.etherscan.io');
  assert.deepStrictEqual(es.lastHour, { posts: 2, calls: 2, credits: 0 }, 'the two processes add up per host');
  assert.deepStrictEqual(r.hosts.find((h) => h.host === 'arb.example').last24h, { posts: 1, calls: 3, credits: 240 });
  assert.deepStrictEqual(CM.read({ dataDir: sub('none') }).missing, true, 'a missing record is said, not invented');
});

test('one telemetry gauge per host per hour, through the real telemetry record, with no URL in it', () => {
  const d = sub('gauge'); const c = clock();
  const m = CM.create({ now: c.now, dataDir: d, name: 'engine', log: () => {} });
  c.go(1 * MIN);
  m.count(`https://abc.supabase.co/rest/v1/heartbeats?apikey=${SECRET}`, { kind: 'fetch' });
  m.count(`https://arb.example/${SECRET}`, { posts: 1, calls: 20, kind: 'rpc' });
  assert.equal(m.tick().gauges, 0, 'no gauge before an hour has passed');
  c.go(58 * MIN); m.count('https://abc.supabase.co/rest/v1/x', {});
  c.go(1 * MIN);
  assert.equal(m.tick().gauges, 2, 'one gauge per host once the hour is up');
  assert.equal(m.tick().gauges, 0, 'and not again in the same hour');
  const ev = T.read({ dataDir: d }).events.filter((e) => e.kind === 'gauge');
  assert.deepStrictEqual(ev.map((e) => [e.host, e.calls]).sort(), [['abc.supabase.co', 2], ['arb.example', 20]]);
  assert.ok(ev.every((e) => /call meter: \d+ post\(s\), \d+ call\(s\) in the last hour from engine/.test(e.note)));
  assert.ok(!readAll(d).includes(SECRET) && !readAll(d).includes('apikey'), 'no key anywhere in the data directory');
});

test('installing the fetch counter twice wraps fetch once, and a second copy of the module sees the mark', async () => {
  const g = { fetch: fakeFetchCounter };
  const m = CM.create({ now: clock().now, dataDir: sub('inst'), log: () => {} });
  assert.equal(CM.installOn(m, { global: g }), true);
  const first = g.fetch;
  assert.equal(CM.installOn(m, { global: g }), false);
  assert.equal(g.fetch, first, 'the second install left the wrapper alone');
  assert.equal(g.fetch.original, fakeFetchCounter);
  const key = require.resolve('../lib/callmeter.cjs'); const kept = require.cache[key];
  delete require.cache[key];
  const CM2 = require('../lib/callmeter.cjs');
  require.cache[key] = kept; // every later require sees the copy this file counts with
  assert.notEqual(CM2, CM);
  assert.equal(CM2.installOn(CM2.create({ log: () => {} }), { global: g }), false, 'a fresh copy of the module does not wrap again');
  const out = await g.fetch(`https://api.resend.com/emails?apikey=${SECRET}`, { method: 'POST' });
  assert.equal(out.asked, `https://api.resend.com/emails?apikey=${SECRET}`, 'the request goes through unchanged');
  await g.fetch(new URL('https://api.resend.com/domains'));
  assert.deepStrictEqual(m.totals(), { 'api.resend.com': { posts: 2, calls: 2, credits: 0 } }, 'counted once per request');
  assert.equal(CM.installOn(m, { global: {} }), false, 'no fetch: nothing to wrap, nothing thrown');
});

test('the meter never throws into its caller: a bad host, a broken clock, an unwritable file, a failing telemetry', async () => {
  const lines = [];
  const log = (l) => lines.push(l);
  const evil = { get href() { throw new Error('boom'); } };
  const m = CM.create({ now: clock().now, dataDir: sub('safe'), log });
  assert.equal(m.count(evil, {}), false);
  assert.equal(m.count(evil, {}), false);
  assert.equal(lines.length, 1, 'a repeated failure is logged once');
  assert.match(lines[0], /callmeter: count failed/);
  assert.equal(m.failures.count, 2);
  let stopped = false;
  const broken = CM.create({ now: () => { if (stopped) throw new Error('clock'); return T0; }, log: () => {} });
  stopped = true;
  assert.doesNotThrow(() => broken.count('https://a.example', {}));
  // a data directory that is a file: the write fails, is logged once, and is not fatal
  const asFile = path.join(sub('ro'), 'plainfile'); fs.writeFileSync(asFile, 'x');
  const w = []; const mw = CM.create({ now: clock().now, dataDir: asFile, log: (l) => w.push(l) });
  mw.count('https://a.example', {});
  assert.equal(mw.flush(), false); assert.equal(mw.flush(), false);
  assert.equal(w.length, 1); assert.equal(mw.failures.write, 2);
  const c = clock(); const tw = [];
  const mt = CM.create({ now: c.now, dataDir: sub('tel'), log: (l) => tw.push(l), telemetry: { note() { throw new Error('telemetry down'); } } });
  c.go(30 * MIN); mt.count('https://a.example', {}); c.go(31 * MIN);
  assert.deepStrictEqual(mt.tick(), { wrote: true, gauges: 0 });
  assert.equal(tw.length, 1); assert.match(tw[0], /telemetry gauge failed/);
  // the wrapped fetch passes the original's rejection through unchanged
  const g = { fetch: () => Promise.reject(new Error('ECONNREFUSED')) };
  CM.installOn(m, { global: g });
  await assert.rejects(() => g.fetch('https://down.example/x'), /ECONNREFUSED/);
});

// ---- real counterparts -------------------------------------------------------------------------------------------

test('REAL: the process-wide install counts real fetch requests to a real HTTP server by host, path and key dropped', async () => {
  const seen = [];
  const srv = http.createServer((req, res) => { seen.push(req.url); res.end('ok'); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const host = `127.0.0.1:${srv.address().port}`;
  const realFetch = globalThis.fetch;
  try {
    assert.equal(CM.install({ name: 'engine' }), true, 'the first install wraps the real globalThis.fetch');
    assert.equal(CM.meter.name, 'engine');
    assert.equal(CM.install({}), false, 'the second install is a no-op');
    assert.equal(globalThis.fetch.original, realFetch);
    const before = (CM.totals()[host] || { posts: 0 }).posts;
    for (const p of ['/rest/v1/heartbeats', `/v2/api?apikey=${SECRET}`, '/functions/v1/ingest']) {
      const r = await globalThis.fetch(`http://${host}${p}`, { method: 'POST', body: '{}' });
      assert.equal(await r.text(), 'ok');
    }
    assert.equal(seen.length, 3, 'the server really answered three requests');
    assert.equal(CM.totals()[host].posts - before, 3);
    assert.equal(CM.flush(), true);
    const raw = fs.readFileSync(CM.file({ dataDir: dir }), 'utf8');
    assert.ok(JSON.parse(raw).processes.engine, 'the record is filed under the process name');
    assert.ok(raw.includes(host) && !raw.includes(SECRET) && !raw.includes('/rest/v1'), 'host stored, path and key not');
  } finally {
    globalThis.fetch = realFetch;
    CM.meter.stop();
    await new Promise((r) => srv.close(r));
  }
});

test('REAL: chain.cjs connect()/meter() against the local EVM over HTTP counts every post and every call, a batch included', async () => {
  const evm = require('./evm.cjs');
  const C = require('../lib/chain.cjs');
  const s = evm.server({ logging: { quiet: true }, chain: { chainId: 42161, hardfork: 'shanghai' }, wallet: { deterministic: true, totalAccounts: 1 } });
  await s.listen(0);
  const port = s.address().port;
  const host = `127.0.0.1:${port}`;
  const realFetch = globalThis.fetch;
  CM.install({}); // the fetch counter is on, as in the engine: an RPC post must still be counted exactly once
  try {
    const p = await C.connect({ rpcUrl: `http://127.0.0.1:${port}/?apikey=${SECRET}` });
    const cm0 = { ...CM.totals()[host] }; const pm0 = { ...p.meter };
    assert.ok(cm0.posts >= 1 && pm0.posts >= 1, 'connect() itself was counted (eth_chainId)');
    assert.equal(cm0.posts, pm0.posts); assert.equal(cm0.calls, pm0.calls);
    await p.getBlockNumber();
    const [a, b, c2, d] = await Promise.all([p.send('eth_blockNumber', []), p.send('eth_gasPrice', []), p.send('eth_chainId', []), p.send('net_version', [])]);
    assert.ok(a && b && c2 && d, 'the node answered every call');
    const cm = CM.totals()[host]; const pm = p.meter;
    assert.equal(cm.posts, pm.posts, 'call meter posts equal provider.meter posts: counted once, fetch counter included');
    assert.equal(cm.calls, pm.calls, 'call meter calls equal provider.meter calls');
    assert.ok(pm.calls - pm0.calls > pm.posts - pm0.posts, `a JSON-RPC batch went out: ${pm.calls - pm0.calls} calls in ${pm.posts - pm0.posts} posts`);
    assert.equal(pm.credits, 0, 'credits are Infura-only, as before');
    assert.ok(!Object.keys(CM.totals()).some((h) => h.includes(SECRET)), 'the RPC URL\'s query never became a host');
    p.destroy();
  } finally {
    globalThis.fetch = realFetch;
    CM.meter.stop();
    await s.close();
  }
});

test('REAL: one eth_blockNumber on Arbitrum One through meter() is counted by host', { skip: process.env.ARB_RPC_URL ? false : 'ARB_RPC_URL is not set in this environment: the live Arbitrum read cannot run here (it runs wherever the engine has its node)' }, async () => {
  const C = require('../lib/chain.cjs');
  const url = process.env.ARB_RPC_URL;
  const host = CM.hostOf(url);
  const before = { ...(CM.totals()[host] || { posts: 0, calls: 0 }) };
  const p = await C.connect({ rpcUrl: url });
  try {
    const n = await p.send('eth_blockNumber', []);
    assert.ok(BigInt(n) > 0n, 'Arbitrum One answered a block number');
    const after = CM.totals()[host];
    assert.ok(after.posts - before.posts >= 2, 'chain id at connect and the block number were both counted');
    assert.equal(after.posts - before.posts, p.meter.posts);
    assert.ok(!host.includes('/') && !host.includes('?'), 'the stored host carries no path or query');
  } finally { p.destroy(); }
});
