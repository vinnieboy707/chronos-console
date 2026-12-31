// PURPOSE: Allowcache.test module or file in chronos-console.
'use strict';
// The deployed contract's allowlists are read once per TTL and shared (lib/live.cjs contractInfo), not once per block:
// re-read when the address or market list changes, when the contract emits FactorySet / V3LookupSet / CurvePoolSet,
// when too many blocks went unlooked, and when a leg reverts with PoolNotAllowed. The unit tests run on a counting
// stand-in node (fakeAllowlistNode, paired with its real counterpart in counterparts.json); the REAL test runs live.snapshot
// against the real ChronosFlashArbV2 bytecode on the local EVM over HTTP and counts every RPC call before and after.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { ethers } = require('ethers');

const CI = require('../lib/contractinfo.cjs');
const CIF = new ethers.Interface(CI.ABI);

/**
 * A node that answers only what contractinfo.read and the event look ask: the five getters, the per-factory and
 * per-Curve-pool allowlist reads, and eth_getLogs over a list of events. Every call is counted, with its blockTag.
 */
function fakeAllowlistNode(state = {}) {
  const s = { vault: '0x' + 'ba'.repeat(20), maxLegs: 5, factories: {}, curve: {}, events: [], head: 100, failLogs: false, failCalls: false, ...state };
  const n = { calls: 0, logs: 0, tags: [], s };
  n.call = async (tx) => {
    n.calls++; n.tags.push(tx.blockTag);
    if (s.failCalls) throw new Error('node down');
    const d = CIF.parseTransaction({ data: tx.data });
    const enc = (v) => CIF.encodeFunctionResult(d.name, v);
    const f = (a) => s.factories[String(a).toLowerCase()] || { allowed: false, fee: 0, lookup: 0 };
    switch (d.name) {
      case 'VAULT': return enc([s.vault]);
      case 'MORPHO': case 'V4': return enc([ethers.ZeroAddress]);
      case 'MAX_LEGS': return enc([s.maxLegs]);
      case 'version': throw Object.assign(new Error('execution reverted'), { code: 'CALL_EXCEPTION' });
      case 'allowedFactories': return enc([f(d.args[0]).allowed]);
      case 'v2FeeBps': return enc([f(d.args[0]).fee]);
      case 'v3Lookup': return enc([f(d.args[0]).lookup]);
      case 'allowedCurvePools': return enc([!!s.curve[String(d.args[0]).toLowerCase()]]);
      case 'maxLoan': return enc([(s.maxLoan || {})[String(d.args[0]).toLowerCase()] || 0n]);
      default: throw new Error('unexpected call ' + d.name);
    }
  };
  n.getLogs = async (q) => {
    n.logs++;
    if (s.failLogs) throw new Error('block range limit exceeded');
    return s.events.filter((e) => e.block >= q.fromBlock && e.block <= q.toBlock && q.topics[0].includes(e.topic));
  };
  n.getBlockNumber = async () => { if (s.failHead) throw new Error('node down'); return s.head; };
  return n;
}

const ADDR = '0x' + '31'.repeat(20);
const F1 = '0x' + 'f1'.repeat(20), F2 = '0x' + 'f2'.repeat(20), CURVE = '0x' + 'c0'.repeat(20);
const MARKETS = [{ id: 'a', kind: 'v3', address: '0x' + 'a1'.repeat(20), factory: F1 }, { id: 'b', kind: 'v2', address: '0x' + 'a2'.repeat(20), factory: F2 }, { id: 'c', kind: 'curve', address: CURVE }];
// one read of the contract above: VAULT, MORPHO, V4, MAX_LEGS, version, one maxLoan per capped asset, 1 Curve pool, 3 per factory × 2
const READ_CALLS = 5 + CI.CAP_ASSETS.length + 1 + 3 * 2;
const fresh = () => { const L = require('../lib/live.cjs'); L.resetContractInfo(); return L; };
const NO_LOGS = { logEveryMs: 1e12 }; // the event look is tested on its own below

