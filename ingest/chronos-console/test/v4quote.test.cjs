// PURPOSE: V4quote.test module or file in chronos-console.
'use strict';
// Uniswap V4 quote-only pools (lib/v4.cjs discoverQuoteOnly): found from the PoolManager's Initialize logs, read through
// StateView at one block, quoted by V4Quoter through eth_call, marked executable:false + quoteOnly:true, and refused by
// every encoder. Stand-ins: fakeV4Chain plays the PoolManager (code, Initialize logs), StateView and V4Quoter from the
// recorded Arbitrum One answers in test/fixtures/v4-arb-weth-usdc-500.json; their real counterpart is
// `chronos verify-real v4-quote` (lib/realcheck.cjs), which asks the real three contracts at one block.
const test = require('node:test');
const assert = require('node:assert');
const { ethers } = require('ethers');
const V4 = require('../lib/v4.cjs');
const FX = require('./fixtures/v4-arb-weth-usdc-500.json');

const ZERO = ethers.ZeroAddress;
const WETH = FX.key.currency0;
const USDC = FX.key.currency1;
const ARB = '0x912CE59144191C1204E64559FE8253a0e49E6548';
const HOOK = '0x00000000000000000000000000000000000a0040';
const VENUE = { id: 'uniswap_v4', kind: 'v4', poolManager: FX.poolManager, stateView: FX.stateView, quoter: FX.quoter, initFromBlock: 1000, initLogSpan: 100, initLogMinSpan: 25, initLogChunks: 50 };
const PMI = new ethers.Interface(['event Initialize(bytes32 indexed id, address indexed currency0, address indexed currency1, uint24 fee, int24 tickSpacing, address hooks, uint160 sqrtPriceX96, int24 tick)']);
const SVI = new ethers.Interface(['function poolManager() view returns (address)', 'function getSlot0(bytes32) view returns (uint160,int24,uint24,uint24)', 'function getLiquidity(bytes32) view returns (uint128)']);
const QI = new ethers.Interface(['function quoteExactInputSingle(((address,address,uint24,int24,address),bool,uint128,bytes)) returns (uint256,uint256)']);

const sorted = (a, b) => (BigInt(a) < BigInt(b) ? [a, b] : [b, a]);
const keyOf = (a, b, fee, ts, hooks = ZERO) => { const [c0, c1] = sorted(a, b); return { currency0: c0, currency1: c1, fee, tickSpacing: ts, hooks }; };
/**
 * The PoolManager's own id for a key (PoolIdLibrary.toId), computed here and not through lib/v4: the chain hashes every
 * key it initializes, including dynamic-fee and hooked keys that V4.poolId refuses to build.
 */
const chainId = (k) => ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(['address', 'address', 'uint24', 'int24', 'address'], [k.currency0, k.currency1, k.fee, k.tickSpacing, k.hooks]));
/** a real-shaped Initialize log for this key (id = its hash, unless `id` is given) */
const initLog = (k, block, id = null) => {
  const e = PMI.encodeEventLog(PMI.getEvent('Initialize'), [id || chainId(k), k.currency0, k.currency1, k.fee, k.tickSpacing, k.hooks, 79228162514264337593543950336n, 0]);
  return { ...e, address: FX.poolManager, blockNumber: block };
};

/**
 * The PoolManager + StateView + V4Quoter, answering as the recorded Arbitrum One block did for WETH/USDC 0.05%.
 * pools: poolId → { slot0 (hex), liquidity (hex) } for other pools. logs: Initialize logs by block. refuseOver: a
 * window wider than this is refused (as a capped node does). backPointer: what StateView/V4Quoter answer to poolManager().
 */
