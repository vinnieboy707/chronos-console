// PURPOSE: Poolstate.test module or file in chronos-console.
'use strict';
// The fast lane re-reads only the pools whose Swap/Sync logs moved (lib/poolstate.cjs), and every pool on N blocks,
// M seconds, a reconnect, a silent or absent log stream, a full scan and a route it would approve. The unit tests drive
// the tracker with a stand-in log stream (fakeLogStream, paired with its real counterpart in counterparts.json); the REAL
// test runs live.snapshot on the local EVM over HTTP with pools that emit the real Swap and Sync events, streamed by the
// real BlockFeed over a real websocket, and counts every RPC call before and after.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { ethers } = require('ethers');
const PS = require('../lib/poolstate.cjs');

/** A stand-in for the websocket log stream and the other event sources, as the daemon hands them to the tracker. */
function fakeLogStream(o = {}) {
  const s = { logs: { up: 1, gen: 1, lastLogAt: 0 }, seq: { up: true, opens: 1 }, relay: { fails: 0 }, ...o };
  return { s, sources: () => ({ logs: s.logs, seq: s.seq, relay: s.relay }) };
}

const A = (n) => '0x' + n.repeat(20);
const MARKETS = [
  { id: 'v3a', kind: 'v3', address: A('a1') }, { id: 'v3b', kind: 'v3', address: A('a2') },
  { id: 'v2a', kind: 'v2', address: A('b1') }, { id: 'v2b', kind: 'v2', address: A('b2') },
  { id: 'crv', kind: 'curve', address: A('c1') }, { id: 'v4', kind: 'v4', address: A('d1') },
  { id: 'alg', kind: 'algebra', address: A('e1') }, { id: 'dro', kind: 'dromos', address: A('e2') },
];
const ELIGIBLE_IDS = ['v3a', 'v3b', 'v2a', 'v2b'];
const statesOf = (tag) => new Map(MARKETS.map((m) => [m.id, { tag, id: m.id }]));

/** a tracker on a fake clock, already past its first full read at block 100 */
function warm(o = {}) {
  let t = 1_000_000; const now = () => t;
  const f = fakeLogStream();
  const ps = new PS.PoolStates({ sources: f.sources, now, fullBlocks: 120, fullMs: 30000, silentMs: 20000, ...o });
  const p0 = ps.plan({ markets: MARKETS, block: 100, prev: null });
  assert.strictEqual(p0.full, true); assert.strictEqual(p0.why, 'first');
  ps.commit(p0, statesOf(100), MARKETS);
  ps.noteLog(A('ff'), 100); // the stream speaks (a pool outside the list)
  return { ps, f, tick: (ms) => { t += ms; }, prev: statesOf(100) };
}

test('selective re-read: only the pools a Swap/Sync log named are read; the rest keep their last-read state', () => {
  const { ps, tick, prev } = warm();
  tick(3000); ps.noteLog(A('a1'), 104); ps.noteLog(A('b2'), 105);
  const p = ps.plan({ markets: MARKETS, block: 106, prev });
  assert.strictEqual(p.full, false, `not a full read (${p.why})`);
  assert.deepStrictEqual([...p.keep.keys()].sort(), ['v2a', 'v3b'], 'the two unmoved V2/V3 pools are kept');
  for (const id of p.keep.keys()) assert.strictEqual(p.keep.get(id), prev.get(id), 'kept as the very state read before');
  // read: the two that moved, and every pool whose kind is not covered by the subscription (Curve, V4, Algebra, Dromos)
  assert.strictEqual(p.read, MARKETS.length - 2);
  const now = new Map([...prev]); now.set('v3a', { tag: 106 }); now.set('v2b', { tag: 106 });
  ps.commit(p, now, MARKETS);
  tick(3000);
  const p2 = ps.plan({ markets: MARKETS, block: 110, prev: now });
  assert.deepStrictEqual([...p2.keep.keys()].sort(), [...ELIGIBLE_IDS].sort(), 'read at 106, no log since: kept at 110');
  assert.strictEqual(ps.status().partial, 1);
});

