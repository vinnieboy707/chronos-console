// PURPOSE: V2engine.test module or file in chronos-console.
'use strict';
// The engine drives contract v2 end to end on a local chain with the real ChronosFlashArbV2 bytecode
// (contracts/v2) and the stand-ins in test/fixtures/v2 (each paired with its real counterpart in counterparts.json):
// it reads which contract is deployed and what it allows, builds the exact call (Balancer or Aave loan; direct pool,
// direct pair or router legs), and the shadow tester checks every requirement and gets the contract's own profit.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { ethers } = require('ethers');
const evm = require('./evm.cjs');
const E = require('../lib/engine.cjs');
const CI = require('../lib/contractinfo.cjs');
const SH = require('../lib/shadow.cjs');

const art = (dir, n) => JSON.parse(fs.readFileSync(path.join(__dirname, ...dir, n + '.json'), 'utf8'));
test('the contract source itself enforces the profit floor and the callback rule', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'contract', 'ChronosFlashArbV2.sol'), 'utf8');
  // the exact floor the console simulates against: end balance >= start + fee + minProfit
  assert.match(src, /uint256 required = startBal \+ fee \+ minProfit;/, 'the source must compute start + fee + minProfit');
  assert.match(src, /if \(endBal < required\) revert Unprofitable\(endBal, required\);/, 'the source must revert below that floor');
  assert.match(src, /error Unprofitable\(uint256 endBalance, uint256 required\);/, 'the revert carries both numbers');
  // callbacks are accepted only from the pool being swapped, and the swap callback only from the active pool
  assert.match(src, /msg\.sender != address\(POOL\)/, 'the loan callback is pool-only');
  assert.match(src, /msg\.sender != _activePool/, 'the swap callback is active-pool-only');
  // a factory must be allowlisted, and a CL factory must be at fee 0 (the upper bound the scanner prices)
  assert.match(src, /if \(!allowedFactories\[f\] \|\| v2FeeBps\[f\] != 0\) revert PoolNotAllowed\(\);/, 'CL pools: allowlisted and fee 0');
});

const CFG = { MIN_NET_PROFIT_USD: 0.01, MAX_SLIPPAGE_BPS: 50, MIN_PROFIT_CAPTURE_BPS: 5000, DEADLINE_SECONDS: 120 };
const M = (n) => BigInt(n) * 10n ** 6n, W = (n) => BigInt(n) * 10n ** 18n;