function fakeV4Chain({ logs = [], pools = {}, refuseOver = Infinity, backPointer = FX.poolManager, quoterBack = null, head = 1500, noCodeAt = null } = {}) {
  const seen = { getLogs: [], calls: [] };
  const state = { [FX.poolId]: { slot0: FX.multicall.getSlot0, liquidity: FX.multicall.getLiquidity }, ...pools };
  const answer = (to, data) => {
    const t = String(to).toLowerCase(); seen.calls.push({ to: t, sel: data.slice(0, 10) });
    if (data.slice(0, 10) === SVI.getFunction('poolManager').selector) return ethers.AbiCoder.defaultAbiCoder().encode(['address'], [t === FX.quoter.toLowerCase() && quoterBack ? quoterBack : backPointer]);
    if (t === FX.stateView.toLowerCase()) {
      const id = SVI.decodeFunctionData(data.slice(0, 10) === SVI.getFunction('getSlot0').selector ? 'getSlot0' : 'getLiquidity', data)[0];
      const s = state[String(id).toLowerCase()];
      if (!s) return data.slice(0, 10) === SVI.getFunction('getSlot0').selector ? '0x' + '00'.repeat(128) : '0x' + '00'.repeat(32);
      return data.slice(0, 10) === SVI.getFunction('getSlot0').selector ? s.slot0 : s.liquidity;
    }
    if (t === FX.quoter.toLowerCase()) {
      const p = QI.decodeFunctionData('quoteExactInputSingle', data)[0];
      const id = V4.poolId({ currency0: p[0][0], currency1: p[0][1], fee: Number(p[0][2]), tickSpacing: Number(p[0][3]), hooks: p[0][4] });
      if (id !== FX.poolId) throw Object.assign(new Error('execution reverted'), { data: '0x' });
      if (p[1] === true && BigInt(p[2]) === BigInt(FX.multicall.quoteWethIn.exactAmount)) return FX.multicall.quoteWethIn.return;
      if (p[1] === false && BigInt(p[2]) === BigInt(FX.multicall.quoteUsdcIn.exactAmount)) return FX.multicall.quoteUsdcIn.return;
      throw Object.assign(new Error('execution reverted'), { data: '0x' });
    }
    throw Object.assign(new Error('execution reverted'), { data: '0x' });
  };
  const provider = {
    async getCode(a) { return noCodeAt && String(a).toLowerCase() === noCodeAt.toLowerCase() ? '0x' : '0x6080'; },
    async call({ to, data }) { return answer(to, data); },
    async getBlockNumber() { return head; },
    async getLogs(f) {
      seen.getLogs.push({ fromBlock: f.fromBlock, toBlock: f.toBlock });
      if (f.toBlock - f.fromBlock + 1 > refuseOver) throw new Error('query exceeds max block range');
      const t2 = new Set(f.topics[2].map((x) => x.toLowerCase())), t3 = new Set(f.topics[3].map((x) => x.toLowerCase()));
      return logs.filter((l) => l.blockNumber >= f.fromBlock && l.blockNumber <= f.toBlock && l.topics[0] === f.topics[0] && t2.has(l.topics[2].toLowerCase()) && t3.has(l.topics[3].toLowerCase()));
    },
  };
  const call = async (to, data) => { try { return { ok: true, data: answer(to, data) }; } catch (_) { return { ok: false, data: '0x' }; } };
  return { provider, call, seen };
}

test('the recorded quoter answers are reproduced to the unit by StateView state with the full swap fee (lp + protocol)', () => {
  const s = SVI.decodeFunctionResult('getSlot0', FX.multicall.getSlot0);
  const st = { sqrtPriceX96: BigInt(s[0]), tick: Number(s[1]), protocolFee: Number(s[2]), lpFee: Number(s[3]), liquidity: BigInt(SVI.decodeFunctionResult('getLiquidity', FX.multicall.getLiquidity)[0]) };
  assert.strictEqual(V4.swapFeePips(st.protocolFee, st.lpFee, true), 625, 'lpFee 500 + protocol 125 (low 12 bits)');
  assert.strictEqual(V4.swapFeePips(st.protocolFee, st.lpFee, false), 625, 'lpFee 500 + protocol 125 (high 12 bits)');
  assert.strictEqual(V4.swapFeePips(0, 3000, true), 3000, 'no protocol fee: the lp fee alone');
  assert.strictEqual(V4.swapFeePips((100 << 12) | 0, 3000, false), 100 + 3000 - Math.floor((100 * 3000) / 1e6));
  const realW = V4.decodeQuote(FX.multicall.quoteWethIn.return), realU = V4.decodeQuote(FX.multicall.quoteUsdcIn.return);
  assert.strictEqual(V4.localQuote(st, true, BigInt(FX.multicall.quoteWethIn.exactAmount)), realW);
  assert.strictEqual(V4.localQuote(st, false, BigInt(FX.multicall.quoteUsdcIn.exactAmount)), realU);
  assert.ok(V4.withinFee(realW, realW, 625) && V4.withinFee((realW * 10003n) / 10000n, realW, 625), 'inside 625 pips');
  assert.ok(!V4.withinFee((realW * 101n) / 100n, realW, 625), 'one percent off is outside the fee');
  assert.ok(!V4.withinFee(null, realW, 625) && !V4.withinFee(realW, null, 625));
});

