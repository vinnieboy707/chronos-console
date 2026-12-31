// PURPOSE: Chain.test module or file in chronos-console.
'use strict';
// Exercises lib/chain.cjs (the real ethers code the scanner uses on mainnet) against stand-in contracts on a local chain,
// then feeds those REAL ethers quotes through runScan end to end. Proves the wiring; says nothing about mainnet prices.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const solc = require('solc');
const evm = require('./evm.cjs');
const { ethers } = require('ethers');
const C = require('../lib/chain.cjs');
const { runScan } = require('../lib/scan.cjs');

function compile() {
  const src = fs.readFileSync(path.join(__dirname, 'mocks', 'ChainMocks.sol'), 'utf8');
  const out = JSON.parse(solc.compile(JSON.stringify({ language: 'Solidity', sources: { 'M.sol': { content: src } }, settings: { evmVersion: 'paris', optimizer: { enabled: false }, outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } } } })));
  const errs = (out.errors || []).filter((e) => e.severity === 'error'); if (errs.length) throw new Error(errs[0].formattedMessage);
  return out.contracts['M.sol'];
}

test('chain.cjs against local mocks: Aave reads, venue validation, pool discovery, quotes, full scan', async () => {
  const eth = evm.provider({ logging: { quiet: true }, chain: { chainId: 42161, hardfork: 'shanghai' }, wallet: { deterministic: true, totalAccounts: 4 } });
  const bp = new ethers.BrowserProvider(eth); const signer = await bp.getSigner(0);
  const art = compile();
  const dep = async (n, ...a) => { const f = new ethers.ContractFactory(art[n].abi, '0x' + art[n].evm.bytecode.object, signer); const c = await f.deploy(...a); await c.waitForDeployment(); return c; };
  const addr = (c) => c.getAddress();

  const usdc = await dep('MockERC20', 'USDC', 6), weth = await dep('MockERC20', 'WETH', 18);
  const aav = await dep('MockAave'), oracle = await dep('MockOracle'), ap = await dep('MockAP', await addr(oracle));
  await aav.setProvider(await addr(ap));
  const FLASH = (1n << 56n) | (1n << 63n);
  const aTokU = ethers.Wallet.createRandom().address, aTokW = ethers.Wallet.createRandom().address;
  await usdc.mint(aTokU, 5_000_000n * 10n ** 6n); await weth.mint(aTokW, 1000n * 10n ** 18n);
  await aav.add(await addr(usdc), FLASH, aTokU); await aav.add(await addr(weth), FLASH, aTokW);
  await oracle.set(await addr(usdc), 100000000n); await oracle.set(await addr(weth), 200000000000n);

  // venues: one V3 (uniswap-like), one V2-style
  const v3f = await dep('MockV3Factory'), v3q = await dep('MockQuoter', await addr(v3f)), v2f = await dep('MockV2Factory'), v2r = await dep('MockV2Router', await addr(v2f));
  // Dromos CL: order-sensitive factory (only the stored order resolves), MetaQuoter quotes one pool
  const drof = await dep('MockDromosFactory'), droq = await dep('MockMetaQuoter');
  const dro = await dep('MockDromosPool', 10n ** 18n, 2n ** 96n, await addr(drof));
  const droEmpty = await dep('MockDromosPool', 0n, 2n ** 96n, await addr(drof));
  const pool500 = await dep('MockV3Pool', 10n ** 18n), pair = await dep('MockV3Pool', 1n);
  // Algebra V1 stand-in: USDC/WETH at ~2000 USDC per WETH (raw token1/token0 = 5e8; price = sqrt(5e8) * 2^96)
  const ALG_P = BigInt(Math.floor(Math.sqrt(5e8) * 2 ** 96));
  const algf = await dep('MockAlgebraFactory');
  const alg = await dep('MockAlgebraPool', 10n ** 18n, ALG_P);
  await algf.setPool(await addr(usdc), await addr(weth), await addr(alg));
  const U = await addr(usdc), W = await addr(weth);
  await v3f.setPool(U, W, 500, await addr(pool500));
  await v2f.setPair(U, W, await addr(pair));
  // USDC->WETH on V3: 1000 USDC (1e9 units) -> 0.5 WETH (5e17 wei)
  await v3q.setRate(U, W, 500, 5n * 10n ** 26n);          // 1e9 * 5e26 / 1e18 = 5e17 = 0.5 WETH
  await v3q.setRate(W, U, 500, 1990n * 10n ** 6n);          // WETH->USDC at 1990 (out = in*r/1e18)
  // V2 side sells WETH at 2010 (higher): the spread is buy-on-V3 sell-on-V2
  await v2r.setRate(W, U, 2010n * 10n ** 6n);              // 0.5e18 * 2010e6 / 1e18 = 1005e6 = 1005 USDC
  await v2r.setRate(U, W, 5n * 10n ** 26n);
  // stored order only (U,W): the engine must find it asking (W,U) first, then the reverse
  await drof.setPool(U, W, 100, await addr(dro));
  await droq.setRate(await addr(dro), U, 5n * 10n ** 26n); // USDC->WETH on Dromos at the V3 rate
  // Ramses V3: int24 tickSpacing key (not a fee), non-view quoter, stand-in stricter than real (exact order only)
  const ramf = await dep('MockRamsesFactory'), ramq = await dep('MockRamsesQuoter');
  const ram = await dep('MockRamsesPool', 10n ** 18n, 2n ** 96n, await addr(ramf));
  const ramEmpty = await dep('MockRamsesPool', 0n, 2n ** 96n, await addr(ramf));
  await ramf.setPool(U, W, 100, await addr(ram));
  await ramq.setRate(U, W, 100, 5n * 10n ** 26n); // USDC->WETH on Ramses at the V3 rate

  const provider = await C.connect({ rpcUrl: 'unused' }).catch(() => null);
  assert.strictEqual(provider, null, 'connect() needs a real url; expected to fail on a fake one');
  const lim = C.limiter(4);

  const aave = await C.readAave(bp, lim, await addr(aav));
  assert.strictEqual(aave.premiumBps, 5);
  const au = aave.assets.find((a) => a.symbol === 'USDC'), aw = aave.assets.find((a) => a.symbol === 'WETH');
  assert.ok(au.flashEnabled && aw.flashEnabled);
  assert.strictEqual(au.decimals, 6); assert.strictEqual(aw.decimals, 18);
  assert.strictEqual(au.price8, 100000000n); assert.strictEqual(aw.price8, 200000000000n);
  assert.strictEqual(au.available, 5_000_000n * 10n ** 6n);

  const venuesCfg = { venues: [
    { id: 'uni_like', kind: 'v3', executable: true, factory: await addr(v3f), quoter: await addr(v3q), router: null, fees: [100, 500, 3000, 10000] },
    { id: 'v2_like', kind: 'v2', executable: true, factory: await addr(v2f), router: await addr(v2r) },
    { id: 'wrong_quoter', kind: 'v3', executable: false, factory: await addr(await dep('MockV3Factory')), quoter: await addr(v3q), router: null, fees: [500] },
    { id: 'not_a_v3_factory', kind: 'v3', executable: false, factory: await addr(v2f), quoter: await addr(v3q), router: null, fees: [500] },
    // factory only needs to exist on chain: discovery uses the listed pools (production: the Algebra
    // factory is Etherscan-verified and poolByPair confirms the pool; the engine rechecks the pool itself)
    { id: 'alg_like', kind: 'algebra', executable: false, factory: await addr(algf), pools: [{ address: await addr(alg), coins: [U, W] }] },
    { id: 'alg_bad', kind: 'algebra', executable: false, factory: await addr(algf), pools: [{ address: await addr(pair), coins: [U, W] }] },
    // Dromos CL: listed coins in the REVERSE of the stored factory order (proves both orders are tried);
    // the empty pool validates (it maps) but discovery drops it for zero liquidity
    { id: 'dro_like', kind: 'dromos', executable: false, factory: await addr(drof), quoter: await addr(droq), router: null, pools: [{ address: await addr(dro), coins: [W, U], fee: 100 }, { address: await addr(droEmpty), coins: [U, W], fee: 100 }] },
    { id: 'dro_bad', kind: 'dromos', executable: false, factory: await addr(drof), quoter: await addr(droq), pools: [{ address: await addr(pair), coins: [U, W], fee: 100 }] },
    { id: 'dro_noquoter', kind: 'dromos', executable: false, factory: await addr(drof), quoter: '0x1111111111111111111111111111111111111111', pools: [{ address: await addr(dro), coins: [U, W], fee: 100 }] },
    // Ramses V3: tickSpacing 100 stored in fee; listed coins REVERSED vs stored order (both orders tried);
    // the empty pool validates (it maps) but discovery drops it for zero liquidity — today's mainnet state
    { id: 'ram_like', kind: 'ramses', executable: false, factory: await addr(ramf), quoter: await addr(ramq), router: null, pools: [{ address: await addr(ram), coins: [W, U], fee: 100 }, { address: await addr(ramEmpty), coins: [U, W], fee: 100 }] },
    { id: 'ram_bad', kind: 'ramses', executable: false, factory: await addr(ramf), quoter: await addr(ramq), pools: [{ address: await addr(pair), coins: [U, W], fee: 100 }] },
    { id: 'ram_noquoter', kind: 'ramses', executable: false, factory: await addr(ramf), quoter: '0x1111111111111111111111111111111111111111', pools: [{ address: await addr(ram), coins: [U, W], fee: 100 }] },
  ] };
  const { good, report } = await C.validateVenues(bp, venuesCfg, lim);
  assert.deepStrictEqual(good.map((v) => v.id), ['uni_like', 'v2_like', 'alg_like', 'dro_like', 'ram_like']);
  assert.strictEqual(report.find((r) => r.id === 'dro_bad').ok, false, 'a pool the Dromos factory does not map is dropped');
  assert.match(report.find((r) => r.id === 'dro_noquoter').why, /no code at/, 'a Dromos quoter with no code on chain is switched off');
  assert.strictEqual(report.find((r) => r.id === 'ram_bad').ok, false, 'a pool the Ramses factory does not map at that tickSpacing is dropped');
  assert.match(report.find((r) => r.id === 'ram_noquoter').why, /no code at/, 'a Ramses quoter with no code on chain is switched off');
  assert.strictEqual(report.find((r) => r.id === 'alg_bad').ok, false, 'a pool the factory does not map is dropped');
  assert.match(report.find((r) => r.id === 'wrong_quoter').why, /quoter\.factory\(\)/, 'valid V3 factory but its quoter belongs to another factory: switched off for that reason');
  assert.strictEqual(report.find((r) => r.id === 'not_a_v3_factory').ok, false);

  const tokens = [U.toLowerCase(), W.toLowerCase()];
  const markets = await C.discoverMarkets(bp, good, tokens, lim, null, 0);
  assert.strictEqual(markets.length, 5);
  assert.deepStrictEqual(markets.map((m) => m.kind).sort(), ['algebra', 'dromos', 'ramses', 'v2', 'v3']);

  await oracle.setUnit(10n ** 18n);
  const aavAddr = await addr(aav);
  await assert.rejects(() => C.readAave(bp, lim, aavAddr), /base unit is not 1e8/, 'an oracle with a different unit would corrupt all sizing: refuse');
  await oracle.setUnit(10n ** 8n);

  const counter = { n: 0, fail: 0 }; const quote = C.makeQuoter(bp, counter);
  const m3 = markets.find((m) => m.kind === 'v3'), m2 = markets.find((m) => m.kind === 'v2');
  assert.strictEqual(await quote(m3, U, W, 1000n * 10n ** 6n), 5n * 10n ** 17n);
  assert.strictEqual(await quote(m2, W, U, 5n * 10n ** 17n), 1005n * 10n ** 6n);
  assert.strictEqual(await quote(m3, U, U, 1n), null, 'a quote that reverts is null, never a number');
  assert.strictEqual(counter.fail, 1);
  const mD = markets.find((m) => m.kind === 'dromos');
  assert.strictEqual(mD.executable, false); assert.ok(/^0x[0-9a-fA-F]{40}$/.test(mD.quoter || ''), 'quote-only keeps its verified quoter'); assert.strictEqual(mD.fee, 0, 'dynamic Dromos fees: marginal rates stay an upper bound');
  assert.strictEqual(await quote(mD, U, W, 1000n * 10n ** 6n), 5n * 10n ** 17n, 'MetaQuoter branch quotes the Dromos pool');
  const mR = markets.find((m) => m.kind === 'ramses');
  assert.strictEqual(mR.executable, false); assert.ok(/^0x[0-9a-fA-F]{40}$/.test(mR.quoter || ''), 'quote-only keeps its verified quoter'); assert.strictEqual(mR.fee, 0, 'marginals stay fee 0 (upper bound)'); assert.strictEqual(mR.tickSpacing, 100, 'the quoter needs the real tickSpacing');
  assert.strictEqual(await quote(mR, U, W, 1000n * 10n ** 6n), 5n * 10n ** 17n, 'Ramses quoter branch quotes the pool');
  const mA = markets.find((m) => m.kind === 'algebra');
  assert.strictEqual(mA.executable, false); assert.strictEqual(mA.quoter, null); assert.strictEqual(mA.fee, 0);
  const n0 = counter.n, f0 = counter.fail;
  assert.strictEqual(await quote(mA, U, W, 1000n * 10n ** 6n), null, 'Algebra has no verified quoter: null without a network call');
  assert.strictEqual(counter.n, n0); assert.strictEqual(counter.fail, f0);

  // end to end: real ethers quotes -> scan. Spread 1005 - 1000 = 5 USDC on 1000, minus 0.5 premium, minus gas
  const cfg = { MIN_NET_PROFIT_USD: 0.35, MAX_SLIPPAGE_BPS: 35, GAS_CEILING_GWEI: 0.05, GAS_UNITS_ASSUMED: 900000, SCREEN_SIZE_USD: 1000, SCAN_TOPK: 10, OPT_REFINE_ITERS: 6, MIN_PROFIT_CAPTURE_BPS: 5000, SLIPPAGE_PROBE_USD: 10, DEADLINE_SECONDS: 120, SIZE_LADDER_USD: [500, 1000, 2000] };
  const res = await runScan(cfg, { assets: aave.assets, ethUsd: 2000, gasPriceWei: 20000000n, premiumBps: aave.premiumBps, markets, quote, blockNumber: 1, nowSec: 1700000000 });
  const top = res.candidates.find((c) => c.borrowSymbol === 'USDC' && c.approved);
  assert.ok(top, 'USDC route evaluated'); assert.ok(top.approved, JSON.stringify(top.reasons));
  assert.strictEqual(top.buyOn.split(':')[0], 'uni_like'); assert.strictEqual(top.sellOn.split(':')[0], 'v2_like');
  assert.ok(Math.abs(top.grossUsd - top.amountUsd * 0.005) < 0.01, 'gross is 0.5% of size: 1005 vs 1000 (linear mocks)');
  assert.ok(top.runParams && top.runParams.legs.length === 2, 'approved route carries contract run params');
  // the Dromos leg quotes for real (same rate as V3) but every route through it is rejected: quote-only.
  // Rejected routes land in candidates with their reason (production last_scan shows the same shape).
  const rejD = res.candidates.filter((c) => (c.reasons || []).some((r) => /NOT_EXECUTABLE.*dro_like/.test(r)));
  assert.ok(rejD.length > 0, 'quoted Dromos routes stay visible with their rejection reason but are never approved while quote-only');
  assert.ok(rejD.every((c) => !c.approved), 'no Dromos route approved while the venue is quote-only');
  const rejR = res.candidates.filter((c) => (c.reasons || []).some((r) => /NOT_EXECUTABLE.*ram_like/.test(r)));
  assert.ok(rejR.length > 0, 'quoted Ramses routes stay visible with their rejection reason but are never approved while quote-only');
  assert.ok(rejR.every((c) => !c.approved), 'no Ramses route approved while the venue is quote-only');
});