test('contractinfo is read once per TTL, not once per block: 200 blocks, one read', async () => {
  const L = fresh(); const n = fakeAllowlistNode({ factories: { [F1]: { allowed: true, fee: 0, lookup: 0 } } });
  let t = 1_000_000;
  const first = await L.contractInfo(n, ADDR, MARKETS, { block: 100, now: t, ...NO_LOGS });
  assert.strictEqual(n.calls, READ_CALLS, 'the first call reads the contract');
  assert.ok(n.tags.every((x) => x === 100), 'a fresh read is pinned to the snapshot block');
  assert.strictEqual(first.factories[F1.toLowerCase()].allowed, true);
  for (let b = 101; b < 300; b++) { t += 250; assert.strictEqual(await L.contractInfo(n, ADDR, MARKETS, { block: b, now: t, ...NO_LOGS }), first); }
  assert.strictEqual(n.calls, READ_CALLS, `199 more blocks inside the hour cost no call (saw ${n.calls - READ_CALLS})`);
  // the daemon's status read (no block) shares the same copy
  assert.strictEqual(await L.contractInfo(n, ADDR, MARKETS, { now: t, ...NO_LOGS }), first);
  assert.strictEqual(n.calls, READ_CALLS);
  // the hour is up: one more read, pinned to that block
  t = 1_000_000 + L.CONTRACT_INFO_TTL_MS;
  await L.contractInfo(n, ADDR, MARKETS, { block: 400, now: t, ...NO_LOGS });
  assert.strictEqual(n.calls, 2 * READ_CALLS, 'the TTL re-reads');
  assert.strictEqual(n.tags[n.tags.length - 1], 400);
  const st = L.contractInfoStatus(t);
  assert.deepStrictEqual(st.reasons, { first: 1, ttl: 1 });
  assert.strictEqual(st.readAtBlock, 400);
});

test('a new contract address or a new market list re-reads at once; another contract\'s copy is never returned', async () => {
  const L = fresh(); const n = fakeAllowlistNode({ factories: { [F1]: { allowed: true, fee: 0, lookup: 0 } } });
  const t = 5_000_000;
  await L.contractInfo(n, ADDR, MARKETS, { block: 10, now: t, ...NO_LOGS });
  const other = '0x' + '32'.repeat(20);
  n.s.factories = {}; // the other contract allows nothing
  const b = await L.contractInfo(n, other, MARKETS, { block: 11, now: t + 1, ...NO_LOGS });
  assert.strictEqual(n.calls, 2 * READ_CALLS, 'the address change re-reads');
  assert.strictEqual(b.factories[F1.toLowerCase()].allowed, false, 'the new address has its own allowlist');
  // same address, a rediscovery added a factory: read again (the old copy cannot answer for it)
  const F3 = '0x' + 'f3'.repeat(20);
  const more = [...MARKETS, { id: 'd', kind: 'v3', address: '0x' + 'a4'.repeat(20), factory: F3 }];
  const c = await L.contractInfo(n, other, more, { block: 12, now: t + 2, ...NO_LOGS });
  assert.strictEqual(n.calls, 3 * READ_CALLS + 3, 'the market change re-reads, the new factory included');
  assert.ok(c.factories[F3.toLowerCase()], 'the new factory is in the copy');
  assert.deepStrictEqual(L.contractInfoStatus().reasons, { first: 1, address: 1, markets: 1 });
  // the same list in a new array (a re-init with the same pools) is the same key: no read
  await L.contractInfo(n, other, more.map((m) => ({ ...m })), { block: 13, now: t + 3, ...NO_LOGS });
  assert.strictEqual(n.calls, 3 * READ_CALLS + 3);
  // a node that does not answer for a new address: contractinfo says kind 1 (no pool-direct legs), never the previous
  // contract's allowlist, and that answer is kept for a minute, not the hour
  n.s.failCalls = true;
  const third = '0x' + '33'.repeat(20);
  const blind = await L.contractInfo(n, third, more, { block: 14, now: t + 4, ...NO_LOGS });
  assert.strictEqual(blind.kind, 1); assert.deepStrictEqual(blind.factories, {});
  const before = n.calls;
  assert.strictEqual(await L.contractInfo(n, third, more, { block: 15, now: t + 5, ...NO_LOGS }), blind);
  assert.strictEqual(n.calls, before, 'not asked again within the minute');
  n.s.failCalls = false;
  const ok = await L.contractInfo(n, third, more, { block: 16, now: t + 4 + 60001, ...NO_LOGS });
  assert.ok(ok && ok.kind === 2, 'after the minute it is read again');
});