test('a log in the very block a pool was read at is already in that state; a log after the snapshot block keeps it dirty', () => {
  const { ps, tick, prev } = warm();
  tick(1000); ps.noteLog(A('a1'), 100); // block 100 was the read block: its swap is in the state read
  let p = ps.plan({ markets: MARKETS, block: 101, prev });
  assert.ok(p.keep.has('v3a'));
  ps.commit(p, prev, MARKETS);
  ps.noteLog(A('a2'), 109); // the websocket node is ahead of the snapshot's node
  p = ps.plan({ markets: MARKETS, block: 105, prev });
  assert.ok(!p.keep.has('v3b'), 'read at 105');
  ps.commit(p, prev, MARKETS);
  p = ps.plan({ markets: MARKETS, block: 107, prev });
  assert.ok(!p.keep.has('v3b'), 'still read: the swap at 109 is after the read at 105');
  ps.commit(p, prev, MARKETS);
  p = ps.plan({ markets: MARKETS, block: 109, prev }); ps.commit(p, prev, MARKETS);
  p = ps.plan({ markets: MARKETS, block: 110, prev });
  assert.ok(p.keep.has('v3b'), 'read at 109: clean');
});

test('a pool whose read failed is never kept, and a hint from the sequencer feed or the relay is read again', () => {
  const { ps, tick, prev } = warm();
  tick(1000);
  const partial = new Map([...prev]); partial.delete('v2a');
  let p = ps.plan({ markets: MARKETS, block: 101, prev }); ps.commit(p, partial, MARKETS);
  ps.noteHint([A('b1')], 101); // a sequencer-feed hint for a pool the logs never named
  ps.noteHint(A('a2')); // a relay hint without a block: the newest block seen
  p = ps.plan({ markets: MARKETS, block: 102, prev: partial });
  assert.ok(!p.keep.has('v2a'), 'no state to keep');
  assert.ok(!p.keep.has('v3b'), 'the hint is read again');
  assert.ok(p.keep.has('v3a') && p.keep.has('v2b'));
});

test('forced full re-read: every N blocks and every M seconds, whatever the logs say', () => {
  const { ps, tick, prev } = warm({ fullBlocks: 10, fullMs: 30000 });
  tick(1000);
  let p = ps.plan({ markets: MARKETS, block: 109, prev }); assert.strictEqual(p.full, false); ps.commit(p, prev, MARKETS);
  p = ps.plan({ markets: MARKETS, block: 110, prev }); assert.strictEqual(p.why, 'blocks'); assert.strictEqual(p.keep.size, 0); ps.commit(p, prev, MARKETS);
  tick(29000); ps.noteLog(A('ff'), 111);
  p = ps.plan({ markets: MARKETS, block: 111, prev }); assert.strictEqual(p.full, false); ps.commit(p, prev, MARKETS);
  tick(1000); ps.noteLog(A('ff'), 112);
  p = ps.plan({ markets: MARKETS, block: 112, prev }); assert.strictEqual(p.why, 'age', '30 s since the last full read');
});