test('quote-only Algebra venue: priced for indicators, never ranked or approved', async () => {
  // no chain: two fabricated markets, a +1% spot edge through the Algebra pool, quotes that fail
  // on the Algebra leg (no verified quoter) and pay +0.5% on the executable leg
  const U = '0x1111111111111111111111111111111111111111', W = '0x2222222222222222222222222222222222222222';
  const assets = [
    { address: U, symbol: 'USDC', decimals: 6, price8: 100000000n, available: 10n ** 18n, flashEnabled: true },
    { address: W, symbol: 'WETH', decimals: 18, price8: 200000000000n, available: 10n ** 18n, flashEnabled: true },
  ];
  const algM = { id: 'alg_stub:pool', venueId: 'alg_stub', kind: 'algebra', fee: 0, pair: [U, W], address: '0xb1026b8e7276e7ac75410f1fcbbe21796e8f2526', executable: false, quoter: null, router: null, factory: '0x1a3c9b1d2f0529d97f2afc5136cc23e58f1fd35b' };
  const droM = { id: 'dro_stub:pool', venueId: 'dro_stub', kind: 'dromos', fee: 0, pair: [U, W], address: '0x30c83aaecc7ceabea96b881a62729a1df366efd5', executable: false, quoter: '0x1dDfeC5058180C207F55BB77D95AcDd0d8227868', router: '0x9Ee35Bf1bd69a03c6F0393582030fCe8Bb93D418', factory: '0x88a60ee77392577c355C0acb2A8d476D5a4EC03a' };
  const ramM = { id: 'ram_stub:pool', venueId: 'ram_stub', kind: 'ramses', fee: 0, tickSpacing: 100, pair: [U, W], address: '0xA9e604D04b959b973E306103DD4C5312BF2c7f9E', executable: false, quoter: '0x00d4FeA3Dd90C4480992f9c7Ea13b8a6A8F7E124', router: null, factory: '0xd0019e86edB35E1fedaaB03aED5c3c60f115d28b' };
  const v2M = { id: 'v2_stub:pair', venueId: 'v2_stub', kind: 'v2', fee: 30, pair: [U, W], address: '0x3333333333333333333333333333333333333333', executable: true, router: '0x4444444444444444444444444444444444444444', factory: '0x5555555555555555555555555555555555555555' };
  const _states = new Map([
    // Algebra: 1 USDC buys 5e8 raw WETH units (~2000 USDC per WETH); V2 pays ~1% more the other way
    ['alg_stub:pool', { sqrtPriceX96: BigInt(Math.floor(Math.sqrt(5e8) * 2 ** 96)) }],
    ['v2_stub:pair', { r0: 1000000n * 10n ** 6n, r1: 505n * 10n ** 18n }],
  ]);
  const quote = async (m, tin, tout, amount) => (m.kind === 'algebra' ? null : amount * 201n / 200n);
  const cfg = { MIN_NET_PROFIT_USD: 0.35, MAX_SLIPPAGE_BPS: 35, GAS_CEILING_GWEI: 0.05, GAS_UNITS_ASSUMED: 900000, SCREEN_SIZE_USD: 1000, SCAN_TOPK: 10, OPT_REFINE_ITERS: 6, MIN_PROFIT_CAPTURE_BPS: 5000, SLIPPAGE_PROBE_USD: 10, DEADLINE_SECONDS: 120, SIZE_LADDER_USD: [500, 1000, 2000] };
  const res = await runScan(cfg, { assets, ethUsd: 2000, gasPriceWei: 20000000n, premiumBps: 5, markets: [algM, droM, ramM, v2M], quote, blockNumber: 1, nowSec: 1700000000 });
  assert.strictEqual(res.candidates.filter((c) => c.approved).length, 0, 'every route needs the Algebra leg (quote null) or a quote-only leg: nothing approved');
  assert.ok(res.candidates.length > 0, 'Dromos/Ramses legs quote for real, so their routes survive screening and optimisation (unlike null-quote Algebra legs)');
  assert.ok(res.candidates.every((c) => !c.approved && (c.reasons || []).some((r) => /NOT_EXECUTABLE.*(dro_stub|ram_stub)/.test(r))), 'every quote-only route carries its rejection reason: ' + JSON.stringify(res.candidates.map((c) => c.reasons)));
  const ex = res.indicators.excludedEdges;
  assert.ok(ex.some((r) => r.venues.includes('alg_stub:pool') && /venue not executable: alg_stub/.test(r.excluded || '')), 'the Algebra cycle stays visible as evidence, excluded for the venue being quote-only: ' + JSON.stringify(ex));
  assert.strictEqual(res.indicators.bestEdges.length, 0, 'nothing executable and profitable: no ranked edge');
});