async function world() {
  const provider = new ethers.BrowserProvider(evm.provider({ logging: { quiet: true }, chain: { chainId: 42161, hardfork: 'shanghai' }, wallet: { deterministic: true, totalAccounts: 3 } }));
  const [owner, executor] = await Promise.all([provider.getSigner(0), provider.getSigner(1)]);
  const A = (c) => c.getAddress();
  const deploy = async (n, ...a) => { const j = art(['fixtures', 'v2'], n); const c = await new ethers.ContractFactory(j.abi, j.bytecode, owner).deploy(...a); await c.waitForDeployment(); return c; };
  const usdc = await deploy('MockToken', 'USDC', 6), weth = await deploy('MockToken', 'WETH', 18);
  const [U, Wt] = await Promise.all([A(usdc), A(weth)]);
  const aave = await deploy('MockAavePool', 5n), vault = await deploy('MockBalancerVaultFull');
  const r1 = await deploy('MockRouter'), v3f = await deploy('MockV3Factory'), v2f = await deploy('MockV2Factory'), other = await deploy('MockV3Factory');
  const pool = await deploy('MockV3Pool', await A(v3f), U, Wt, 500); await v3f.register(U, Wt, 500, await A(pool));
  if (U.toLowerCase() < Wt.toLowerCase()) await pool.setRate(5n * 10n ** 8n, 1n); else await pool.setRate(1n, 5n * 10n ** 8n); // 1000 USDC → 0.5 WETH
  // a CL factory that names pools by tick spacing (the Dromos shape), separate from the fee-tier factory above
  const tsf = await deploy('MockV3FactoryTS');
  const tsPool = await deploy('MockV3Pool', await A(tsf), U, Wt, 100); await tsf.register(U, Wt, 100, await A(tsPool));
  if (U.toLowerCase() < Wt.toLowerCase()) await tsPool.setRate(5n * 10n ** 8n, 1n); else await tsPool.setRate(1n, 5n * 10n ** 8n);
  const pair = await deploy('MockV2Pair', await A(v2f), Wt, U, 30n); await v2f.register(Wt, U, await A(pair));
  const curve = await deploy('MockCurvePool', U, Wt, 1n, 1n);
  await weth.mint(await A(pair), W(1000)); await usdc.mint(await A(pair), M(2_060_000)); await pair.sync(); // 2060 USDC/WETH
  for (const x of [aave, vault]) await usdc.mint(await A(x), M(10_000_000));
  await usdc.mint(await A(pool), M(10_000_000)); await weth.mint(await A(pool), W(1000));
  await weth.mint(await A(r1), W(1000)); await usdc.mint(await A(r1), M(10_000_000));
  await r1.setRate(Wt, U, 2020n * 10n ** 6n, 10n ** 18n); await r1.setRate(U, Wt, 5n * 10n ** 8n, 1n);
  const j = art(['..', 'contracts', 'v2'], 'ChronosFlashArbV2');
  const arb = await new ethers.ContractFactory(j.abi, j.bytecode, owner).deploy(...require('../lib/deploy.cjs').ctorArgs(j, await A(aave), { vault: await A(vault) })); await arb.waitForDeployment(); // no Morpho or V4 on this chain: zero address = not used
  await arb.setOperator(await executor.getAddress(), true); await arb.setRouter(await A(r1), true);
  await arb.setFactory(await A(v3f), true, 0); await arb.setFactory(await A(v2f), true, 30); await arb.setMaxLoan(U, M(100_000));
  const lc = async (c) => (await A(c)).toLowerCase();
  const mk = { pool: { kind: 'v3', fee: 500, address: await lc(pool), factory: await lc(v3f), router: await A(r1) },
    pair: { venueId: 'uni_v2', kind: 'v2', fee: 0, address: await lc(pair), factory: await lc(v2f), router: await A(r1) },
    dromos: { venueId: 'dromos_v3', kind: 'dromos', fee: 0, tickSpacing: 100, address: await lc(tsPool), factory: await lc(tsf), router: await A(r1) },
    viaRouter: { kind: 'v3', fee: 3000, address: '0x' + '0d'.repeat(20), factory: await lc(other), router: await A(r1) } };
  return { provider, arb, arbA: await A(arb), executor: await executor.getAddress(), U, Wt, aave, vault: await lc(vault), aavePool: await A(aave), factories: [await lc(v3f), await lc(v2f), await lc(other)], tsf: await lc(tsf), curve: await lc(curve), mk, other };
}

const pairOut = (amtIn) => { const f = amtIn * 9970n; return (f * M(2_060_000)) / (W(1000) * 10000n + f); };

test('reads the deployed contract: v2, its vault, which factories it allows and as what', async () => {
  const w = await world();
  const info = await CI.read(w.provider, w.arbA, w.factories);
  assert.strictEqual(info.kind, 2); assert.strictEqual(info.vault, w.vault);
  assert.deepStrictEqual(w.factories.map((f) => info.factories[f]), [{ allowed: true, v2FeeBps: 0, lookup: 0 }, { allowed: true, v2FeeBps: 30, lookup: 0 }, { allowed: false, v2FeeBps: 0, lookup: 0 }]); // v3Lookup defaults 0 on-chain; only mode 1 routes pool-direct
  assert.deepStrictEqual([CI.legMode(info, w.mk.pool), CI.legMode(info, w.mk.pair), CI.legMode(info, w.mk.viaRouter)], ['pool', 'pair', 'router']);
  const v1 = await CI.read(w.provider, w.aavePool, []); // anything without VAULT() is treated as v1
  assert.strictEqual(v1.kind, 1);
});

