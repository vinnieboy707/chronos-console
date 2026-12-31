// PURPOSE: Backoff.test module or file in chronos-console.
'use strict';
// Change A of the daemon cuts: the retry loops back off instead of storming. Proves, on a fake clock: the backoff
// doubles from its base to its cap with bounded jitter and resets on success; the start-up loop still rotates to your
// next node on every failure (a dead node is skipped on the next try) and tries 9 times in its first hour instead of
// 60; the heartbeat writer reports every pass but calls only when its backoff allows; the chain re-initialisation runs
// 8 times in 200 failed scans instead of 66; a refused batch spends at most its split budget. Every stand-in has its
// real counterpart in this same file: the start-up loop against real local HTTP JSON-RPC nodes (one refuses always, one
// refuses then answers) over the real fetch and real timers; the heartbeat against a real local HTTP server answering
// as PostgREST does, over the real fetch, counted by the real call meter; the split budget against the repo's local EVM
// (EDR) with the real Multicall3 stand-in contracts. Nothing here reaches the internet.
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const fs = require('fs');
const path = require('path');
const BO = require('../lib/backoff.cjs');
const { startWithBackoff } = require('../lib/startup.cjs');
const B = require('../lib/beat.cjs');
const RM = require('../lib/remedy.cjs');
const CM = require('../lib/callmeter.cjs');

const T0 = Date.parse('2026-12-14T12:00:00.000Z');
const clock = (start = T0) => { const c = { t: start, now: () => c.t, go: (ms) => { c.t += ms; } }; return c; };
const listen = (handler) => new Promise((resolve) => { const s = http.createServer(handler); s.listen(0, '127.0.0.1', () => resolve({ s, url: `http://127.0.0.1:${s.address().port}` })); });
const close = (s) => new Promise((r) => s.close(() => r()));
const body = (req) => new Promise((r) => { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => r(b)); });

/** stand-in for a node with a per-call gas cap: an aggregate3 of more than `max` calls is refused, the rest reach the EVM */
function fakeCappedNode(inner, multicall, max) {
  const perCall = 448; // hex characters one balanceOf entry adds to aggregate3 calldata
  return { call: (tx) => (tx.to && tx.to.toLowerCase() === multicall.toLowerCase() && tx.data.length > 10 + 128 + max * perCall ? Promise.reject(new Error('out of gas: gas cap')) : inner.call(tx)), getCode: (a) => inner.getCode(a) };
}

test('the backoff doubles from its base to its cap, jitter stays inside its share, success resets it', () => {
  const mid = new BO.Backoff({ baseMs: 15000, maxMs: 900000, rng: () => 0.5 });
  assert.deepStrictEqual(Array.from({ length: 9 }, () => mid.next()), [15000, 30000, 60000, 120000, 240000, 480000, 900000, 900000, 900000], 'doubling, then the cap');
  mid.reset(); assert.strictEqual(mid.next(), 15000, 'a success starts again from the base');
  const lo = new BO.Backoff({ baseMs: 15000, maxMs: 900000, rng: () => 0 });
  const hi = new BO.Backoff({ baseMs: 15000, maxMs: 900000, rng: () => 0.999999 });
  lo.next(); hi.next(); // the first wait never drops below the base
  const l = lo.next(), h = hi.next();
  assert.ok(l >= 30000 * 0.8 && l < 30000 && h > 30000 && h <= 30000 * 1.2, `jitter inside ±20 % (${l}, ${h})`);
  for (let i = 0; i < 20; i++) assert.ok(hi.next() <= 900000, 'never above the cap, jitter included');
  const env = { CHRONOS_INIT_BACKOFF_SEC: '2', CHRONOS_INIT_BACKOFF_MAX_SEC: '10' };
  const fe = BO.fromEnv((k) => env[k], 'init', { rng: () => 0.5 });
  assert.deepStrictEqual([fe.baseMs, fe.maxMs], [2000, 10000], 'the settings are read in seconds');
  const bad = BO.fromEnv((k) => ({ CHRONOS_INIT_BACKOFF_SEC: 'x', CHRONOS_INIT_BACKOFF_MAX_SEC: '-1' })[k], 'init');
  assert.deepStrictEqual([bad.baseMs, bad.maxMs], [15000, 900000], 'an unreadable setting falls back to the default');
  assert.deepStrictEqual([BO.DEFAULTS.beat.baseSec, BO.DEFAULTS.beat.maxSec], [5, 120], 'the heartbeat backoff stays under the 5 min stale limit');
  assert.strictEqual(BO.say(150000), '2 min 30 s');
});