test('a key the contract family cannot trade is refused with its reason', () => {
  assert.strictEqual(V4.refuseKey(FX.key), null, 'hookless static-fee WETH/USDC is kept');
  assert.match(V4.refuseKey({ ...FX.key, hooks: HOOK }), /hooked/);
  assert.match(V4.refuseKey({ ...FX.key, fee: V4.DYNAMIC_FEE_FLAG }), /dynamic-fee/);
  assert.match(V4.refuseKey(keyOf(ZERO, USDC, 500, 10)), /native-ETH/);
  assert.match(V4.refuseKey({ ...FX.key, currency0: USDC, currency1: WETH }), /not sorted/);
  assert.match(V4.refuseKey({ ...FX.key, tickSpacing: 0 }), /tickSpacing/);
});

test('Initialize logs: kept only when the id is the key hash, the pool is hookless and static, and both currencies are scan tokens', () => {
  const good = keyOf(WETH, ARB, 3000, 60);
  const logs = [initLog(good, 1100), initLog(keyOf(WETH, ARB, 500, 10, HOOK), 1101), initLog(keyOf(WETH, USDC, V4.DYNAMIC_FEE_FLAG, 60), 1102),
    initLog(keyOf(WETH, USDC, 100, 1), 1103, '0x' + 'ab'.repeat(32)), initLog(keyOf(WETH, '0x' + '11'.repeat(20), 500, 10), 1104), { topics: ['0x' + '00'.repeat(32)], data: '0x' }];
  const { kept, refused } = V4.classifyInitLogs(logs, [WETH, USDC, ARB]);
  assert.deepStrictEqual(kept.map((k) => k.poolId), [V4.poolId(good)]);
  assert.strictEqual(kept[0].block, 1100);
  const why = refused.map((r) => r.why).join(' | ');
  assert.match(why, /hooked/); assert.match(why, /dynamic-fee/); assert.match(why, /not the hash of the logged key/); assert.match(why, /unreadable log/);
  assert.ok(!refused.some((r) => r.key && [r.key.currency0, r.key.currency1].includes(ethers.getAddress('0x' + '11'.repeat(20)))), 'a pool outside the scan tokens is not considered at all');
  const f = V4.initLogFilter(FX.poolManager, [USDC, WETH, ZERO]);
  assert.strictEqual(f.topics[0], V4.INITIALIZE_TOPIC);
  assert.strictEqual(f.topics[1], null);
  assert.deepStrictEqual(f.topics[2], [WETH, USDC].map((a) => '0x' + a.toLowerCase().slice(2).padStart(64, '0')).sort());
  assert.throws(() => V4.initLogFilter(FX.poolManager, [WETH]), /fewer than two/);
});