test('Balancer loan, direct pool then direct pair: preflight passes and the contract reports the profit the engine expects', async () => {
  const w = await world(); const info = await CI.read(w.provider, w.arbA, w.factories);
  const amount = M(1000), mid = W(1) / 2n, out = pairOut(mid);
  const cand = { contractProfit: out - amount, premium: 0n, outs: [mid, out] };
  const params = E.buildRunParams({ asset: w.U, amount, cand, route: { markets: [w.mk.pool, w.mk.pair], path: [w.U, w.Wt, w.U] }, cfg: CFG, assetPrice8: 100000000n, decimals: 6, nowSec: (await w.provider.getBlock('latest')).timestamp, contract: info, source: 1 });
  const flash = { provider: 'balancer_v2', vault: w.vault, available: String(M(10_000_000)) };
  const pf = await SH.preflight({ provider: w.provider, contract: w.arbA, executor: w.executor, params, aave: null, flash });
  assert.ok(pf.ok, pf.checks.filter((c) => !c.ok).map((c) => c.name).join(', '));
  assert.ok(pf.checks.some((c) => c.name === 'contract borrows from this Balancer vault' && c.ok));
  const sim = await SH.simulate({ provider: w.provider, contract: w.arbA, executor: w.executor, params });
  assert.ok(sim.ok, sim.error); assert.strictEqual(sim.profit, out - amount, 'contract profit = the engine\'s own figure (0% Balancer fee)');
});

test('Aave loan with a router leg: the 5 bps fee is paid and counted', async () => {
  const w = await world(); const info = await CI.read(w.provider, w.arbA, w.factories);
  const amount = M(1000), mid = W(1) / 2n, out = M(1010), premium = M(1000) * 5n / 10000n;
  const cand = { contractProfit: out - amount - premium, premium, outs: [mid, out] };
  const params = E.buildRunParams({ asset: w.U, amount, cand, route: { markets: [w.mk.pool, w.mk.viaRouter], path: [w.U, w.Wt, w.U] }, cfg: CFG, assetPrice8: 100000000n, decimals: 6, nowSec: (await w.provider.getBlock('latest')).timestamp, contract: info, source: 0 });
  assert.deepStrictEqual(params.legs.map((l) => l.v2dex), [2, 0]);
  const pf = await SH.preflight({ provider: w.provider, contract: w.arbA, executor: w.executor, params, aave: { pool: w.aavePool, flashEnabled: true, availableLiquidity: String(M(10_000_000)) } });
  assert.ok(pf.ok, pf.checks.filter((c) => !c.ok).map((c) => c.name).join(', '));
  const sim = await SH.simulate({ provider: w.provider, contract: w.arbA, executor: w.executor, params });
  assert.ok(sim.ok, sim.error); assert.strictEqual(sim.profit, out - amount - premium);
});

test('what the contract would refuse is caught before sending, with the fix; its own errors are decoded', async () => {
  const w = await world(); const info = await CI.read(w.provider, w.arbA, w.factories);
  const amount = M(1000), mid = W(1) / 2n, out = pairOut(mid);
  const nowSec = (await w.provider.getBlock('latest')).timestamp;
  const build = (over = {}) => E.buildRunParams({ asset: w.U, amount, cand: { contractProfit: out - amount, premium: 0n, outs: [mid, out] }, route: { markets: [w.mk.pool, w.mk.pair], path: [w.U, w.Wt, w.U] }, cfg: CFG, assetPrice8: 100000000n, decimals: 6, nowSec, contract: info, source: 1, ...over });
  // the factory was allowed when read, then the owner removed it
  await w.arb.setFactory(w.factories[1], false, 0);
  const pf = await SH.preflight({ provider: w.provider, contract: w.arbA, executor: w.executor, params: build(), flash: { vault: w.vault, available: String(M(10_000_000)) } });
  const f = pf.checks.find((c) => c.name === 'every pool/pair factory allowed');
  assert.strictEqual(f.ok, false); assert.match(f.fix, /setFactory/);
  const sim = await SH.simulate({ provider: w.provider, contract: w.arbA, executor: w.executor, params: build() });
  assert.strictEqual(sim.ok, false); assert.match(sim.error, /^PoolNotAllowed/);
  // a vault the contract does not use, or not enough Balancer liquidity
  const p2 = await SH.preflight({ provider: w.provider, contract: w.arbA, executor: w.executor, params: build(), flash: { vault: '0x' + '1'.repeat(40), available: '1' } });
  assert.deepStrictEqual(p2.checks.filter((c) => /Balancer/.test(c.name)).map((c) => c.ok), [false, false]);
});