test('meter() paces RPC posts through a shared ApiPacer (Alchemy gap honored)', async () => {
  const { ApiPacer } = require('../lib/apipace.cjs');
  const seen = [];
  const fake = { _send: async (p) => { seen.push(Date.now()); return { r: p }; } };
  const pacer = new ApiPacer({ gaps: { 'example.com': 250 } });
  C.meter(fake, 'https://example.com/rpc', () => undefined, { pacer });
  await fake._send({ method: 'eth_chainId' });
  await fake._send({ method: 'eth_chainId' });
  assert.equal(seen.length, 2);
  assert.ok(seen[1] - seen[0] >= 200, `second post waited the host gap (delta ${seen[1] - seen[0]} ms)`);
  assert.deepEqual(fake.meter.calls, 2);
});

test('a Curve leg fails closed: a wrong coin index, a reverted get_dy and a zero answer are null, never a number', async () => {
  // the quoter branch for Curve had no test at all: the mutation harness showed a bad index returning 0n instead of
  // null went unnoticed. A zero would be read downstream as a real quote (a ~100% "edge"), so this is a money path.
  const U = '0xaf88d065e77c8cC2239327C5EDb3A432268e5831';
  const W = '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1';
  const other = '0x' + '22'.repeat(20);
  const cv = new ethers.Interface(C.ABI.curve);
  const market = { id: 'curve:test-pool', kind: 'curve', coins: [U, W], address: '0x' + '11'.repeat(20) };
  const answering = (out) => { const calls = []; return { calls, call: async (to, data) => { calls.push({ to, data }); return { ok: true, data: cv.encodeFunctionResult('get_dy', [out]) }; } }; };

  // a real answer is the quote, and the indexes are the pool's own coin order
  const b1 = answering(123n); const c1 = { n: 0, fail: 0 };
  assert.strictEqual(await C.makeQuoter({}, c1, b1)(market, U, W, 10n), 123n);
  const [i, j, dx] = cv.decodeFunctionData('get_dy', b1.calls[0].data);
  assert.strictEqual(Number(i), 0); assert.strictEqual(Number(j), 1); assert.strictEqual(dx, 10n);

  // a token outside the pool, and the same coin twice: null, counted, and no eth_call is made
  const b2 = answering(1n); const c2 = { n: 0, fail: 0 };
  assert.strictEqual(await C.makeQuoter({}, c2, b2)(market, U, other, 10n), null, 'a token outside the pool is not quoted');
  assert.strictEqual(await C.makeQuoter({}, c2, b2)(market, U, U, 10n), null, 'the same coin twice is not a swap');
  assert.strictEqual(c2.fail, 2); assert.strictEqual(b2.calls.length, 0, 'an impossible index never reaches the pool');

  // a reverted get_dy and a zero answer are failures, never a quote of zero
  const c3 = { n: 0, fail: 0 };
  assert.strictEqual(await C.makeQuoter({}, c3, { call: async () => ({ ok: false }) })(market, U, W, 10n), null);
  assert.strictEqual(c3.fail, 1);
  assert.strictEqual(await C.makeQuoter({}, { n: 0, fail: 0 }, answering(0n))(market, U, W, 10n), null, 'zero output is no quote');

  // a batcher that throws (a node dropped the connection, not a revert) is a failure too, never a quote of zero
  const c4 = { n: 0, fail: 0 };
  assert.strictEqual(await C.makeQuoter({}, c4, { call: async () => { throw new Error('node dropped the connection'); } })(market, U, W, 10n), null, 'a transport error is no quote');
  assert.strictEqual(c4.fail, 1);

  // a Ramses quoter that answers bytes which do not decode (a quoter serving another factory): failure, never a number
  const ramM = { id: 'ram:test', kind: 'ramses', address: '0x' + '33'.repeat(20), quoter: '0x' + '44'.repeat(20), tickSpacing: 100 };
  const c5 = { n: 0, fail: 0 };
  assert.strictEqual(await C.makeQuoter({}, c5, { call: async () => ({ ok: true, data: '0x' }) })(ramM, U, W, 10n), null, 'undecodable quoter bytes are no quote');
  assert.strictEqual(c5.fail, 1);
});