test('start-up: every failed try rotates to the next node and waits longer; 9 tries in the first hour instead of 60', async (t) => {
  const c = clock(); const nodes = ['ARB_RPC_URL', 'ARB_RPC_URL_2', 'ARB_RPC_URL_3']; let at = 0; const tried = []; const lines = [];
  const run = (backoff, untilMs) => startWithBackoff({
    init: async (cfg) => { tried.push({ node: cfg.key, t: c.t - T0 }); throw new Error('HTTP 429 exceeded maximum retry limit'); },
    cfg: () => ({ key: nodes[at] }), rotate: () => { at = (at + 1) % nodes.length; return nodes[at]; },
    backoff, wait: async (ms) => c.go(ms), stopped: () => c.t - T0 >= untilMs, log: (m) => lines.push(m),
  });
  const after = await run(new BO.Backoff({ baseMs: 15000, maxMs: 900000, rng: () => 0.5 }), 3600000);
  assert.strictEqual(after.tries, 9, '9 tries in the first hour');
  assert.deepStrictEqual(tried.slice(0, 4).map((x) => x.node), ['ARB_RPC_URL', 'ARB_RPC_URL_2', 'ARB_RPC_URL_3', 'ARB_RPC_URL'], 'a dead node is skipped on the next try, round-robin');
  assert.deepStrictEqual(tried.slice(0, 5).map((x) => x.t / 1000), [0, 15, 45, 105, 225], 'the waits double');
  assert.match(lines[0], /start-up: try 1 failed · next try in 15 s on ARB_RPC_URL_2 \(backoff 15 s doubling to 15 min, reset on success\)/, 'the next wait is logged');
  // before: the old loop waited a fixed 60 s (a backoff whose base is its cap)
  tried.length = 0; c.t = T0; at = 0;
  const before = await run(new BO.Backoff({ baseMs: 60000, maxMs: 60000, jitter: 0 }), 3600000);
  assert.strictEqual(before.tries, 60, 'the fixed minute tried 60 times');
  // steady state: one try per 15 min at the cap, against 60 an hour
  tried.length = 0; c.t = T0; at = 0;
  const day = await run(new BO.Backoff({ baseMs: 15000, maxMs: 900000, rng: () => 0.5 }), 24 * 3600000);
  t.diagnostic(`measured: start-up tries in the first hour ${before.tries} → ${after.tries}; in 24 h ${24 * 60} → ${day.tries}`);
  assert.ok(day.tries <= 105 && day.tries >= 95, `${day.tries} tries in a day instead of 1440`);
  // success resets: the loop returns the state and the next failure waits the base again
  let n = 0; const bo = new BO.Backoff({ baseMs: 1000, maxMs: 8000, rng: () => 0.5 });
  const ok = await startWithBackoff({ init: async () => { if (++n < 4) throw new Error('down'); return { markets: [] }; }, cfg: () => ({}), backoff: bo, wait: async (ms) => c.go(ms) });
  assert.deepStrictEqual([ok.tries, ok.waitedMs, bo.failures], [4, 7000, 0], 'three waits (1+2+4 s), then reset on success');
  // a stop during the wait ends the loop with no state, and telling you can fail without stopping the retry
  let stop = false;
  const stopped = await startWithBackoff({ init: async () => { throw new Error('down'); }, cfg: () => ({}), backoff: new BO.Backoff({ baseMs: 10 }), onFail: () => { throw new Error('notifier down'); }, wait: async () => { stop = true; }, stopped: () => stop });
  assert.deepStrictEqual([stopped.st, stopped.tries], [null, 1]);
});