test('a dynamic-fee Initialize log is refused as dynamic-fee, never thrown out of discovery; V4.poolId stays strict', () => {
  const dyn = keyOf(WETH, USDC, V4.DYNAMIC_FEE_FLAG, 60);
  assert.throws(() => V4.poolId(dyn), /fee is in pips/, 'poolId never builds an id for a key this engine cannot quote');
  assert.strictEqual(V4.keyHash(dyn), chainId(dyn), 'keyHash is the chain\'s own hash of the key as logged');
  assert.strictEqual(V4.keyHash(keyOf(WETH, USDC, 500, 10)), V4.poolId(keyOf(WETH, USDC, 500, 10)), 'same hash as poolId for a key poolId accepts');
  assert.strictEqual(V4.keyHash({ ...dyn, tickSpacing: 1 << 23 }), null, 'a field that does not fit its word gives null, never a throw');
  assert.throws(() => V4.poolId({ ...keyOf(WETH, USDC, 500, 10), tickSpacing: 1 << 23 }), /int24/, 'poolId refuses a tickSpacing over int24');
  const good = keyOf(WETH, ARB, 3000, 60);
  let r; assert.doesNotThrow(() => { r = V4.classifyInitLogs([initLog(dyn, 1102), initLog(good, 1103)], [WETH, USDC, ARB]); });
  assert.deepStrictEqual(r.kept.map((k) => k.poolId), [chainId(good)], 'the pool after the dynamic-fee log is still found');
  assert.strictEqual(r.refused.length, 1);
  assert.match(r.refused[0].why, /dynamic-fee/);
  assert.strictEqual(r.refused[0].poolId, chainId(dyn));
});

test('the log read narrows a refused window, stops below the minimum, never counts a failed window as read, and caps windows per call', async () => {
  const { provider, seen } = fakeV4Chain({ refuseOver: 30 });
  const filter = V4.initLogFilter(FX.poolManager, [WETH, USDC]);
  const r = await V4.scanInitLogs({ getLogs: (x) => provider.getLogs(x), filter, fromBlock: 1, toBlock: 200, span: 100, minSpan: 25, maxChunks: 3 });
  assert.strictEqual(r.span, 25, 'halved 100 → 50 → 25 and read at 25');
  assert.strictEqual(r.scannedTo, 75, 'three windows of 25 blocks');
  assert.strictEqual(r.complete, false);
  assert.strictEqual(r.stopped, null);
  assert.ok(seen.getLogs.filter((w) => w.toBlock - w.fromBlock + 1 === 25).length === 3);
  const s = await V4.scanInitLogs({ getLogs: (x) => provider.getLogs(x), filter, fromBlock: 1, toBlock: 200, span: 100, minSpan: 60, maxChunks: 3 });
  assert.match(s.stopped, /refused a 100-block window/);
  assert.strictEqual(s.scannedTo, 0, 'nothing answered: nothing counts as read');
  const all = await V4.scanInitLogs({ getLogs: (x) => provider.getLogs(x), filter, fromBlock: 1, toBlock: 50, span: 25, minSpan: 25, maxChunks: 9 });
  assert.ok(all.complete && all.scannedTo === 50);
});

test('V4Quoter calldata is the released struct shape, for a quote-only market only, inside uint128, for its own tokens', async () => {
  const m = { id: 'uniswap_v4:q:x', kind: 'v4', quoteOnly: true, pair: [WETH, USDC], fee: 500, tickSpacing: 10, poolId: FX.poolId };
  const data = V4.quoteCall(m, WETH, USDC, 10n ** 16n);
  assert.strictEqual(data.slice(0, 10), ethers.id('quoteExactInputSingle(((address,address,uint24,int24,address),bool,uint128,bytes))').slice(0, 10));
  const p = QI.decodeFunctionData('quoteExactInputSingle', data)[0];
  assert.deepStrictEqual([p[0][0], p[0][1], Number(p[0][2]), Number(p[0][3]), p[0][4], p[1], BigInt(p[2]), p[3]], [WETH, USDC, 500, 10, ZERO, true, 10n ** 16n, '0x']);
  assert.strictEqual(QI.decodeFunctionData('quoteExactInputSingle', V4.quoteCall(m, USDC, WETH, 5n))[0][1], false, 'USDC in is oneForZero');
  assert.strictEqual(V4.quoteCall({ ...m, quoteOnly: false }, WETH, USDC, 1n), null, 'a listed (sendable) pool keeps its own path');
  assert.strictEqual(V4.quoteCall(m, WETH, ARB, 1n), null, 'a token outside the key');
  assert.strictEqual(V4.quoteCall(m, WETH, USDC, V4.MAX_U128 + 1n), null, 'above uint128');
  assert.strictEqual(V4.quoteCall(m, WETH, USDC, 0n), null);
  assert.strictEqual(V4.quoteCall({ ...m, hooks: HOOK }, WETH, USDC, 1n), null, 'a hooked key');
  assert.strictEqual(V4.quoteCall({ ...m, poolId: '0x' + 'cd'.repeat(32) }, WETH, USDC, 1n), null, 'a poolId that is not its key');
  // the kept quoteWithQuoter uses the same released shape (the 4-argument shape reverts with 0x on the real quoter)
  let sent = null;
  const out = await V4.quoteWithQuoter(async (to, d) => { sent = d; return { ok: true, data: FX.multicall.quoteWethIn.return }; }, FX.quoter, { currency0: USDC, currency1: WETH, fee: 500, tickSpacing: 10 }, true, 10n ** 16n);
  assert.strictEqual(sent.slice(0, 10), data.slice(0, 10));
  assert.strictEqual(QI.decodeFunctionData('quoteExactInputSingle', sent)[0][0][0], WETH, 'the currencies are sorted');
  assert.strictEqual(out, V4.decodeQuote(FX.multicall.quoteWethIn.return));
});

