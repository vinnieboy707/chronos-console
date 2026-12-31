// PURPOSE: Blockfeed resilience.test module or file in chronos-console.
'use strict';
// Block feed resilience, with no network: an injected connect() hands the feed a fake provider (an EventEmitter) whose
// on()/off() can reject the way ethers v6 does when a socket dies mid-subscribe, and which can go silent while it stays
// "connected". The real counterparts of this fake are test/blockfeed.test.cjs and test/seqheads.test.cjs, which run the
// same class against a real websocket node (the repo's local EVM) and a real sequencer feed; run all three.
//
// Proves: (1) a rejected on()/off() never becomes an unhandled rejection and goes to the retry path; (2) a connection
// carrying newHeads that stops announcing blocks is noticed and reconnected, and one that stays silent across
// reconnects waits twice as long each time (so a dead-quiet node does not cost a reconnect every staleMs); (3) while
// newHeads is off because the sequencer feed gives the block number, silence never counts; (4) blocks are never
// announced twice or backwards.
// Control tests run the same checks against an older checkout's file and show it fails them, so these tests catch the
// bug. They run only when CHRONOS_CONTROL_CHECKOUT names that checkout (its ingest/chronos-console folder, or a folder
// holding lib/blockfeed.cjs, such as a 2.9.19 tree); otherwise they skip.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const fs = require('fs');
const cp = require('child_process');

const LIB = path.join(__dirname, '..', 'lib', 'blockfeed.cjs');
// the older file, for the control tests: only from CHRONOS_CONTROL_CHECKOUT, never a path on one machine
function controlFile() {
  const root = process.env.CHRONOS_CONTROL_CHECKOUT;
  if (!root) return null;
  for (const f of [path.join(root, 'lib', 'blockfeed.cjs'), path.join(root, 'ingest', 'chronos-console', 'lib', 'blockfeed.cjs')]) {
    if (fs.existsSync(f) && path.resolve(f) !== path.resolve(LIB)) return path.resolve(f);
  }
  return null;
}
const ORIGINAL = controlFile();
const NO_CONTROL = ORIGINAL ? false : 'set CHRONOS_CONTROL_CHECKOUT to an older checkout to run the control';

// The block feed requires ethers only for ethers.id (topic hashes) and its default connect(). Every test injects
// connect(), so when ethers cannot be found from the file's OWN folder (an older checkout with no node_modules) a tiny
// stand-in answers for it; where ethers is installed, the real one loads. The stand-in only answers a lookup that fails.
function ensureEthers(file) {
  const Module = require('module');
  try { require.resolve('ethers', { paths: [path.dirname(file)] }); return; } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* not installed there: stand-in */ }
  const crypto = require('crypto');
  const stub = { id: (s) => '0x' + crypto.createHash('sha256').update(String(s)).digest('hex'), Network: { from: (n) => ({ chainId: n }) },
    WebSocketProvider: class { constructor() { throw new Error('ethers stand-in: inject connect()'); } } };
  const key = path.join(require('os').tmpdir(), '__ethers_stand_in__.cjs');
  if (require.cache[key]) return; // already installed in this process
  const m = new Module(key); m.filename = key; m.loaded = true; m.exports = { ethers: stub, ...stub }; require.cache[key] = m;
  const orig = Module._resolveFilename;
  Module._resolveFilename = function (req, ...rest) { if (req === 'ethers') { try { return orig.call(this, req, ...rest); } catch (_) { return key; } } return orig.call(this, req, ...rest); };
}

const SUB_ERR = 'provider destroyed; cancelled request (operation="eth_subscribe", code=UNSUPPORTED_OPERATION)';
const WS_ERR = 'WebSocket was closed before the connection was established';