test('a read that fails outright for a new contract answers null, never the previous contract\'s allowlist', async () => {
  const L = fresh(); const n = fakeAllowlistNode({ factories: { [F1]: { allowed: true, fee: 0, lookup: 0 } } });
  const a = await L.contractInfo(n, ADDR, MARKETS, { now: 8_000_000, ...NO_LOGS }); // the daemon's status read: pinned to the head
  assert.strictEqual(a.factories[F1.toLowerCase()].allowed, true);
  assert.strictEqual(n.tags[0], 100, 'a read without a snapshot block is pinned to the node\'s head');
  n.s.failHead = true;
  assert.strictEqual(await L.contractInfo(n, '0x' + '34'.repeat(20), MARKETS, { now: 8_000_001, ...NO_LOGS }), null);
  assert.strictEqual(L.contractInfoStatus().readFails, 1);
});

test('a node that blinks during a re-read keeps the v2 copy of the same contract, and tries again after a minute', async () => {
  const L = fresh(); const n = fakeAllowlistNode({ factories: { [F1]: { allowed: true, fee: 0, lookup: 0 } } });
  const t = 7_000_000;
  const a = await L.contractInfo(n, ADDR, MARKETS, { block: 10, now: t, ...NO_LOGS });
  L.invalidateContractInfo('asked');
  n.s.failCalls = true;
  assert.strictEqual(await L.contractInfo(n, ADDR, MARKETS, { block: 11, now: t + 1, ...NO_LOGS }), a, 'the copy stays');
  const c = n.calls;
  assert.strictEqual(await L.contractInfo(n, ADDR, MARKETS, { block: 12, now: t + 2, ...NO_LOGS }), a);
  assert.strictEqual(n.calls, c, 'no retry within the minute');
  n.s.failCalls = false;
  await L.contractInfo(n, ADDR, MARKETS, { block: 13, now: t + 1 + 60000, ...NO_LOGS });
  assert.strictEqual(n.calls, c + READ_CALLS, 'retried after the minute');
  assert.strictEqual(L.contractInfoStatus().readFails, 1);
});

test('an allowlist event (FactorySet, V3LookupSet, CurvePoolSet) re-reads on the next look, without waiting for the hour', async () => {
  const L = fresh(); const n = fakeAllowlistNode();
  let t = 9_000_000;
  const a = await L.contractInfo(n, ADDR, MARKETS, { block: 1000, now: t, logEveryMs: 15000 });
  assert.strictEqual(a.curvePools[CURVE.toLowerCase()], false);
  // quiet blocks: one eth_getLogs per look (at most every 15 s), no read
  for (let b = 1001; b <= 1120; b++) { t += 250; await L.contractInfo(n, ADDR, MARKETS, { block: b, now: t, logEveryMs: 15000 }); }
  assert.strictEqual(n.calls, READ_CALLS, 'no re-read while no event came');
  assert.strictEqual(n.logs, 2, `120 blocks over 30 s cost two eth_getLogs (saw ${n.logs})`);
  assert.strictEqual(L.contractInfoStatus().checkedToBlock, 1120, 'the look covered every block up to the one it was asked about');
  // the owner allows the Curve pool at block 1130
  n.s.curve[CURVE.toLowerCase()] = true;
  n.s.events.push({ block: 1130, topic: L.ALLOW_TOPICS[2] });
  t += 15000;
  const b = await L.contractInfo(n, ADDR, MARKETS, { block: 1131, now: t, logEveryMs: 15000 });
  assert.strictEqual(b.curvePools[CURVE.toLowerCase()], true, 'the change is seen within one look');
  assert.strictEqual(n.calls, 2 * READ_CALLS);
  assert.strictEqual(n.tags[n.tags.length - 1], 1131, 'the re-read is pinned at or after the event block');
  assert.strictEqual(L.contractInfoStatus().reasons.event, 1);
  // the event's block is not looked at twice
  t += 15000; await L.contractInfo(n, ADDR, MARKETS, { block: 1140, now: t, logEveryMs: 15000 });
  assert.strictEqual(n.calls, 2 * READ_CALLS);
  // a long range is paged in 100-block requests (the narrowest plan's cap)
  t += 15000; await L.contractInfo(n, ADDR, MARKETS, { block: 1390, now: t, logEveryMs: 15000 });
  assert.strictEqual(n.logs, 2 + 1 + 1 + 3, '250 blocks: three pages');
});