test('shadow preflight: Camelot measured fee and Dromos lookup mode 1, with the exact owner call', async () => {
  const w = await world();
  await w.arb.setFactory(w.tsf, true, 0); await w.arb.setV3Lookup(w.tsf, 1);
  const info = await CI.read(w.provider, w.arbA, [w.factories[0], w.factories[1], w.tsf]);
  const amount = M(1000), mid = W(1) / 2n, out = pairOut(mid);
  const nowSec = (await w.provider.getBlock('latest')).timestamp;
  const build = (markets, v2Fees) => E.buildRunParams({ asset: w.U, amount, cand: { contractProfit: out - amount, premium: 0n, outs: [mid, out] }, route: { markets, path: [w.U, w.Wt, w.U] }, cfg: CFG, assetPrice8: 100000000n, decimals: 6, nowSec, contract: info, source: 1, v2Fees });
  const flash = { vault: w.vault, available: String(M(10_000_000)) };
  const dro = build([w.mk.pool, w.mk.dromos], { dromos_v3: 0 });
  assert.deepStrictEqual(dro.legs.map((l) => [l.v2dex, l.kind, l.fee]), [[2, 'v3', 500], [2, 'dromos', 100]], 'both legs are pool-direct, Dromos with its tick spacing');
  let pf = await SH.preflight({ provider: w.provider, contract: w.arbA, executor: w.executor, params: dro, aave: null, flash });
  assert.ok(pf.ok, pf.checks.filter((c) => !c.ok).map((c) => c.name).join(', '));
  // the owner removes the lookup after the call was built: preflight names the exact fix before simulation
  await w.arb.setV3Lookup(w.tsf, 0);
  pf = await SH.preflight({ provider: w.provider, contract: w.arbA, executor: w.executor, params: dro, aave: null, flash });
  const lookup = pf.checks.find((c) => /Dromos CL/.test(c.name));
  assert.strictEqual(lookup.ok, false); assert.match(lookup.fix, /setV3Lookup\(0x[0-9a-fA-F]+, 1\)/);
  // a V2 fee on a CL factory is refused too (the fee lives inside the pool)
  await w.arb.setV3Lookup(w.tsf, 1); await w.arb.setFactory(w.tsf, true, 30);
  pf = await SH.preflight({ provider: w.provider, contract: w.arbA, executor: w.executor, params: dro, aave: null, flash });
  assert.match(pf.checks.find((c) => /Dromos CL/.test(c.name)).fix, /setFactory\(0x[0-9a-fA-F]+, true, 0\)/);
  await w.arb.setFactory(w.tsf, true, 0);
  // Camelot-style pair: the quote measured 30 bps, the owner set 50 — preflight says set 31 (measured + 1)
  const cam = build([w.mk.pair, w.mk.dromos], { uni_v2: 30, dromos_v3: 0 });
  assert.strictEqual(cam.legs[0].fee, 30, 'the pair leg carries the measured fee');
  await w.arb.setFactory(w.factories[1], true, 50);
  pf = await SH.preflight({ provider: w.provider, contract: w.arbA, executor: w.executor, params: cam, aave: null, flash });
  const fee = pf.checks.find((c) => /V2 pair factory fee/.test(c.name));
  assert.strictEqual(fee.ok, false); assert.match(fee.name, /measured 30 bps/); assert.match(fee.fix, /setFactory\(0x[0-9a-fA-F]+, true, 31\)/);
  await w.arb.setFactory(w.factories[1], true, 30);
  pf = await SH.preflight({ provider: w.provider, contract: w.arbA, executor: w.executor, params: cam, aave: null, flash });
  assert.ok(pf.ok, pf.checks.filter((c) => !c.ok).map((c) => c.name).join(', '));
});