// fake ethers WebSocketProvider: on/off answer with promises like ethers v6; behaviour set per provider
function fakeFeedProvider(o = {}) {
  const { EventEmitter } = require('events');
  const ev = new EventEmitter();
  const key = (e) => (typeof e === 'string' ? e : 'logs');
  const p = {
    websocket: new EventEmitter(), destroyed: false, calls: [],
    async send(m) { if (p.destroyed) throw new Error(SUB_ERR); if (m === 'eth_chainId') { if (o.chainWait) await o.chainWait; return '0x' + (o.chainId || 42161).toString(16); } throw new Error('unexpected ' + m); },
    on(e, fn) { p.calls.push('on:' + key(e)); if (o.rejectOn && o.rejectOn.includes(key(e))) return Promise.reject(new Error(SUB_ERR)); ev.on(key(e), fn); return Promise.resolve(p); },
    off(e, fn) { p.calls.push('off:' + key(e)); if (o.rejectOff) return Promise.reject(new Error(WS_ERR)); if (fn) ev.off(key(e), fn); else ev.removeAllListeners(key(e)); return Promise.resolve(p); },
    destroy() { p.destroyed = true; ev.removeAllListeners(); },
    block(n) { if (!p.destroyed) ev.emit('block', n); },
    log(address, blockNumber) { if (!p.destroyed) ev.emit('logs', { address, blockNumber }); },
  };
  return p;
}

// Runs in a child process so that an unhandled rejection is counted, not reported by the test runner itself.
// Prints { leaks, logs, connects, up } as JSON.
function childScenario(file, scenario) {
  const script = `
    const leaks = []; process.on('unhandledRejection', (e) => leaks.push(String(e && e.message || e)));
    (${ensureEthers.toString()})(FILE);
    const fakeFeedProvider = ${fakeFeedProvider.toString()};
    const SUB_ERR = ${JSON.stringify(SUB_ERR)}, WS_ERR = ${JSON.stringify(WS_ERR)};
    const { BlockFeed } = require(FILE);
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    (async () => {
      const logs = []; const made = [];
      const S = ${JSON.stringify(scenario)};
      const f = new BlockFeed({ urls: ['wss://a.invalid/x'], onBlock: () => {}, onSwap: S.swaps ? () => {} : null, pools: S.swaps ? ['0xAA'] : [], log: (m) => logs.push(m), maxBackoffMs: 50,
        connect: () => { const p = fakeFeedProvider(made.length === 0 ? S.first : {}); made.push(p); return p; } }).start();
      await wait(80);
      if (S.setPools) { f.setPools(['0xBB']); await wait(20); }
      await wait(200);
      const st = f.status(); f.stop();
      await wait(20);
      console.log(JSON.stringify({ leaks, logs, connects: made.length, up: st.up }));
    })();`;
  const r = cp.spawnSync(process.execPath, ['-e', `const path = require('path'); const FILE = ${JSON.stringify(file)};` + script], { encoding: 'utf8', timeout: 20000 });
  assert.strictEqual(r.status, 0, 'scenario process ended badly: ' + (r.stderr || '').slice(0, 400));
  return JSON.parse(r.stdout.trim().split('\n').pop());
}

const SCENARIOS = {
  'block subscription refused': { first: { rejectOn: ['block'] } },
  'swap-log subscription refused': { swaps: true, first: { rejectOn: ['logs'] } },
  'unsubscribe (off) refused when the pool list changes': { swaps: true, setPools: true, first: { rejectOff: true } },
};