test('the event topics are the real contracts\' own events (v2 source, v2 and v3 artifacts)', () => {
  const L = require('../lib/live.cjs');
  for (const rel of [['..', 'contracts', 'v2', 'ChronosFlashArbV2.json'], ['..', 'contracts', 'v3', 'ChronosFlashArbV3.json']]) {
    const j = JSON.parse(fs.readFileSync(path.join(__dirname, ...rel), 'utf8'));
    const I = new ethers.Interface(j.abi);
    assert.deepStrictEqual(['FactorySet', 'V3LookupSet', 'CurvePoolSet'].map((e) => I.getEvent(e).topicHash), L.ALLOW_TOPICS, rel.join('/'));
  }
});

test('a node that refuses eth_getLogs does not re-read on every block; past 2000 unlooked blocks it reads again', async () => {
  const L = fresh(); const n = fakeAllowlistNode({ failLogs: true });
  let t = 20_000_000;
  await L.contractInfo(n, ADDR, MARKETS, { block: 5000, now: t, logEveryMs: 0 });
  for (let b = 5001; b <= 6999; b += 50) { t += 1000; await L.contractInfo(n, ADDR, MARKETS, { block: b, now: t, logEveryMs: 0 }); }
  assert.strictEqual(n.calls, READ_CALLS, 'refused looks do not turn into reads');
  assert.ok(L.contractInfoStatus().logFails >= 30);
  await L.contractInfo(n, ADDR, MARKETS, { block: 7001, now: t + 1000, logEveryMs: 0 });
  assert.strictEqual(n.calls, 2 * READ_CALLS, '2001 blocks unseen: read again');
  assert.strictEqual(L.contractInfoStatus().reasons.gap, 1);
});

test('a leg that reverts with PoolNotAllowed re-reads on the next snapshot, at most once a minute; other reverts do not', async () => {
  const L = fresh(); const n = fakeAllowlistNode();
  const t = 30_000_000;
  await L.contractInfo(n, ADDR, MARKETS, { block: 50, now: t, ...NO_LOGS });
  assert.strictEqual(L.noteLegRevert('Unprofitable(1, 2)', t), false);
  assert.strictEqual(L.noteLegRevert('fresh simulation failed: Slippage()', t), false);
  assert.strictEqual(L.noteLegRevert(undefined, t), false);
  await L.contractInfo(n, ADDR, MARKETS, { block: 51, now: t + 1, ...NO_LOGS });
  assert.strictEqual(n.calls, READ_CALLS);
  assert.strictEqual(L.noteLegRevert('fresh simulation failed: PoolNotAllowed()', t + 2), true);
  await L.contractInfo(n, ADDR, MARKETS, { block: 52, now: t + 3, ...NO_LOGS });
  assert.strictEqual(n.calls, 2 * READ_CALLS, 'the revert re-read');
  assert.strictEqual(L.noteLegRevert('PoolNotAllowed()', t + 4), false, 'a second within the minute is ignored');
  await L.contractInfo(n, ADDR, MARKETS, { block: 53, now: t + 5, ...NO_LOGS });
  assert.strictEqual(n.calls, 2 * READ_CALLS);
  assert.strictEqual(L.noteLegRevert('PoolNotAllowed()', t + 2 + 60000), true, 'after the minute it counts again');
  assert.strictEqual(L.contractInfoStatus().reasons.revert, 1);
});

test('concurrent callers share one read', async () => {
  const L = fresh(); const n = fakeAllowlistNode();
  const r = await Promise.all([1, 2, 3, 4].map(() => L.contractInfo(n, ADDR, MARKETS, { block: 70, now: 40_000_000, ...NO_LOGS })));
  assert.strictEqual(n.calls, READ_CALLS);
  assert.ok(r.every((x) => x === r[0]));
});