test('start-up against real local JSON-RPC nodes over the real fetch: the refusing node is skipped, the waits grow, the answering node wins', async () => {
  const meter = CM.create({ dataDir: fs.mkdtempSync(path.join(require('os').tmpdir(), 'chronos-backoff-')), log: () => {} });
  let bAsked = 0;
  const rpc = (refuse) => async (req, res) => {
    const j = JSON.parse(await body(req)); meter.count('http://' + req.headers.host, { kind: 'rpc' });
    if (refuse()) { res.writeHead(429, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ jsonrpc: '2.0', id: j.id, error: { code: -32005, message: 'exceeded maximum retry limit' } })); }
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ jsonrpc: '2.0', id: j.id, result: j.method === 'eth_chainId' ? '0xa4b1' : '0x1f' }));
  };
  const A = await listen(rpc(() => true)); const Bn = await listen(rpc(() => ++bAsked <= 2));
  try {
    const nodes = [A.url, Bn.url]; let at = 0; const tried = []; const waits = [];
    // the probe a start-up makes first: the chain id over JSON-RPC, through the platform fetch
    const init = async (cfg) => {
      tried.push(cfg.url === A.url ? 'A' : 'B');
      const r = await fetch(cfg.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }) });
      const j = await r.json(); if (!r.ok || j.error) throw new Error(`HTTP ${r.status} ${j.error ? j.error.message : ''}`);
      if (BigInt(j.result) !== 42161n) throw new Error('not Arbitrum One');
      return { chainId: 42161, node: cfg.url };
    };
    const t0 = Date.now();
    const up = await startWithBackoff({ init, cfg: () => ({ url: nodes[at] }), rotate: () => { at = (at + 1) % 2; return at ? 'B' : 'A'; },
      backoff: new BO.Backoff({ baseMs: 20, maxMs: 200, jitter: 0 }), wait: (ms) => { waits.push(ms); return new Promise((r) => setTimeout(r, ms)); } });
    assert.strictEqual(up.st.node, Bn.url, 'the answering node wins');
    assert.deepStrictEqual(tried, ['A', 'B', 'A', 'B', 'A', 'B'], 'round-robin: the always-refusing node is never asked twice in a row');
    assert.deepStrictEqual(waits, [20, 40, 80, 160, 200], 'the real waits grow to the cap');
    assert.ok(Date.now() - t0 >= 500, 'the waits really passed');
    const hosts = meter.window(60).hosts;
    assert.strictEqual(hosts[new URL(A.url).host].posts, 3, 'the refusing node was asked 3 times, not once a pass');
    assert.strictEqual(hosts[new URL(Bn.url).host].posts, 3);
  } finally { await close(A.s); await close(Bn.s); }
});