test('shadow preflight reads Curve pool allowlists instead of a factory, and names setCurvePool', async () => {
  const w = await world();
  await w.arb.setCurvePool(w.curve, true);
  const info = await CI.read(w.provider, w.arbA, [w.factories[0]], 'latest', [w.curve]);
  const curveM = { venueId: 'curve', kind: 'curve', address: w.curve, coins: [w.U, w.Wt], fee: 0, router: null, routerUsable: false };
  const amount = M(1000), mid = W(1) / 2n, out = pairOut(mid);
  const nowSec = (await w.provider.getBlock('latest')).timestamp;
  const params = E.buildRunParams({ asset: w.U, amount, cand: { contractProfit: out - amount, premium: 0n, outs: [mid, out] }, route: { markets: [curveM, w.mk.pool], path: [w.U, w.Wt, w.U] }, cfg: CFG, assetPrice8: 100000000n, decimals: 6, nowSec, contract: info, source: 1 });
  assert.strictEqual(params.legs[0].v2dex, 4, 'Dex.CurvePool');
  assert.strictEqual(params.legs[0].factory, undefined, 'a Curve leg has no factory');
  const flash = { vault: w.vault, available: String(M(10_000_000)) };
  let pf = await SH.preflight({ provider: w.provider, contract: w.arbA, executor: w.executor, params, aave: null, flash });
  assert.ok(pf.ok, pf.checks.filter((c) => !c.ok).map((c) => c.name).join(', '));
  await w.arb.setCurvePool(w.curve, false);
  pf = await SH.preflight({ provider: w.provider, contract: w.arbA, executor: w.executor, params, aave: null, flash });
  const check = pf.checks.find((c) => c.name === 'every Curve pool allowed');
  assert.strictEqual(check.ok, false); assert.match(check.fix, new RegExp(`setCurvePool\\(${w.curve}, true\\)`, 'i'));
});

test('shadow preflight: a Curve leg with swapped coin indexes fails with the exact leg fee', async () => {
  const w = await world();
  await w.arb.setCurvePool(w.curve, true);
  const info = await CI.read(w.provider, w.arbA, [w.factories[0]], 'latest', [w.curve]);
  const curveM = { venueId: 'curve', kind: 'curve', address: w.curve, coins: [w.U, w.Wt], fee: 0, router: null, routerUsable: false };
  const amount = M(1000), mid = W(1) / 2n, out = pairOut(mid);
  const nowSec = (await w.provider.getBlock('latest')).timestamp;
  const params = E.buildRunParams({ asset: w.U, amount, cand: { contractProfit: out - amount, premium: 0n, outs: [mid, out] }, route: { markets: [curveM, w.mk.pool], path: [w.U, w.Wt, w.U] }, cfg: CFG, assetPrice8: 100000000n, decimals: 6, nowSec, contract: info, source: 1 });
  assert.strictEqual(params.legs[0].fee, 1, 'USDC is coin 0, WETH coin 1: (0 << 8) | 1');
  const flash = { vault: w.vault, available: String(M(10_000_000)) };
  const swapped = { ...params, legs: params.legs.map((l, i) => (i === 0 ? { ...l, fee: (1 << 8) | 0 } : l)) };
  const pf = await SH.preflight({ provider: w.provider, contract: w.arbA, executor: w.executor, params: swapped, aave: null, flash });
  const check = pf.checks.find((c) => c.name === 'Curve leg 1 fee indexes point at tokenIn and tokenOut');
  assert.strictEqual(check.ok, false);
  assert.strictEqual(check.fix, 'leg fee = 1 (coin index 0 -> 1)');
});

test('deploy artifact for v2: the exact bytecode these tests and the real-protocol probe run, hash-checked', () => {
  const D = require('../lib/deploy.cjs'); const crypto = require('crypto');
  const art = D.loadArtifact(D.ARTIFACT_V2);
  assert.strictEqual(art.bytecode, art2().bytecode, 'chronos deploy --v2 sends what was tested');
  assert.strictEqual(crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname, '..', 'contract', 'ChronosFlashArbV2.sol'), 'utf8')).digest('hex'), art.sourceSha256);
  assert.strictEqual(art.audited, false);
});
const art2 = () => art(['..', 'contracts', 'v2'], 'ChronosFlashArbV2');