test('forced full re-read: a reconnect of any event source, a silent or absent log stream, a new market list, a node behind, a late log', () => {
  const cases = [
    ['reconnect', (w) => { w.f.s.logs.gen++; }],
    ['reconnect', (w) => { w.f.s.seq.opens++; }],
    ['reconnect', (w) => { w.f.s.relay.fails++; }],
    ['no log stream', (w) => { w.f.s.logs.up = 0; }],
    ['no log stream', (w) => { w.f.s.logs = null; }],
    ['silent', (w) => { w.tick(20001); }],
    ['behind', (w) => { w.block = 99; }],
    ['approve', (w) => { w.ps.force('approve'); }],
  ];
  for (const [why, change] of cases) {
    const w = warm(); w.block = 103; w.tick(1000);
    change(w);
    const p = w.ps.plan({ markets: MARKETS, block: w.block, prev: w.prev });
    assert.strictEqual(p.why, why, `${why}: ${change}`); assert.strictEqual(p.keep.size, 0);
  }
  const w = warm(); w.tick(1000);
  const p = w.ps.plan({ markets: MARKETS.slice(1), block: 101, prev: w.prev });
  assert.strictEqual(p.why, 'markets');
  // a log that arrives for a block at which its pool was already kept: the stream lagged the node
  const l = warm(); l.tick(1000);
  let q = l.ps.plan({ markets: MARKETS, block: 105, prev: l.prev }); assert.ok(q.keep.has('v3a')); l.ps.commit(q, l.prev, MARKETS);
  l.ps.noteLog(A('a1'), 104);
  assert.strictEqual(l.ps.status().lateLogs, 1);
  q = l.ps.plan({ markets: MARKETS, block: 106, prev: l.prev });
  assert.strictEqual(q.why, 'late'); l.ps.commit(q, l.prev, MARKETS);
  q = l.ps.plan({ markets: MARKETS, block: 107, prev: l.prev });
  assert.strictEqual(q.full, false, 'the full read clears it');
});

test('no event source up: every tick reads every pool, exactly as before; CHRONOS_POOLSTATE=off does the same', () => {
  let t = 0; const ps = new PS.PoolStates({ sources: () => ({}), now: () => t });
  for (let b = 100; b < 110; b++) {
    t += 3000; ps.noteHint([A('a1')], b); // the sequencer feed alone is a hint, never coverage
    const p = ps.plan({ markets: MARKETS, block: b, prev: statesOf(b - 1) });
    assert.strictEqual(p.full, true); assert.strictEqual(p.read, MARKETS.length); assert.strictEqual(p.keep.size, 0);
    ps.commit(p, statesOf(b), MARKETS);
  }
  assert.deepStrictEqual(ps.status().reasons, { first: 1, 'no log stream': 9 });
  const off = new PS.PoolStates({ ...PS.fromEnv((k) => ({ CHRONOS_POOLSTATE: 'off' })[k]), sources: fakeLogStream().sources });
  assert.strictEqual(off.plan({ markets: MARKETS, block: 5 }).why, 'off');
  const d = PS.fromEnv(() => undefined);
  assert.deepStrictEqual(d, { enabled: true, fullBlocks: 120, fullMs: 30000, silentMs: 20000 });
  assert.strictEqual(PS.fromEnv((k) => ({ CHRONOS_POOLSTATE_FULL_BLOCKS: '0', CHRONOS_POOLSTATE_FULL_SEC: 'x' })[k]).fullBlocks, 120, 'nonsense keeps the default');
  assert.throws(() => ps.plan({ markets: MARKETS, block: 'latest' }), /not a whole number/);
});