test('heartbeat: a failed write backs off; every pass still reports; 5 posts in 2 failing minutes instead of 240, counted on a real local PostgREST', async (t) => {
  const meter = CM.create({ dataDir: fs.mkdtempSync(path.join(require('os').tmpdir(), 'chronos-beatbo-')), log: () => {} });
  let refuse = true; const rows = [];
  const srv = await listen(async (req, res) => {
    const b = await body(req);
    if (refuse) { res.writeHead(503); return res.end('{}'); }
    rows.push(JSON.parse(b)[0]); res.writeHead(201); res.end();
  });
  // the real fetch, counted by the real call meter (installOn wraps the fetch of the object it is given)
  const g = { fetch: globalThis.fetch }; CM.installOn(meter, { global: g });
  const env = { SUPABASE_URL: srv.url, SUPABASE_SECRET_KEY: 'sb_secret_test-key-not-real-000000' };
  const host = new URL(srv.url).host;
  try {
    const passes = async (beat, c, seconds) => { const out = []; for (let t = 0; t < seconds * 1000; t += 500) { out.push(await beat.write({ pass: out.length + 1, mode: 'SHADOW', lastBlock: 1, now: c.t })); c.go(500); } return out; };
    // before: every pass posts (backoff off)
    const c1 = clock();
    const old = await passes(B.createBeat({ get: (k) => env[k], service: 'chronos-engine@t', fetchImpl: g.fetch, backoff: false }), c1, 120);
    assert.strictEqual(meter.window(60).hosts[host].posts, 240, 'before: 240 failing posts in 2 minutes');
    assert.ok(old.every((r) => !r.ok && !r.skipped));
    // after: 0, 5, 15, 35, 75 s; the passes in between report the failure without calling
    const before = meter.window(60).hosts[host].posts; const c2 = clock();
    const beat = B.createBeat({ get: (k) => env[k], service: 'chronos-engine@t', fetchImpl: g.fetch, backoff: new BO.Backoff({ baseMs: 5000, maxMs: 120000, jitter: 0 }) });
    const res = await passes(beat, c2, 120);
    const posts = meter.window(60).hosts[host].posts - before;
    t.diagnostic(`measured: heartbeat posts in 2 failing minutes (one pass per 0.5 s) 240 → ${posts}`);
    assert.strictEqual(posts, 5, `after: ${posts} posts in 2 failing minutes`);
    assert.ok(res.every((r) => !r.ok), 'every pass reports the failure');
    assert.strictEqual(res.filter((r) => r.skipped).length, 235);
    assert.match(res[1].why, /backing off after 1 failed write\(s\) \(HTTP 503\); next try in 5 s/);
    assert.strictEqual(res[0].retryInMs, 5000, 'the failed call says when the next one is');
    // the project answers again: the next allowed pass writes, and the backoff resets
    refuse = false; c2.go(60000);
    const back = await beat.write({ pass: 999, mode: 'SHADOW', lastBlock: 7, now: c2.t });
    assert.strictEqual(back.ok, true); assert.strictEqual(rows.at(-1).detail.pass, 999);
    refuse = true; const again = await beat.write({ pass: 1000, now: c2.t + 500 });
    assert.strictEqual(again.retryInMs, 5000, 'after a success the next failure waits the base again');
    // no key at all: the signed queue is the route, never held back
    const q = []; const nokey = B.createBeat({ get: () => undefined, service: 's', sync: { enqueue: (t, r) => q.push(r) }, backoff: new BO.Backoff({ baseMs: 5000 }) });
    for (let i = 0; i < 3; i++) await nokey.write({ pass: i, now: T0 });
    assert.strictEqual(q.length, 3, 'no key: every pass queues on the signed route');
  } finally { await close(srv.s); }
});

test('re-initialisation backs off: 3, 6, 12, 24, 48, then every 48; 8 in 200 failed scans instead of 66', (t) => {
  const at = (o) => { const r = []; for (let n = 1; n <= 200; n++) if (RM.scanFailure(n, 20, o).reinit) r.push(n); return r; };
  assert.deepStrictEqual(at(), [3, 6, 12, 24, 48, 96, 144, 192]);
  let old = 0; for (let n = 1; n <= 200; n++) if (n === 3 || (n > 3 && (n - 3) % 3 === 0)) old++;
  assert.strictEqual(old, 66, 'before: every third failure');
  t.diagnostic(`measured: re-initialisations in 200 failed scans ${old} → ${at().length}`);
  assert.deepStrictEqual(at({ maxEvery: '12' }).slice(0, 6), [3, 6, 12, 24, 36, 48], 'CHRONOS_REINIT_MAX_EVERY caps the gap');
  assert.deepStrictEqual([RM.scanFailure(3, 20).nextReinit, RM.scanFailure(4, 20).nextReinit, RM.scanFailure(1, 20).reinit], [6, 6, false]);
  assert.strictEqual(RM.scanFailure(50, 20).interval, RM.SCAN.MAX_INTERVAL_S, 'the scan interval backoff is unchanged');
  const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'daemon.cjs'), 'utf8');
  assert.match(src, /RM\.scanFailure\(S\.consecutiveErrors, S\.baseInterval, \{ maxEvery: envGet\('CHRONOS_REINIT_MAX_EVERY'\) \}\)/, 'the engine passes its setting');
  assert.match(src, /require\('\.\/startup\.cjs'\)\.startWithBackoff\(/, 'the engine starts through the backoff loop');
});