test('v2 factory settings: V3 fee 0, V2 measured fee rounded up, unmeasured V2 left to its router, unchecked venues left out', () => {
  const D = require('../lib/deploy.cjs');
  const a = (n) => '0x' + n.repeat(40);
  const venues = [{ id: 'uni3', kind: 'v3', executable: true, factory: a('1') }, { id: 'uni2', kind: 'v2', executable: true, factory: a('2') }, { id: 'cake2', kind: 'v2', executable: true, factory: a('3') }, { id: 'bad', kind: 'v3', executable: true, factory: a('4') }, { id: 'camelot', kind: 'v2', executable: false, factory: a('5') }, { id: 'dro', kind: 'dromos', executable: true, factory: a('6') }, { id: 'ram', kind: 'ramses', executable: true, factory: a('7') }];
  const r = D.v2Factories(venues, new Set(['uni3', 'uni2', 'cake2', 'camelot', 'dro', 'ram']), { uni2: 29, camelot: 30 });
  assert.deepStrictEqual(r.factories.map((f) => [f.id, f.fee]), [['uni3', 0], ['uni2', 30], ['dro', 0], ['ram', 0]]);
  assert.deepStrictEqual(r.skipped, ['cake2']);
  const lk = D.v2Lookups(venues, new Set(['uni3', 'dro', 'ram', 'camelot']));
  assert.deepStrictEqual(lk.map((l) => [l.id, l.mode]), [['dro', 1], ['ram', 1]], 'only executable CL venues resolve by tick spacing');
});

test('CL venues go pool-direct once the factory is allowed with lookup mode 1; the leg fee carries the tick spacing', () => {
  const CI = require('../lib/contractinfo.cjs'); const E = require('../lib/engine.cjs');
  const F = '0x' + 'ab'.repeat(20), R = '0x' + 'cd'.repeat(20), P = '0x' + 'ef'.repeat(20);
  const m = { id: 'dro:x', venueId: 'dro', kind: 'dromos', fee: 0, tickSpacing: 100, pair: ['0x' + '11'.repeat(20), '0x' + '22'.repeat(20)], address: P.toLowerCase(), executable: true, router: R, factory: F.toLowerCase() };
  const noLookup = { kind: 2, factories: { [F.toLowerCase()]: { allowed: true, v2FeeBps: 0, lookup: 0 } } };
  assert.strictEqual(CI.legMode(noLookup, m), 'router', 'lookup not set yet: router leg (needs the router allowlisted too)');
  const yesLookup = { kind: 2, factories: { [F.toLowerCase()]: { allowed: true, v2FeeBps: 0, lookup: 1 } } };
  assert.strictEqual(CI.legMode(yesLookup, m), 'pool', 'lookup mode 1: direct pool leg');
  assert.strictEqual(CI.legMode({ kind: 2, factories: {} }, { ...m, router: null }), 'none', 'no lookup, no router (ramses today): honestly untradeable');
  const p = E.buildRunParams({ asset: m.pair[0], tokenB: m.pair[1], amount: 1000000n, cand: { contractProfit: 5000n, premium: 5n, gasUsd: 0.02, outs: [1005000n, 1010000n] }, route: { markets: [m, m], path: [m.pair[0], m.pair[1], m.pair[0]] }, cfg: { MAX_SLIPPAGE_BPS: 50, MIN_PROFIT_CAPTURE_BPS: 5000, MIN_NET_PROFIT_USD: 0.01, DEADLINE_SECONDS: 60 }, assetPrice8: 100000000n, decimals: 6, nowSec: 1700000000, contract: yesLookup, source: 0 });
  assert.deepStrictEqual(p.legs.map((l) => [l.v2dex, l.target, l.fee]), [[2, m.address, 100], [2, m.address, 100]], 'V3Pool legs pinned to the pool with tickSpacing 100');
});