test('quote vs state at one block: the real comparison the v4-quote check makes, against the recorded chain', async () => {
  const { call } = fakeV4Chain();
  const rows = await V4.quoteVsState({ call, venue: VENUE, key: FX.key, amounts: [{ zeroForOne: true, amountIn: 10n ** 16n }, { zeroForOne: false, amountIn: 10n ** 7n }] });
  assert.deepStrictEqual(rows.map((r) => r.ok), [true, true]);
  assert.deepStrictEqual(rows.map((r) => r.real), [V4.decodeQuote(FX.multicall.quoteWethIn.return), V4.decodeQuote(FX.multicall.quoteUsdcIn.return)]);
  assert.deepStrictEqual(rows.map((r) => r.feePips), [625, 625]);
  const none = await V4.quoteVsState({ call: async () => ({ ok: false, data: '0x' }), venue: VENUE, key: FX.key, amounts: [{ zeroForOne: true, amountIn: 1n }] });
  assert.strictEqual(none[0].ok, false, 'no answer is a failure, never a pass');
});

test('the three addresses are asked on chain before anything is discovered', async () => {
  assert.deepStrictEqual(await V4.checkAddresses(fakeV4Chain().provider, VENUE), { ok: true });
  assert.match((await V4.checkAddresses(fakeV4Chain({ backPointer: ARB }).provider, VENUE)).why, /StateView\.poolManager\(\)/);
  assert.match((await V4.checkAddresses(fakeV4Chain({ quoterBack: ARB }).provider, VENUE)).why, /V4Quoter\.poolManager\(\)/);
  assert.match((await V4.checkAddresses(fakeV4Chain({ noCodeAt: FX.stateView }).provider, VENUE)).why, /no code at/);
  const bad = fakeV4Chain({ backPointer: ARB });
  await assert.rejects(V4.discoverQuoteOnly({ provider: bad.provider, call: bad.call, venue: VENUE, tokens: [WETH, USDC] }), /discovery refused/);
  assert.strictEqual(bad.seen.getLogs.length, 0, 'no log is read for a venue whose addresses do not check out');
  assert.strictEqual(V4.status().ok, false);
});