test('an approvable candidate is re-quoted fresh: a route approved on kept states is decided again on every pool read at one new block', async () => {
  let t = 0; const f = fakeLogStream(); const ps = new PS.PoolStates({ sources: f.sources, now: () => t });
  // a stand-in snapshot + scan: kept states say the route pays; the chain, read in full, says it no longer does
  let block = 200; let truth = 'gone';
  const scanAt = async (full) => {
    t += 1000; block++;
    const prev = statesOf('old');
    const plan = ps.plan({ markets: MARKETS, block, prev, full });
    ps.commit(plan, statesOf(block), MARKETS);
    const deps = { poolRead: PS.summary(plan), blockNumber: block };
    const approved = plan.keep.size ? 1 : truth === 'gone' ? 0 : 1; // the kept (stale) state shows a gap
    return { deps, res: { approved, blockNumber: block, candidates: [] } };
  };
  await scanAt(null); f.s.logs.lastLogAt = t;
  const first = await scanAt(null);
  assert.ok(first.deps.poolRead.kept > 0 && first.res.approved === 1, 'the partial read approved');
  let reruns = 0;
  const out = await PS.freshIfApproved({ ...first, tracker: ps, rerun: () => { reruns++; return scanAt(null); } });
  assert.strictEqual(reruns, 1); assert.strictEqual(out.requoted, true);
  assert.strictEqual(out.deps.poolRead.full, true); assert.strictEqual(out.deps.poolRead.why, 'approve', 'the tracker was told why');
  assert.strictEqual(out.res.approved, 0, 'only the full read decides: nothing is acted on');
  assert.strictEqual(out.res.blockNumber, first.res.blockNumber + 1, 'at one new block');
  // a full read that approves is acted on as is; an approval at a full read needs no second read
  truth = 'there';
  const full = await scanAt('scan');
  const same = await PS.freshIfApproved({ ...full, tracker: ps, rerun: () => { throw new Error('must not re-read'); } });
  assert.strictEqual(same.requoted, false); assert.strictEqual(same.res.approved, 1);
  // nothing approved: nothing re-read
  const quiet = await PS.freshIfApproved({ res: { approved: 0 }, deps: { poolRead: { full: false, kept: 3 } }, rerun: () => { throw new Error('must not re-read'); } });
  assert.strictEqual(quiet.requoted, false);
  // a rerun that still kept states is refused: it throws, so the fast lane acts on nothing
  await assert.rejects(PS.freshIfApproved({ res: { approved: 1 }, deps: { poolRead: { full: false, kept: 2 } }, rerun: async () => ({ res: { approved: 1 }, deps: { poolRead: { full: false, read: 1, kept: 2 } } }) }), /not re-read in full.*refused/);
  await assert.rejects(PS.freshIfApproved({ res: { approved: 1 }, deps: { poolRead: { full: false, kept: 2 } }, rerun: async () => ({ res: { approved: 1 }, deps: {} }) }), /refused/);
});

test('the daemon is wired: logs are coverage, the sequencer feed and relay are hints, a full scan is a full read, approvals pass freshIfApproved before anything is recorded or acted on', () => {
  const s = fs.readFileSync(path.join(__dirname, '..', 'lib', 'daemon.cjs'), 'utf8');
  assert.match(s, /onSwap: \(a, b\) => \{ movedPools\.add\(a\); poolStates\.noteLog\(a, b\);/);
  assert.match(s, /poolStates\.noteHint\(pools, block\)/);
  assert.match(s, /onPools: \(ps\) => \{ for \(const p of ps\) movedPools\.add\(p\); poolStates\.noteHint\(ps\);/);
  assert.match(s, /live\.snapshot\(S\.cfg, S\.st, scanProvider, \{ pools: poolStates, full: 'scan' \}\)/);
  assert.match(s, /sources: \(\) => \(\{ logs: feed \? feed\.logStatus\(\) : null, seq: seq \? \{ up: seq\.sockUp, opens: seq\.opens \} : null, relay: relayIn \? relayIn\.status\(\) : null \}\)/);
  const lane = s.slice(s.indexOf('const fastScan = async'), s.indexOf("log('fast re-check error"));
  const fresh = lane.indexOf('PS.freshIfApproved('), act = lane.indexOf('await act(res, deps, detectAt)'), opp = lane.indexOf("sync.enqueue('opportunities'");
  assert.ok(fresh > 0 && act > fresh && opp > fresh, 'the fast lane records and acts only on the result freshIfApproved returns');
  assert.match(lane, /rerun: \(\) => fastScan\('approve'\)/);
});

test('the log subscription carries Sync for V2 pairs and both V3 Swap events; its generation moves on subscribe and on a drop', () => {
  const BF = require('../lib/blockfeed.cjs');
  assert.deepStrictEqual(BF.LOG_TOPICS, [ethers.id('Swap(address,address,int256,int256,uint160,uint128,int24)'), ethers.id('Swap(address,address,int256,int256,uint160,uint128,int24,uint128,uint128)'), ethers.id('Sync(uint112,uint112)')]);
  assert.deepStrictEqual([...PS.ELIGIBLE].sort(), ['v2', 'v3'], 'only kinds whose state changes by an event the subscription carries');
  const s = fs.readFileSync(path.join(__dirname, '..', 'lib', 'blockfeed.cjs'), 'utf8');
  assert.match(s, /c\.filter = \{ address: this\.pools, topics: \[LOG_TOPICS\] \}; this\.logsGen\+\+;/);
  assert.match(s, /if \(c\.filter\) \{ this\.logsGen\+\+; c\.filter = null; \}/);
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'lib', 'seqfeed.cjs'), 'utf8'), /this\.opens\+\+/);
});