// one top-level test() per scenario (not a loop), so the declared test count in the docs matches what runs
function noLeak(name) {
  const r = childScenario(LIB, SCENARIOS[name]);
  assert.deepStrictEqual(r.leaks, [], 'no unhandled rejection');
  assert.ok(r.logs.some((m) => /block feed 1 down \(/.test(m)), 'routed to the retry path: ' + r.logs.join(' | '));
  assert.ok(r.connects >= 2, `reconnected (${r.connects} connects)`);
  assert.strictEqual(r.up, 1, 'the feed is up again on a healthy connection');
  assert.ok(!r.logs.join(' ').includes('wss://a.invalid'), 'the url is never logged');
}
test('rejected provider call never leaks: block subscription refused; it goes to the retry path and the feed comes back', () => noLeak('block subscription refused'));
test('rejected provider call never leaks: swap-log subscription refused; it goes to the retry path and the feed comes back', () => noLeak('swap-log subscription refused'));
test('rejected provider call never leaks: unsubscribe (off) refused when the pool list changes; it goes to the retry path and the feed comes back', () => noLeak('unsubscribe (off) refused when the pool list changes'));

test('control: the older block feed DOES leak these rejections (so the tests above catch the bug)', { skip: NO_CONTROL }, () => {
  for (const [name, sc] of Object.entries(SCENARIOS)) {
    const r = childScenario(ORIGINAL, sc);
    assert.ok(r.leaks.length >= 1, `${name}: the old file leaks an unhandled rejection`);
    assert.ok(r.leaks.some((m) => m === SUB_ERR || m === WS_ERR), `${name}: it is the crash-log error (${r.leaks.join(' | ')})`);
  }
});

// --- in-process: stale detection, ordering --------------------------------------------------------------------------
ensureEthers(LIB);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function harness(file, opts = {}) {
  ensureEthers(file);
  delete require.cache[require.resolve(file)];
  const { BlockFeed } = require(file);
  const seen = []; const logs = []; const made = []; const urls = opts.urls || ['wss://a.invalid/x'];
  const f = new BlockFeed({ urls, onBlock: (n) => seen.push(n), log: (m) => logs.push(m), maxBackoffMs: 50, ...(opts.staleMs !== undefined ? { staleMs: opts.staleMs } : {}), ...(opts.staleMaxMs !== undefined ? { staleMaxMs: opts.staleMaxMs } : {}),
    connect: (u) => { const p = fakeFeedProvider(opts.provider ? opts.provider(made.length, u) : {}); p.url = u; made.push(p); return p; } });
  return { f, seen, logs, made };
}
async function until(fn, ms = 2000) { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await wait(10); } return fn(); }

test('a feed that stays connected but goes silent is noticed and reconnected', async () => {
  const leaks = []; const onRej = (e) => leaks.push(e); process.on('unhandledRejection', onRej);
  const { f, seen, logs, made } = harness(LIB, { staleMs: 200 });
  try {
    f.start();
    assert.ok(await until(() => f.status().up === 1), 'connected');
    made[0].block(100); made[0].block(101); // then silence, socket still open
    assert.ok(await until(() => made.length >= 2, 1500), 'a silent feed is reconnected');
    assert.ok(made[0].destroyed, 'the silent connection was closed');
    assert.ok(logs.some((m) => /block feed 1 down \(no block for \d+ s while connected\)/.test(m)), logs.join(' | '));
    assert.ok(await until(() => f.status().up === 1), 'up again after the restart');
    assert.strictEqual(f.status().detail[0].staleRestarts >= 1, true);
    made[1].block(102);
    assert.deepStrictEqual(seen, [100, 101, 102]);
    // a feed that keeps announcing is never restarted as stale
    const n = made.length;
    for (let i = 0; i < 8; i++) { made[made.length - 1].block(103 + i); await wait(60); }
    assert.strictEqual(made.length, n, 'a live feed is left alone');
  } finally { f.stop(); process.off('unhandledRejection', onRej); }
  await wait(30);
  assert.deepStrictEqual(leaks, []);
});

test('the stale check never runs after stop(), and staleMs 0 turns it off', async () => {
  const a = harness(LIB, { staleMs: 100 }); a.f.start();
  assert.ok(await until(() => a.f.status().up === 1)); a.f.stop();
  assert.strictEqual(a.f.staleTimer, null);
  await wait(300); assert.strictEqual(a.made.length, 1, 'no reconnect after stop');
  const b = harness(LIB, { staleMs: 0 }); b.f.start();
  assert.ok(await until(() => b.f.status().up === 1)); await wait(300);
  assert.strictEqual(b.made.length, 1); assert.strictEqual(b.f.status().up, 1); b.f.stop();
  const c = harness(LIB); assert.strictEqual(c.f.staleMs, 15000, 'default 15 s'); // constructor without the option still works
});