test('the daemon uses the shared copy and notes allowlist reverts (no hourly copy of its own)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'daemon.cjs'), 'utf8');
  assert.match(src, /cInfo = await live\.contractInfo\(S\.st\.provider, contract\.address, S\.st\.markets\)/);
  assert.doesNotMatch(src, /contractinfo\.cjs'\)\.read\(/, 'the daemon has no second reader');
  assert.match(src, /if \(!sh\.ok\) live\.noteLegRevert\(sh\.error\)/);
  const live = fs.readFileSync(path.join(__dirname, '..', 'lib', 'live.cjs'), 'utf8');
  assert.doesNotMatch(live, /SNAPINFO/, 'no per-block cache left');
});

// ─────────────────────────────── REAL: the real ChronosFlashArbV2 on the local EVM, every RPC call counted ──────────────
const W = (x) => BigInt(x) * 10n ** 18n, M6 = (x) => BigInt(x) * 10n ** 6n;
async function realWorld() {
  const evm = require('./evm.cjs');
  const C = require('../lib/chain.cjs');
  const s = evm.server({ logging: { quiet: true }, chain: { chainId: 42161, hardfork: 'shanghai' }, wallet: { deterministic: true, totalAccounts: 2 } });
  await s.listen(0);
  const p = await C.connect({ rpcUrl: `http://127.0.0.1:${s.address().port}` }); // metered: p.meter counts every call
  const owner = await p.getSigner(0);
  const art = (dir, name) => JSON.parse(fs.readFileSync(path.join(__dirname, ...dir, name + '.json'), 'utf8'));
  const dep = async (j, ...a) => { const c = await new ethers.ContractFactory(j.abi, j.bytecode, owner).deploy(...a); await c.waitForDeployment(); return c; };
  const fx = (n, ...a) => dep(art(['fixtures', 'v2'], n), ...a);
  const solc = require('solc');
  const out = JSON.parse(solc.compile(JSON.stringify({ language: 'Solidity', sources: { 'M.sol': { content: fs.readFileSync(path.join(__dirname, 'mocks', 'ChainMocks.sol'), 'utf8') } }, settings: { evmVersion: 'paris', outputSelection: { '*': { MockOracle: ['abi', 'evm.bytecode.object'] } } } }))).contracts['M.sol'].MockOracle;
  const oracle = await dep({ abi: out.abi, bytecode: '0x' + out.evm.bytecode.object });
  const A = (c) => c.getAddress();
  const usdc = await fx('MockToken', 'USDC', 6), weth = await fx('MockToken', 'WETH', 18);
  const [U, Wt] = [await A(usdc), await A(weth)];
  await (await oracle.set(U, 100000000n)).wait(); await (await oracle.set(Wt, 200000000000n)).wait();
  const aave = await fx('MockAavePool', 5n), vault = await fx('MockBalancerVaultFull');
  const v3f = await fx('MockV3Factory'), v2f = await fx('MockV2Factory'), tsf = await fx('MockV3FactoryTS');
  const pool = await fx('MockV3Pool', await A(v3f), U, Wt, 500); await v3f.register(U, Wt, 500, await A(pool));
  const pair = await fx('MockV2Pair', await A(v2f), Wt, U, 30n); await v2f.register(Wt, U, await A(pair));
  await weth.mint(await A(pair), W(1000)); await usdc.mint(await A(pair), M6(2_000_000)); await pair.sync();
  const curve = await fx('MockCurvePool', U, Wt, 1n, 1n), curve2 = await fx('MockCurvePool', U, Wt, 1n, 1n);
  const j = art(['..', 'contracts', 'v2'], 'ChronosFlashArbV2');
  const arb = await dep(j, ...require('../lib/deploy.cjs').ctorArgs(j, await A(aave), { vault: await A(vault) }));
  await (await arb.setFactory(await A(v3f), true, 0)).wait(); await (await arb.setFactory(await A(v2f), true, 30)).wait();
  await (await arb.setMaxLoan(U, M6(100_000))).wait();
  const lc = async (c) => (await A(c)).toLowerCase();
  const markets = [
    { id: 'v3', kind: 'v3', fee: 500, address: await lc(pool), factory: await lc(v3f), pair: [U, Wt] },
    { id: 'v2', venueId: 'v2', kind: 'v2', address: await lc(pair), factory: await lc(v2f), pair: [Wt, U] },
    { id: 'cl', kind: 'dromos', address: '0x' + '0c'.repeat(20), factory: await lc(tsf), pair: [U, Wt] },
    { id: 'crv', kind: 'curve', address: await lc(curve), dx: ['1000000', '1000000000000000'], pair: [U, Wt] },
    { id: 'crv2', kind: 'curve', address: await lc(curve2), dx: ['1000000', '1000000000000000'], pair: [U, Wt] },
  ];
  return { s, p, owner, arb, arbA: await A(arb), U, Wt, oracle: await A(oracle), markets, curve: await lc(curve), curve2: await lc(curve2), v3f: await lc(v3f) };
}