// ─────────────────── REAL: pools emitting the real Swap and Sync events on the local EVM, every RPC call counted ───────────
const art = (dir, name) => JSON.parse(fs.readFileSync(path.join(__dirname, ...dir, name + '.json'), 'utf8'));
function compile(file, names) {
  const solc = require('solc');
  const out = JSON.parse(solc.compile(JSON.stringify({ language: 'Solidity', sources: { 'M.sol': { content: fs.readFileSync(path.join(__dirname, 'mocks', file), 'utf8') } }, settings: { evmVersion: 'paris', outputSelection: { '*': Object.fromEntries(names.map((n) => [n, ['abi', 'evm.bytecode.object', 'evm.deployedBytecode.object']])) } } })));
  const errs = (out.errors || []).filter((e) => e.severity === 'error'); if (errs.length) throw new Error(errs.map((e) => e.message).join('\n'));
  return Object.fromEntries(names.map((n) => { const c = out.contracts['M.sol'][n]; return [n, { abi: c.abi, bytecode: '0x' + c.evm.bytecode.object, runtime: '0x' + c.evm.deployedBytecode.object }]; }));
}
const Q96 = 2n ** 96n;
async function realWorld({ pools = 6 } = {}) {
  const evm = require('./evm.cjs'); const C = require('../lib/chain.cjs');
  const s = evm.server({ logging: { quiet: true }, chain: { chainId: 42161, hardfork: 'shanghai' }, wallet: { deterministic: true, totalAccounts: 2 } });
  await s.listen(0);
  const url = `http://127.0.0.1:${s.address().port}`;
  const p = await C.connect({ rpcUrl: url }); // metered: p.meter counts every call
  const owner = await p.getSigner(0);
  const dep = async (j, ...a) => { const c = await new ethers.ContractFactory(j.abi, j.bytecode, owner).deploy(...a); await c.waitForDeployment(); return c; };
  const K = { ...compile('PoolEvents.sol', ['EvV3Pool', 'EvV2Pair']), ...compile('ChainMocks.sol', ['MockOracle', 'MockMulticall3']) };
  // Multicall3 at its canonical address, as on Arbitrum One (lib/batch.cjs packs the snapshot's reads into it)
  await p.send('hardhat_setCode', ['0xcA11bde05977b3631167028862bE2a173976CA11', K.MockMulticall3.runtime]);
  const usdc = await dep(art(['fixtures', 'v2'], 'MockToken'), 'USDC', 6), weth = await dep(art(['fixtures', 'v2'], 'MockToken'), 'WETH', 18);
  const U = (await usdc.getAddress()).toLowerCase(), Wt = (await weth.getAddress()).toLowerCase();
  const oracle = await dep(K.MockOracle); await (await oracle.set(U, 100000000n)).wait(); await (await oracle.set(Wt, 200000000000n)).wait();
  const v3 = [], v2 = [];
  for (let i = 0; i < pools; i++) v3.push(await dep(K.EvV3Pool, Q96 * BigInt(40 + i)));
  for (let i = 0; i < pools; i++) v2.push(await dep(K.EvV2Pair, 10n ** 21n, 2n * 10n ** 12n + BigInt(i)));
  const curve = await dep(art(['fixtures', 'v2'], 'MockCurvePool'), U, Wt, 1n, 1n); // a kind the subscription does not cover: read every tick
  const lc = async (c) => (await c.getAddress()).toLowerCase();
  const markets = [
    ...await Promise.all(v3.map(async (c, i) => ({ id: 'v3-' + i, kind: 'v3', fee: 500, address: await lc(c), pair: [U, Wt] }))),
    ...await Promise.all(v2.map(async (c, i) => ({ id: 'v2-' + i, venueId: 'v2', kind: 'v2', address: await lc(c), pair: [Wt, U] }))),
    { id: 'crv', kind: 'curve', address: await lc(curve), dx: ['1000000', '1000000000000000'], pair: [U, Wt] },
  ];
  process.env.CHRONOS_WETH = Wt; process.env.CHRONOS_MORPHO = 'off'; process.env.CHRONOS_UNI_V4 = 'off';
  delete require.cache[require.resolve('../lib/live.cjs')];
  const L = require('../lib/live.cjs');
  const st = { provider: p, multicall: false, v2Fees: {}, balancer: null, tokenInfo: new Map(), markets,
    aave: { oracle: { target: await oracle.getAddress() }, premiumBps: 5 },
    assets: [{ address: U, decimals: 6, price8: 0n, flashEnabled: false }, { address: Wt, decimals: 18, price8: 0n, flashEnabled: false }] };
  // every call this provider sends, by method, and the targets of eth_call (inner calls of a Multicall3 are not targets)
  const seen = { eth_call: 0, total: 0, targets: [] };
  const send = p._send; p._send = (pl) => { for (const x of [].concat(pl)) { seen.total++; if (x.method === 'eth_call') { seen.eth_call++; seen.targets.push(String(x.params[0].to).toLowerCase()); } } return send(pl); };
  return { s, url, ws: url.replace('http', 'ws'), p, owner, v3, v2, curve, markets, L, st, seen, oracle: (await oracle.getAddress()).toLowerCase(), K };
}