test('control: the older block feed never notices a silent feed', { skip: NO_CONTROL }, async () => {
  const { f, made } = harness(ORIGINAL, { staleMs: 200 });
  try { f.start(); assert.ok(await until(() => f.status().up === 1)); made[0].block(1); await wait(700); assert.strictEqual(made.length, 1); assert.strictEqual(f.status().up, 1, 'still reported up though silent'); } finally { f.stop(); }
});

test('blocks are announced once each and never backwards, across feeds and reconnects', async () => {
  const { f, seen, made } = harness(LIB, { urls: ['wss://a.invalid/1', 'wss://b.invalid/2'], staleMs: 250 });
  try {
    f.start();
    assert.ok(await until(() => f.status().up === 2));
    const [a, b] = made;
    a.block(5); b.block(5); a.block(4); b.block(6); a.block(6); b.block(3); a.block(7);
    assert.deepStrictEqual(seen, [5, 6, 7]);
    // feed a goes silent and is restarted; the new connection replays old heads first
    for (let i = 0; i < 8; i++) { b.block(8 + i); await wait(50); }
    assert.ok(await until(() => made.length >= 3, 1500), 'silent feed a reconnected');
    assert.ok(await until(() => f.status().up === 2));
    const a2 = made[2]; a2.block(7); a2.block(9); a2.block(16); b.block(16); b.block(17);
    assert.deepStrictEqual(seen, [...new Set(seen)].sort((x, y) => x - y), 'each number once, in order');
    assert.strictEqual(seen[seen.length - 1], 17);
    // the old, replaced connection's late events count for nothing
    a.block(99);
    assert.strictEqual(seen[seen.length - 1], 17);
  } finally { f.stop(); }
});

test('a connection dropped during the chain check is not marked up and does not subscribe', async () => {
  let release; const gate = new Promise((r) => { release = r; });
  const { f, made, logs } = harness(LIB, { staleMs: 0, provider: (i) => (i === 0 ? { chainWait: gate } : {}) });
  try {
    f.start();
    made[0].websocket.emit('close'); // drops while eth_chainId is pending
    release(); await wait(5); // the chain check answers; the retry (50 ms) has not reopened yet
    assert.strictEqual(f.status().up, 0, 'the dropped connection is not reported up');
    assert.ok(await until(() => made.length >= 2 && f.status().up === 1));
    assert.ok(!made[0].calls.includes('on:block'), 'nothing subscribed on the dropped connection');
    assert.strictEqual(logs.filter((m) => /block feed 1 connected/.test(m)).length, 1, 'only the live connection is logged as connected: ' + logs.join(' | '));
    assert.ok(logs.some((m) => /down \(connection closed\)/.test(m)));
  } finally { f.stop(); }
});

// --- fitted to the sequencer-feed design: newHeads off is not silence, and a silent node is not hammered ---------------