test('discovery: markets are quote-only and never executable, listed pools are left alone, empty or fee-changed pools are not markets, and the cursor is kept', async () => {
  const fs = require('fs'); const os = require('os'); const path = require('path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-v4q-')); const cacheFile = path.join(dir, 'v4_init_logs.json');
  const empty = keyOf(WETH, ARB, 3000, 60), changed = keyOf(USDC, ARB, 500, 10), listed = keyOf(WETH, USDC, 100, 1);
  const word = (n) => '0x' + BigInt(n).toString(16).padStart(64, '0');
  const pools = {
    // lpFee equal to its key's 3000, so only the zero liquidity keeps it out (not the fee check)
    [V4.poolId(empty)]: { slot0: FX.multicall.getSlot0.slice(0, 194) + word(3000).slice(2), liquidity: word(0) },
    [V4.poolId(changed)]: { slot0: FX.multicall.getSlot0.slice(0, 194) + word(3000).slice(2), liquidity: FX.multicall.getLiquidity },
    [V4.poolId(listed)]: { slot0: FX.multicall.getSlot0.slice(0, 194) + word(100).slice(2), liquidity: FX.multicall.getLiquidity },
  };
  const logs = [initLog(FX.key, 1050), initLog(empty, 1060), initLog(changed, 1070), initLog(listed, 1080), initLog(keyOf(WETH, USDC, 3000, 60, HOOK), 1090)];
  const ch = fakeV4Chain({ logs, pools, head: 1200 });
  const r = await V4.discoverQuoteOnly({ provider: ch.provider, call: ch.call, venue: VENUE, tokens: [WETH, USDC, ARB], cacheFile, exclude: new Set([V4.poolId(listed)]) });
  assert.deepStrictEqual(r.markets.map((m) => m.poolId), [FX.poolId], 'only the WETH/USDC 0.05% pool: initialized, holding liquidity, lpFee equal to its key');
  const m = r.markets[0];
  assert.strictEqual(m.executable, false); assert.strictEqual(m.quoteOnly, true); assert.strictEqual(m.kind, 'v4');
  assert.deepStrictEqual([m.fee, m.tickSpacing, m.pair, m.quoter, m.address], [500, 10, [WETH, USDC], FX.quoter, FX.poolManager.toLowerCase()]);
  assert.match(r.refused.map((x) => x.why).join(' | '), /live lpFee 3000 differs/);
  assert.match(r.refused.map((x) => x.why).join(' | '), /hooked/);
  assert.ok(!r.refused.some((x) => x.poolId === V4.poolId(empty)), 'an empty pool is simply not a market yet, not refused');
  assert.ok(r.logs.complete && r.logs.scannedTo === 1200);
  assert.strictEqual(ch.seen.getLogs[0].fromBlock, 1000, 'the first read starts at initFromBlock');
  // a second discovery reads only the new blocks, and keeps what the first one found
  const ch2 = fakeV4Chain({ logs, pools, head: 1300 });
  const r2 = await V4.discoverQuoteOnly({ provider: ch2.provider, call: ch2.call, venue: VENUE, tokens: [WETH, USDC, ARB], cacheFile, exclude: new Set([V4.poolId(listed)]) });
  assert.strictEqual(ch2.seen.getLogs[0].fromBlock, 1201, 'incremental: from the cursor');
  assert.deepStrictEqual(r2.markets.map((x) => x.poolId), [FX.poolId]);
  assert.ok(V4.status().ok && V4.status().markets === 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('no encoder and no contract read can make a quote-only pool sendable', () => {
  const CI = require('../lib/contractinfo.cjs');
  const E = require('../lib/engine.cjs');
  const PM = FX.poolManager.toLowerCase();
  const q = { id: 'uniswap_v4:q:fc7b3ad1', venueId: 'uniswap_v4', kind: 'v4', quoteOnly: true, executable: false, fee: 500, tickSpacing: 10, poolId: FX.poolId, pair: [WETH, USDC], poolManager: PM, address: PM };
  const contract = { kind: 3, v4: PM, factories: {}, curvePools: {} };
  assert.strictEqual(CI.legMode(contract, { ...q, quoteOnly: false }), 'pool', 'the same pool, listed, is a pool leg on a v3 contract with this manager');
  assert.strictEqual(CI.legMode(contract, q), 'none');
  assert.strictEqual(CI.blocked(contract, q), null, 'no owner call makes it sendable');
  const CFG = { MIN_NET_PROFIT_USD: 0.01, MAX_SLIPPAGE_BPS: 50, MIN_PROFIT_CAPTURE_BPS: 5000, DEADLINE_SECONDS: 3 };
  assert.throws(() => E.buildRunParams({ asset: USDC, tokenB: WETH, amount: 1000n, cand: { contractProfit: 100n, premium: 0n, outs: [900n, 1100n] }, route: { markets: [q, q], path: [USDC, WETH, USDC] }, cfg: CFG, assetPrice8: 100000000n, decimals: 6, nowSec: 1000, contract, source: 1 }), /quote-only V4 pool is never encoded/);
  const ENC = require('../lib/encode.cjs');
  assert.throws(() => ENC.build({ route: { markets: [q, q], path: [USDC, WETH, USDC] }, lender: 'aave_v3', asset: USDC, amount: 1000n, minProfit: 1n, nowSec: 1000, contract }), /quote-only V4 pool is never encoded/);
});

test('the scan quotes a quote-only pool through V4Quoter by eth_call at its block', async () => {
  const C = require('../lib/chain.cjs');
  const { call, seen } = fakeV4Chain();
  const counter = { n: 0, fail: 0 };
  const quote = C.makeQuoter(null, counter, { call });
  const m = { id: 'uniswap_v4:q:fc7b3ad1', venueId: 'uniswap_v4', kind: 'v4', quoteOnly: true, executable: false, fee: 500, tickSpacing: 10, poolId: FX.poolId, pair: [WETH, USDC], poolManager: FX.poolManager, quoter: FX.quoter };
  assert.strictEqual(await quote(m, WETH, USDC, 10n ** 16n), V4.decodeQuote(FX.multicall.quoteWethIn.return));
  assert.ok(seen.calls.some((c) => c.to === FX.quoter.toLowerCase()), 'asked the quoter');
  assert.strictEqual(await quote(m, WETH, USDC, 12345n), null, 'a reverted quote is no quote, never zero');
  assert.deepStrictEqual([counter.n, counter.fail], [2, 1]);
});

test('routes that needed a quote-only pool are counted apart: never approved, never in the verdict', () => {
  const S = require('../lib/scan.cjs');
  const { Session } = require('../lib/session.cjs');
  const leg = (over) => ({ market: 'm', venue: 'uniswap_v3', routeReady: true, ...over });
  const cand = (over) => ({ approved: false, borrowSymbol: 'USDC', otherSymbol: 'WETH', buyOn: 'a', sellOn: 'b', legsCount: 2, path: ['USDC', 'WETH', 'USDC'], netUsd: 2, floorUsd: 0.5, amountUsd: 100, legs: [leg({ market: 'uniswap_v4:q:1', venue: 'uniswap_v4', routeReady: false, quoteOnly: true }), leg({})], ...over });
  const counts = cand({});
  const otherBlocked = cand({ buyOn: 'c', legs: [leg({ market: 'uniswap_v4:q:1', venue: 'uniswap_v4', routeReady: false, quoteOnly: true }), leg({ routeReady: false })] });
  const costBar = cand({ buyOn: 'd', gateRejected: 'cost bar: edge below the bar' });
  const belowFloor = cand({ buyOn: 'e', netUsd: 0.2 });
  const plain = cand({ buyOn: 'f', legs: [leg({}), leg({})] });
  const ind = S.v4QuoteOnlyOf([counts, otherBlocked, costBar, belowFloor, plain], { ok: true });
  assert.deepStrictEqual([ind.routes, ind.counted, ind.sumNetUsd], [4, 1, 2]);
  assert.deepStrictEqual(ind.best.pools, ['uniswap_v4:q:1']);
  assert.strictEqual(plain.v4QuoteOnly, undefined);
  assert.deepStrictEqual([otherBlocked.v4QuoteOnly.counts, costBar.v4QuoteOnly.counts, belowFloor.v4QuoteOnly.counts], [false, false, false]);
  const s = new Session();
  s.add({ blockNumber: 1, candidates: [counts, otherBlocked] });
  s.add({ blockNumber: 2, candidates: [counts] });               // the same route still open: one episode
  s.add({ blockNumber: 3, candidates: [] });
  s.add({ blockNumber: 4, candidates: [counts] });               // reopened: a second episode
  const sum = s.summary({ GO_MIN_EPISODES: 1, GO_MIN_DISTINCT_BLOCKS: 1, GO_MIN_USD_PER_DAY: 0 });
  assert.strictEqual(sum.v4QuoteOnly.episodes, 2);
  assert.strictEqual(sum.v4QuoteOnly.sumNetUsd, 4);
  assert.strictEqual(sum.v4QuoteOnly.inVerdict, false);
  assert.strictEqual(sum.episodes, 0, 'not one of them is an approved episode');
});