/** the chain's own state of every pool at a block, read on a second connection (not counted) */
async function truthAt(url, w, block) {
  const q = new ethers.JsonRpcProvider(url, 42161, { staticNetwork: true, cacheTimeout: -1 });
  try {
    const out = new Map();
    for (const m of w.markets) {
      if (m.kind === 'v3') { const c = new ethers.Contract(m.address, w.K.EvV3Pool.abi, q); out.set(m.id, (await c.slot0({ blockTag: block }))[0]); }
      if (m.kind === 'v2') { const c = new ethers.Contract(m.address, w.K.EvV2Pair.abi, q); const r = await c.getReserves({ blockTag: block }); out.set(m.id, [r[0], r[1]]); }
    }
    return out;
  } finally { q.destroy(); }
}
const waitFor = async (ok, what, ms = 8000) => { const t0 = Date.now(); while (!ok()) { if (Date.now() - t0 > ms) throw new Error('timed out waiting for ' + what); await new Promise((r) => setTimeout(r, 25)); } };
/** a connection counts as up before its eth_subscribe is answered: swap one pool until its log comes back */
async function primed(feed, pool, ps) {
  const a = (await pool.getAddress()).toLowerCase();
  await waitFor(() => feed.logStatus().up === 1, 'the log subscription');
  for (let i = 0; i < 20; i++) {
    const before = ps.stats.logs;
    await (await pool.swapTo(Q96 * BigInt(500 + i))).wait();
    try { await waitFor(() => ps.stats.logs > before && ps.dirty.has(a), 'the first log', 500); return; } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* not subscribed yet */ }
  }
  throw new Error('the log subscription never delivered a log');
}