test('meter() without a pacer sends immediately (mocks and burst mode unaffected)', async () => {
  let n = 0;
  const fake = { _send: async () => { n++; return {}; } };
  C.meter(fake, 'https://example.com/rpc', () => undefined);
  const t0 = Date.now();
  await fake._send({}); await fake._send({});
  assert.equal(n, 2);
  assert.ok(Date.now() - t0 < 200, 'no artificial wait without a pacer');
});

test('a failed Curve balance read is FAILED and named, never a zero reserve that reads as an empty pool', async () => {
  const U2 = '0xaf88d065e77c8cC2239327C5EDb3A432268e5831';
  const W2 = '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1';
  const cv = new ethers.Interface(C.ABI.curve);
  const pool = '0x' + '11'.repeat(20);
  const venues = [{ id: 'curve_test', kind: 'curve', executable: false, pools: [{ address: pool, coins: [U2, W2] }] }];
  const tokens = [U2.toLowerCase(), W2.toLowerCase()];
  // one balances() call fails, the other answers: a failed read must not turn into 0n ("empty pool") or pass
  const partial = { call: async (to, data) => { const [i] = cv.decodeFunctionData('balances', data); return i === 0n ? { ok: false } : { ok: true, data: cv.encodeFunctionResult('balances', [10n ** 18n]) }; } };
  const p1 = [];
  assert.deepStrictEqual(await C.discoverMarkets(null, venues, tokens, null, null, 0, partial, p1), []);
  assert.ok(p1.some((x) => x.code === 'READ_FAILED' && x.venue === 'curve_test' && x.pool === pool), 'the failed read is reported as READ_FAILED: ' + JSON.stringify(p1));
  // both answer zero: a real empty pool, skipped with no READ_FAILED entry
  const zero = { call: async () => ({ ok: true, data: cv.encodeFunctionResult('balances', [0n]) }) };
  const p2 = [];
  assert.deepStrictEqual(await C.discoverMarkets(null, venues, tokens, null, null, 0, zero, p2), []);
  assert.deepStrictEqual(p2, [], 'a real zero balance is not a failed read');
  // both answer liquidity: the market is kept and nothing is reported
  const live = { call: async () => ({ ok: true, data: cv.encodeFunctionResult('balances', [10n ** 18n]) }) };
  const p3 = [];
  const m = await C.discoverMarkets(null, venues, tokens, null, null, 0, live, p3);
  assert.strictEqual(m.length, 1);
  assert.deepStrictEqual(p3, []);
});