test('a refused batch spends at most its split budget, on the local EVM: 400 calls refused at every size cost 33 requests, not 400+', async (t) => {
  const solc = require('solc'); const evm = require('./evm.cjs'); const { ethers } = require('ethers'); const { Batcher } = require('../lib/batch.cjs');
  const src = fs.readFileSync(path.join(__dirname, 'mocks', 'ChainMocks.sol'), 'utf8');
  const out = JSON.parse(solc.compile(JSON.stringify({ language: 'Solidity', sources: { 'M.sol': { content: src } }, settings: { evmVersion: 'paris', outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } } } }))).contracts['M.sol'];
  const eth = evm.provider({ logging: { quiet: true }, chain: { chainId: 42161, hardfork: 'shanghai' }, wallet: { deterministic: true, totalAccounts: 2 } });
  const meter = CM.create({ dataDir: fs.mkdtempSync(path.join(require('os').tmpdir(), 'chronos-split-')), log: () => {} });
  // every eth_call the EVM answers is counted: that is what a node bills
  const counted = { request: (a) => { if (a.method === 'eth_call') meter.count('edr.local', { kind: 'rpc' }); return eth.request(a); } };
  const bp = new ethers.BrowserProvider(counted); const signer = await bp.getSigner(0);
  const dep = async (n, ...a) => { const k = await new ethers.ContractFactory(out[n].abi, '0x' + out[n].evm.bytecode.object, signer).deploy(...a); await k.waitForDeployment(); return k.getAddress(); };
  const token = await dep('MockERC20', 'USDC', 6), mc = await dep('MockMulticall3'), broken = await dep('BrokenMulticall');
  const block = (await bp.getBlock('latest')).number; // fresh: ethers caches getBlockNumber briefly
  const data = new ethers.Interface(['function balanceOf(address) view returns (uint256)']).encodeFunctionData('balanceOf', [await signer.getAddress()]);
  const calls = () => meter.window(60).hosts['edr.local'] ? meter.window(60).hosts['edr.local'].calls : 0;
  const run = async (o) => { const s = { batches: 0, calls: 0, fallbacks: 0, rpc: 0 }; const b = new Batcher(bp, { blockTag: block, stats: s, size: 400, ...o }); const c0 = calls(); const r = await Promise.all(Array.from({ length: 400 }, () => b.call(token, data))); return { r, s, n: calls() - c0 }; };
  const before = await run({ address: broken, splitMax: Infinity });
  const after = await run({ address: broken });
  t.diagnostic(`measured: eth_calls for one refused 400-call batch ${before.n} → ${after.n}`);
  assert.ok(before.n >= 400, `before: a node refusing every size was asked ${before.n} times for one batch`);
  assert.ok(after.n <= 1 + 32 && after.n === after.s.rpc, `after: ${after.n} requests (one batch and a budget of 32)`);
  assert.ok(after.r.every((x) => x.ok === false && x.data === '0x'), 'what the budget could not reach is a failure, never a number');
  assert.strictEqual(after.s.unanswered, 400);
  // a node that refuses only big batches (its gas cap): halving within the budget still answers every call
  const good = await run({ address: mc });
assert.ok(good.r.every((x) => x.ok), 'a working Multicall3 answers every call'); assert.strictEqual(good.n, 1, 'in one request');
  const s5 = { batches: 0, calls: 0, fallbacks: 0, rpc: 0 }; const b5 = new Batcher(fakeCappedNode(bp, mc, 120), { blockTag: block, stats: s5, size: 400, address: mc });
  const r5 = await Promise.all(Array.from({ length: 400 }, () => b5.call(token, data)));
  assert.ok(r5.every((x) => x.ok), 'every call answered by the halves');
  assert.ok(s5.rpc <= 1 + 32 && !s5.unanswered, `${s5.rpc} requests`);
  assert.ok(b5.size < 400, 'the next scan starts with a smaller batch: the fallback is gradual');
});