test('REAL: live.snapshot on the local EVM with pools emitting real Swap/Sync logs over a real websocket — only the pools that moved are read', { timeout: 300000 }, async () => {
  const w = await realWorld();
  const { BlockFeed } = require('../lib/blockfeed.cjs');
  const cfg = { envGet: () => undefined };
  const ps = new PS.PoolStates({ sources: () => ({ logs: feed.logStatus() }), fullBlocks: 10000, fullMs: 1e9, silentMs: 1e9 });
  const feed = new BlockFeed({ urls: [w.ws], onBlock: () => {}, onSwap: (a, b) => ps.noteLog(a, b), pools: w.markets.map((m) => m.address) }).start();
  try {
    await primed(feed, w.v3[0], ps);
    const N = 12; const byPool = new Map(w.markets.map((m) => [m.address, m]));
    // two pools move per block: a V3 swap and, alternately, a V2 swap (Swap + Sync) or a V2 mint (Sync alone)
    // the local node's subscription polls the newest block every 200 ms (test/evm.cjs), so a block mined right behind
    // another would lose its logs there (a real node sends every block): each swap waits for its log before the next
    const move = async (i) => {
      const a = w.v3[i % w.v3.length], b = w.v2[(i * 5) % w.v2.length];
      const moved = [(await a.getAddress()).toLowerCase(), (await b.getAddress()).toLowerCase()];
      const step = async (send, addr) => {
        const n0 = ps.stats.logs;
        await (await send()).wait();
        await waitFor(() => ps.stats.logs > n0 && ps.dirty.has(addr), `the Swap/Sync log of ${byPool.get(addr).id} (block ${i}, logs seen ${ps.stats.logs})`);
      };
      await step(() => a.swapTo(Q96 * BigInt(100 + i)), moved[0]);
      await step(() => (i % 2 ? b.mintTo(10n ** 21n + BigInt(i), 2n * 10n ** 12n) : b.swapTo(10n ** 21n - BigInt(i), 2n * 10n ** 12n + 7n)), moved[1]);
      return moved;
    };
    const run = async (withTracker) => {
      const per = []; const c0 = w.seen.total, e0 = w.seen.eth_call;
      for (let i = 0; i < N; i++) {
        const moved = await move(i);
        const t0 = w.seen.targets.length, e1 = w.seen.eth_call;
        const d = await w.L.snapshot(cfg, w.st, w.p, withTracker ? { pools: ps } : {});
        const read = new Set(w.seen.targets.slice(t0).filter((x) => byPool.has(x)));
        per.push({ block: d.blockNumber, ethCalls: w.seen.eth_call - e1, read: [...read], poolRead: d.poolRead });
        if (withTracker && i > 0) {
          assert.strictEqual(d.poolRead.full, false, `block ${d.blockNumber}: a partial read (${d.poolRead.why})`);
          const want = new Set([...moved, w.markets.find((m) => m.kind === 'curve').address]);
          assert.deepStrictEqual([...read].sort(), [...want].sort(), `block ${d.blockNumber}: exactly the two pools that moved and the Curve pool were read`);
        }
        // the kept states are the chain's own state at the snapshot's block, pool by pool
        const truth = await truthAt(w.url, w, d.blockNumber);
        for (const [id, v] of truth) {
          const st = d.states.get(id);
          if (Array.isArray(v)) assert.deepStrictEqual([st.r0, st.r1], v.map(BigInt), `${id} at ${d.blockNumber}`);
          else assert.strictEqual(st.sqrtPriceX96, BigInt(v), `${id} at ${d.blockNumber}`);
        }
      }
      return { per, total: w.seen.total - c0, ethCalls: w.seen.eth_call - e0 };
    };
    const before = await run(false); // today: every pool, every block
    ps.reset(); w.st.lastStates = null;
    const after = await run(true);
    const poolCalls = (r) => r.per.reduce((s, x) => s + x.read.length, 0);
    const pools = w.markets.length;
    assert.ok(before.per.every((x) => x.read.length === pools), 'before: every pool read at every block');
    assert.strictEqual(after.per[0].read.length, pools, 'after: the first snapshot reads every pool');
    assert.ok(after.per.slice(1).every((x) => x.read.length === 3), 'after: 2 moved + 1 Curve pool at every later block');
    // reconnect: the subscription is re-made, so the next snapshot reads every pool
    const gen = feed.logStatus().gen; feed.restart();
    await waitFor(() => feed.logStatus().gen > gen + 1, 'the re-made subscription'); await primed(feed, w.v3[0], ps);
    await w.p.send('evm_mine', []);
    let d = await w.L.snapshot(cfg, w.st, w.p, { pools: ps });
    assert.strictEqual(d.poolRead.why, 'reconnect'); assert.strictEqual(d.poolRead.read, pools);
    // N blocks: a full read again
    // (ethers answers getBlock('latest') from a short cache: wait it out so each snapshot sees the block just mined)
    const mine = async (n) => { for (let i = 0; i < n; i++) await w.p.send('evm_mine', []); await new Promise((r) => setTimeout(r, 1100)); };
    ps.fullBlocks = 3; const fullAt = d.blockNumber; await mine(1);
    d = await w.L.snapshot(cfg, w.st, w.p, { pools: ps }); assert.strictEqual(d.poolRead.full, false, `block ${d.blockNumber}, full at ${fullAt}`);
    await mine(3);
    d = await w.L.snapshot(cfg, w.st, w.p, { pools: ps }); assert.strictEqual(d.poolRead.why, 'blocks', `block ${d.blockNumber}, full at ${fullAt}`);
    // the log stream goes down: every pool, every tick, as before
    feed.stop(); await mine(1);
    d = await w.L.snapshot(cfg, w.st, w.p, { pools: ps }); assert.strictEqual(d.poolRead.why, 'no log stream'); assert.strictEqual(d.poolRead.read, pools);

    // Multicall3 on: the same N blocks, the pool reads packed as the engine sends them on mainnet
    const mc = { before: null, after: null };
    for (const withTracker of [false, true]) {
      w.st.multicall = true; ps.reset(); w.st.lastStates = null;
      const f2 = new BlockFeed({ urls: [w.ws], onBlock: () => {}, onSwap: (a, b) => ps.noteLog(a, b), pools: w.markets.map((m) => m.address) }).start();
      ps.sources = () => ({ logs: f2.logStatus() });
      try {
        await primed(f2, w.v3[0], ps); ps.reset(); w.st.lastStates = null;
        let inner = 0, calls = 0;
        for (let i = 0; i < N; i++) {
          await move(100 + i);
          const e1 = w.seen.eth_call;
          const dd = await w.L.snapshot(cfg, w.st, w.p, withTracker ? { pools: ps } : {});
          calls += w.seen.eth_call - e1; inner += dd.batchStats.calls;
        }
        mc[withTracker ? 'after' : 'before'] = { ethCalls: calls, innerCalls: inner };
      } finally { f2.stop(); }
    }
    const line = `REAL poolstate: ${N} blocks, ${pools} pools (${w.v3.length} V3, ${w.v2.length} V2, 1 Curve), 2 moving per block · one call per pool: pool reads ${poolCalls(before)} → ${poolCalls(after)}, eth_calls ${before.ethCalls} → ${after.ethCalls}, all RPC calls ${before.total} → ${after.total} (${Math.round(100 * (1 - after.total / before.total))}% fewer) · Multicall3: eth_calls ${mc.before.ethCalls} → ${mc.after.ethCalls}, calls inside them ${mc.before.innerCalls} → ${mc.after.innerCalls}`;
    console.log(line);
    if (process.env.POOLSTATE_REPORT) fs.writeFileSync(process.env.POOLSTATE_REPORT, JSON.stringify({ N, pools, before: { poolReads: poolCalls(before), ethCalls: before.ethCalls, total: before.total }, after: { poolReads: poolCalls(after), ethCalls: after.ethCalls, total: after.total }, multicall: mc, status: ps.status() }) + '\n');
    assert.ok(poolCalls(after) < poolCalls(before) / 3, 'pool reads fell by more than two thirds');
    assert.ok(mc.after.innerCalls < mc.before.innerCalls, 'fewer calls inside the Multicall3 batches');
  } finally {
    feed.stop();
    w.p.destroy();
    await new Promise((r) => setTimeout(r, 200));
    await Promise.race([w.s.close(), new Promise((r) => setTimeout(r, 2000))]);
  }
});