test('while newHeads is off (the sequencer feed gives the block) a silent connection is never restarted; back on, its clock starts fresh', async () => {
  const leaks = []; const onRej = (e) => leaks.push(e); process.on('unhandledRejection', onRej);
  const { f, made, logs } = harness(LIB, { staleMs: 300 });
  try {
    f.useHeads(false, 'test'); f.start();
    assert.ok(await until(() => f.status().up === 1), 'connected');
    await wait(1000); // over three times the allowed silence, with newHeads off
    assert.strictEqual(made.length, 1, 'not restarted while newHeads is off');
    assert.ok(!made[0].calls.includes('on:block'), 'newHeads never subscribed while off');
    assert.strictEqual(f.status().detail[0].staleRestarts, 0);
    f.useHeads(true, 'the sequencer feed is silent');
    assert.ok(made[0].calls.includes('on:block'), 'newHeads subscribed on the switch');
    await wait(200); // the check runs every 100 ms
    assert.ok(!made[0].destroyed && f.status().detail[0].staleRestarts === 0, 'the silence while newHeads was off does not count once it is back on');
    assert.ok(await until(() => made.length >= 2, 1500), 'silent with newHeads on: reconnected');
    assert.ok(logs.some((m) => /block feed 1 down \(no block for \d+ s while connected\)/.test(m)), logs.join(' | '));
    assert.ok(await until(() => f.status().up === 1));
    assert.ok(made[1].calls.includes('on:block'), 'the new connection follows the switch (newHeads on)');
    // off again: the new connection is left alone however long it is silent
    f.useHeads(false, 'test'); const n = made.length; await wait(1000);
    assert.strictEqual(made.length, n, 'off again: left alone');
  } finally { f.stop(); process.off('unhandledRejection', onRej); }
  await wait(30);
  assert.deepStrictEqual(leaks, []);
});

test('a feed that stays silent across reconnects waits twice as long each time, up to staleMaxMs; a block resets it', async () => {
  const { f, made, seen } = harness(LIB, { staleMs: 1000, staleMaxMs: 4000 });
  try {
    f.start(); clearInterval(f.staleTimer); // the checks below run on a chosen clock, not the interval
    const c = f.conns[0];
    const allowedAfter = async (allowed, i) => {
      assert.ok(await until(() => made.length === i + 1 && f.status().up === 1), `connection ${i + 1} up`);
      const base = Math.max(c.lastAt || 0, c.upAt || 0, c.headsAt || 0);
      f._checkStale(base + allowed); await wait(20);
      assert.ok(!made[i].destroyed && made.length === i + 1, `silent ${allowed} ms is still allowed on connection ${i + 1}`);
      f._checkStale(base + allowed + 1); await wait(20);
      assert.ok(made[i].destroyed, `silent past ${allowed} ms: connection ${i + 1} closed for a reconnect`);
    };
    await allowedAfter(1000, 0);
    await allowedAfter(2000, 1);
    await allowedAfter(4000, 2);
    await allowedAfter(4000, 3); // capped
    assert.strictEqual(f.status().detail[0].staleRestarts, 4);
    // a block on the new connection: the allowed silence is back to staleMs
    assert.ok(await until(() => made.length === 5 && f.status().up === 1));
    made[4].block(42); assert.deepStrictEqual(seen, [42]);
    const base = c.lastAt;
    f._checkStale(base + 1000); await wait(20); assert.ok(!made[4].destroyed);
    f._checkStale(base + 1001); await wait(20); assert.ok(made[4].destroyed, 'back to staleMs after a block');
  } finally { f.stop(); }
});

test('a refused unsubscribe when newHeads is turned off goes to the retry path; the new connection stays off', async () => {
  const leaks = []; const onRej = (e) => leaks.push(e); process.on('unhandledRejection', onRej);
  const { f, made, logs } = harness(LIB, { staleMs: 0, provider: (i) => (i === 0 ? { rejectOff: true } : {}) });
  try {
    f.start();
    assert.ok(await until(() => f.status().up === 1));
    assert.ok(made[0].calls.includes('on:block'));
    f.useHeads(false, 'test');
    assert.ok(await until(() => made.length >= 2 && f.status().up === 1), 'reconnected after the refused off');
    assert.ok(logs.some((m) => /block feed 1 down \(WebSocket was closed/.test(m)), logs.join(' | '));
    assert.ok(!made[1].calls.includes('on:block'), 'no newHeads on the new connection while off');
  } finally { f.stop(); process.off('unhandledRejection', onRej); }
  await wait(30);
  assert.deepStrictEqual(leaks, []);
});