test('deploy plan for v2: deploy with the vault → factories, operator, routers, caps → second plan sends nothing; a v1 address is replaced and kept', async () => {
  const D = require('../lib/deploy.cjs');
  const w = await world(); const owner = await w.provider.getSigner(0);
  const ownerA = await owner.getAddress();
  const v2 = { vault: ethers.getAddress(w.vault), factories: [{ id: 'v3f', address: ethers.getAddress(w.factories[0]), fee: 0 }, { id: 'v2f', address: ethers.getAddress(w.factories[1]), fee: 30 }] };
  const base = { provider: w.provider, owner: ownerA, aavePool: w.aavePool, executor: w.executor, routers: [{ id: 'r1', address: ethers.getAddress(w.mk.pool.router) }], assets: [{ address: w.U, symbol: 'USDC', decimals: 6, price8: 100000000n }], maxLadderUsd: 1000, headroomPct: 20, topUpEth: 0.001, v2 };
  const fresh = await D.plan({ ...base, contract: null });
  assert.strictEqual(fresh.deploy, true);
  assert.deepStrictEqual(fresh.steps.filter((s) => s.fn === 'setFactory').map((s) => s.args[2]), [0, 30]);
  const d = await D.deployContract(owner, D.loadArtifact(D.ARTIFACT_V2), w.aavePool, 6_000_000n, () => {}, v2.vault);
  for (const s of fresh.steps.filter((x) => x.fn)) await (await owner.sendTransaction(D.txFor(s, d.address))).wait();
  const again = await D.plan({ ...base, contract: d.address });
  assert.deepStrictEqual(again.steps.filter((s) => s.fn), [], 'everything already in place');
  assert.ok(again.kept.some((k) => /v2f factory already allowed \(fee 30 bps\)/.test(k)));
  // V3 lookup bookkeeping: mode 0 (plain V3) already the default, mode 1 (CL tick spacing) planned as its own step
  const lkKept = await D.plan({ ...base, contract: d.address, v2: { ...v2, lookups: [{ id: 'v3f', address: v2.factories[0].address, mode: 0 }] } });
  assert.ok(lkKept.kept.some((_k) => /lookup already mode 0/), JSON.stringify(lkKept.kept));
  const lkWant = await D.plan({ ...base, contract: d.address, v2: { ...v2, lookups: [{ id: 'clf', address: v2.factories[0].address, mode: 1 }] } });
  assert.deepStrictEqual(lkWant.steps.filter((s) => s.fn).map((s) => [s.fn, s.args[1]]), [['setV3Lookup', 1]]);
  // a fee set below the measured one would make every pair swap revert: the plan corrects it
  const arbD = new ethers.Contract(d.address, D.IFACE, owner); await (await arbD.setFactory(v2.factories[1].address, true, 20)).wait();
  const fix = await D.plan({ ...base, contract: d.address });
  assert.deepStrictEqual(fix.steps.filter((x) => x.fn).map((x) => [x.fn, x.args[2]]), [['setFactory', 30]]);
  assert.match(fix.steps[0].why, /was 20/);
  // a v1-style contract (no VAULT) at the address: deploy a new v2, keep the old one
  const v1 = await new ethers.ContractFactory(JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'ChronosFlashArb.json'), 'utf8')).abi, JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'ChronosFlashArb.json'), 'utf8')).bytecode, owner).deploy(w.aavePool);
  await v1.waitForDeployment();
  const rep = await D.plan({ ...base, contract: await v1.getAddress() });
  assert.strictEqual(rep.deploy, true); assert.strictEqual(rep.replaces, await v1.getAddress());
  // a v2 wired to another vault is refused
  const odd = await new ethers.ContractFactory(art2().abi, art2().bytecode, owner).deploy(...D.ctorArgs(art2(), w.aavePool, { vault: '0x' + '1'.repeat(40) })); await odd.waitForDeployment();
  await assert.rejects(D.plan({ ...base, contract: await odd.getAddress() }), /borrows from Balancer vault/);
});