test('REAL: live.snapshot on the real ChronosFlashArbV2 over HTTP — RPC calls per block before (read every block) and after (shared copy)', { timeout: 300000 }, async () => {
  const w = await realWorld();
  try {
    // live.cjs reads these at load: the local chain's WETH, and no Morpho or V4 here
    process.env.CHRONOS_WETH = w.Wt.toLowerCase(); process.env.CHRONOS_MORPHO = 'off'; process.env.CHRONOS_UNI_V4 = 'off';
    delete require.cache[require.resolve('../lib/live.cjs')];
    const L = require('../lib/live.cjs'); L.resetContractInfo();
    const st = { provider: w.p, multicall: false, v2Fees: {}, balancer: null, tokenInfo: new Map(), markets: w.markets,
      aave: { oracle: { target: w.oracle }, premiumBps: 5 },
      assets: [{ address: w.U.toLowerCase(), decimals: 6, price8: 0n, flashEnabled: false }, { address: w.Wt.toLowerCase(), decimals: 18, price8: 0n, flashEnabled: false }] };
    const cfg = { envGet: (k) => (k === 'CHRONOS_FLASH_ARB_ADDRESS' ? w.arbA : undefined) };
    const N = 12;
    // two calls are counted on their own, so timing cannot blur the per-block figure: eth_getLogs (the event look, every
    // 15 s at most) and eth_getBlockByNumber (ethers answers getBlock('latest') from its own short cache now and then)
    let logs = 0, heads = 0;
    const send = w.p._send; w.p._send = (pl) => { for (const x of [].concat(pl)) { if (x.method === 'eth_getLogs') logs++; if (x.method === 'eth_getBlockByNumber') heads++; } return send(pl); };
    const looks = [], total = [];
    const run = async (forceRead) => {
      const per = []; const l0 = logs; const m0 = w.p.meter.calls;
      for (let i = 0; i < N; i++) {
        await w.p.send('evm_mine', []);
        if (forceRead) L.invalidateContractInfo('asked'); // the old behaviour: a fresh read at every block
        const c0 = w.p.meter.calls; const g0 = logs, h0 = heads;
        const d = await L.snapshot(cfg, st, w.p);
        per.push(w.p.meter.calls - c0 - (logs - g0) - (heads - h0));
        assert.ok(d.contract && d.contract.kind === 2, 'the snapshot carries the contract\'s allowlists');
        assert.strictEqual(d.contract.factories[w.v3f].allowed, true);
      }
      looks.push(logs - l0); total.push(w.p.meter.calls - m0 - N); // every call of the run but the N evm_mine
      return per;
    };
    const warm = await run(false); // first read + N-1 cached
    const before = await run(true);
    const after = await run(false);
    const _sum = (a) => a.reduce((x, y) => x + y, 0);
    const readCalls = 5 + CI.CAP_ASSETS.length + 2 + 3 * 3; // 5 getters, one maxLoan per capped asset, 2 Curve pools, 3 factories × 3 reads
    assert.ok(before.every((x) => x === before[0]), `before: the same cost every block (${before})`);
    assert.ok(after.every((x) => x === after[0]), `after: the same cost every block (${after})`);
    assert.strictEqual(before[0] - after[0], readCalls, `each block stops paying for the contract read: ${before[0]} → ${after[0]} calls`);
    assert.strictEqual(warm[0] - warm[1], readCalls, 'the first snapshot reads once, the next ones do not');
    // what the report quotes
    const line = `REAL allowcache: ${N} blocks · before ${total[1]} RPC calls (${before[0]}/block + head reads; ${readCalls} per block the contract read) · after ${total[2]} (${after[0]}/block + head reads + ${looks[2]} eth_getLogs) · contract-read calls ${N * readCalls} → 0 · all calls ${Math.round(100 * (1 - total[2] / total[1]))}% fewer`;
    console.log(line);
    if (process.env.ALLOWCACHE_REPORT) fs.writeFileSync(process.env.ALLOWCACHE_REPORT, JSON.stringify({ N, before, after, warm, readCalls, total: { warm: total[0], before: total[1], after: total[2] }, getLogs: { warm: looks[0], before: looks[1], after: looks[2] } }) + '\n');

    // the owner allows a Curve pool: the contract's own CurvePoolSet event re-reads on the next look
    assert.strictEqual((await L.snapshot(cfg, st, w.p)).contract.curvePools[w.curve], false);
    await (await w.arb.setCurvePool(w.curve, true)).wait();
    const head = Number(await w.p.send('eth_blockNumber', [])); // the node's own head (ethers caches getBlockNumber briefly)
    const seen = await L.contractInfo(w.p, w.arbA, st.markets, { block: head, logEveryMs: 0 });
    assert.strictEqual(seen.curvePools[w.curve], true, 'the real event was found by eth_getLogs and the copy re-read');
    assert.strictEqual(L.contractInfoStatus().reasons.event, 1);
    assert.strictEqual((await L.snapshot(cfg, st, w.p)).contract.curvePools[w.curve], true, 'the snapshot now builds Curve legs for it');

    // a real PoolNotAllowed from the contract (a Curve leg through the pool it does not allow) re-reads on the next snapshot
    const SH = require('../lib/shadow.cjs');
    const legs = [{ dex: 4, target: w.curve2, tokenOut: w.Wt, fee: 1, minOut: 0 }, { dex: 4, target: w.curve, tokenOut: w.U, fee: 256, minOut: 0 }];
    let err = null;
    try { await w.arb.execute.staticCall(0, w.U, M6(1000), 1n, 2n ** 40n, legs); } catch (e) { err = SH.decodeError(e); }
    assert.match(String(err), /PoolNotAllowed/, `the contract itself refused the leg (${err})`);
    const reads0 = L.contractInfoStatus().reads;
    assert.strictEqual(L.noteLegRevert('fresh simulation failed: ' + err), true);
    await L.snapshot(cfg, st, w.p);
    assert.strictEqual(L.contractInfoStatus().reads, reads0 + 1);
    assert.strictEqual(L.contractInfoStatus().reasons.revert, 1);
  } finally {
    w.p.destroy();
    await w.s.close();
  }
});

test('REAL: on Arbitrum One the live contract\'s allowlists are read once and then served from the copy', { skip: process.env.ARB_RPC_URL ? false : 'ARB_RPC_URL is not set in this environment: the live Arbitrum read cannot run here (it runs wherever the engine has its node)' }, async () => {
  const C = require('../lib/chain.cjs'); const L = fresh();
  const p = await C.connect({ rpcUrl: process.env.ARB_RPC_URL });
  try {
    const head = await p.getBlockNumber();
    const a = await L.contractInfo(p, '0x31837899Aa8e17a5EF802A17e86149216545D076', [], { block: head });
    assert.ok(a && a.kind >= 2, 'the live contract is v2 or later');
    const c0 = p.meter.calls;
    for (let b = 1; b <= 5; b++) await L.contractInfo(p, '0x31837899Aa8e17a5EF802A17e86149216545D076', [], { block: head + b, logEveryMs: 1e12 });
    assert.strictEqual(p.meter.calls - c0, 0, 'five later blocks cost no call');
  } finally { p.destroy(); }
});
