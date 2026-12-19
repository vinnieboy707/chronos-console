'use strict';
// Shadow test: your contract's exact call against real chain state, with nothing sent.
//  preflight() checks every requirement ChronosFlashArb and the flash-loan provider impose for this exact call,
//              including a v3 (3.3.0+) contract's token allowlist: the loan asset and every leg's tokenOut.
//  simulate()  runs execute(...) as an eth_call from your executor and returns the profit the contract itself computes
//              (its return value) or the contract's own error, decoded. v1: execute(asset, amount, minProfit, deadline,
//              5-field legs) · v2: + source and a direct-swap leg · v3: source + the shipped artifact's 7-field leg.
// A "shadow win" is a simulation that succeeds with net profit (after the flash fee, which the contract pays, and
// gas at the live price) at or above your floor. Shadow wins are what can switch live execution on.
const fs = require('fs');
const path = require('path');
const { ethers } = require('ethers');

const IFACE = new ethers.Interface(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'contract_abi.json'), 'utf8')));
// contract v2 (ChronosFlashArbV2): execute(source, asset, amount, minProfit, deadline, legs[dex, target, tokenOut, fee, minOut])
const IFACE2 = new ethers.Interface(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'contracts', 'v2', 'ChronosFlashArbV2.json'), 'utf8')).abi);
// contract v3 (ChronosFlashArbV3): its interface is the shipped artifact, read by lib/encode.cjs. It is loaded on first use,
// not at require time, so a missing or unreadable artifact fails the call that needs it instead of every import of this file.
const iface3 = () => require('./encode.cjs').load().iface;
// v3 must NOT fall through to IFACE: the v1 ABI has five fields with no `source` and a five-field leg, so a v3 params
// object encoded with it would build a different function's calldata and revert (or worse, match nothing) on the contract
// that ships in contracts/v3.
const ifaceFor = (p) => (p && p.v === 3 ? iface3() : p && p.v === 2 ? IFACE2 : IFACE);
// ChronosFlashArbV4 4.2.0 (chronos-arb-contracts ce59339, src/ChronosFlashArbV4.sol) is kind 3 here: the same execute()
// as V3 (same 7-field Leg, so the same selector 0x5bd1cb5a), plus executeFrom(source, lender, …) for the lenders the caller
// names per call. The signatures are the contract's own, copied from its source and checked against solc's ABI in
// test/v4call.test.cjs. Enums encode as uint8. Sources 0–3 (AaveV3, BalancerV2, MorphoBlue, UniswapV4) are fixed lenders
// and must go through execute(): executeFrom with a nonzero lender for them reverts BadSource. Sources 4–6 (BalancerV3,
// V3PoolFlash, V2PairFlash) must go through executeFrom with the lender the scanner recorded (flash.lender).
const V4_LEG_TUPLE = '(uint8,address,address,uint24,int24,address,uint256)[]';
const V4_SIGNATURES = Object.freeze({
  execute: `execute(uint8,address,uint256,uint256,uint256,${V4_LEG_TUPLE})`,
  executeFrom: `executeFrom(uint8,address,address,uint256,uint256,uint256,${V4_LEG_TUPLE})`,
});
const V4_LEG = '(uint8 dex, address target, address tokenOut, uint24 fee, int24 tickSpacing, address hook, uint256 minOut)[] legs';
const IFACE4 = new ethers.Interface([
  `function execute(uint8 source, address asset, uint256 amount, uint256 minProfit, uint256 deadline, ${V4_LEG}) returns (uint256 profit)`,
  `function executeFrom(uint8 source, address lender, address asset, uint256 amount, uint256 minProfit, uint256 deadline, ${V4_LEG}) returns (uint256 profit)`,
  'function balancerV3Vault() view returns (address)',
  'error BadSource()', 'error BadCaller()', 'error SameRole()', 'error OwnerIsDeployer()',
]);
// the selectors from the exact signature strings (keccak256, ethers.id); a fragment that drifted from them refuses to load
const V4_SELECTORS = Object.freeze(Object.fromEntries(Object.entries(V4_SIGNATURES).map(([k, sig]) => [k, ethers.id(sig).slice(0, 10)])));
for (const k of Object.keys(V4_SIGNATURES)) {
  const f = IFACE4.getFunction(k);
  if (f.format('sighash') !== V4_SIGNATURES[k] || f.selector !== V4_SELECTORS[k]) throw new Error(`the V4 ${k} fragment is not ${V4_SIGNATURES[k]}: refusing to load an encoder that would build another function's call`);
}
const V4_LEG_NAMES = IFACE4.getFunction('executeFrom').inputs[6].arrayChildren.components.map((c) => c.name);
const FIXED_SOURCES = 4; // 0–3 are named by the contract; 4–6 by the caller
const MAX_SOURCE = 6;

/**
 * Which ChronosFlashArbV4 function a kind-3 params object must call, and with what source and lender. Refuses (throws)
 * rather than guessing: a source outside 0–6, a per-call source (4–6) without a nonzero lender address, a fixed source
 * (0–3) with a nonzero lender, or a recorded `call` that disagrees with the source.
 */
function v4Call(p) {
  const raw = p.source === undefined || p.source === null ? 0 : p.source;
  const source = Number(raw);
  if (!Number.isInteger(source) || source < 0 || source > MAX_SOURCE) throw new Error(`source ${raw} is not one of ChronosFlashArbV4's lenders (0–${MAX_SOURCE}): refusing to encode`);
  const given = p.lender === undefined || p.lender === null || p.lender === '' ? null : String(p.lender);
  const zero = !given || given.toLowerCase() === ethers.ZeroAddress;
  if (source >= FIXED_SOURCES) {
    if (zero || !ethers.isAddress(given)) throw new Error(`source ${source} is named per call: executeFrom needs the lender's address (flash.lender) and got ${given || 'none'}; the contract would revert BadSource — refusing to encode`);
    if (p.call !== undefined && p.call !== 'executeFrom') throw new Error(`source ${source} must be sent through executeFrom, but the params say ${p.call}: refusing to encode`);
    return { fn: 'executeFrom', source, lender: ethers.getAddress(given) };
  }
  if (!zero) throw new Error(`source ${source} is a fixed lender: it goes through execute(), which takes no lender, and ${given} was given (executeFrom with a lender for 0–3 reverts BadSource) — refusing to encode`);
  if (p.call !== undefined && p.call !== 'execute') throw new Error(`source ${source} must be sent through execute, but the params say ${p.call}: refusing to encode`);
  return { fn: 'execute', source, lender: ethers.ZeroAddress };
}
const CURVE_COINS = ['function coins(uint256) view returns (address)'];

function revertData(e) {
  for (const d of [e && e.data, e && e.info && e.info.error && e.info.error.data, e && e.error && e.error.data]) {
    if (typeof d === 'string' && /^0x[0-9a-fA-F]*$/.test(d)) return d;
    if (d && typeof d.data === 'string') return d.data;
  }
  return null;
}
/** The contract's own error (Unprofitable, Slippage, NotOperator, …) with its arguments, or the node's message. */
function decodeError(e) {
  const d = revertData(e);
  const ifaces = [IFACE4, IFACE2, IFACE];
  try { ifaces.unshift(iface3()); } catch (_) { /* no artifact on this install: the v1/v2 errors still decode */ }
  if (d && d.length >= 10) for (const I of ifaces) { try { const x = I.parseError(d); if (x) return `${x.name}(${x.args.map(String).join(', ')})`; } catch (_) { /* not this contract's */ } }
  return String((e && (e.shortMessage || e.message)) || e).split('\n')[0].slice(0, 160);
}
/**
 * The exact calldata. v3 legs are the artifact's 7-field tuple, in the artifact's own field order (read from its ABI, never
 * typed here): (dex, target, tokenOut, fee, tickSpacing, hook, minOut). v1 and v2 stay byte-for-byte what they were.
 */
const encodeExecute = (p) => (p.v === 3
  ? (() => {
    const { names, iface } = require('./encode.cjs').load();
    const legs = p.legs.map((l) => {
      const missing = names.filter((n) => l[n] === undefined);
      if (missing.length) throw new Error(`v3 leg is missing ${missing.join(', ')}: refusing to encode a partial struct`);
      return names.map((n) => l[n]);
    });
    const call = v4Call(p);
    if (call.fn === 'execute') return iface.encodeFunctionData('execute', [call.source, p.asset, p.amount, p.minProfit, p.deadline, legs]);
    // executeFrom: the artifact (V3) has no such function, so the V4 fragment encodes it, with the legs in V4's field order
    if (names.join() !== V4_LEG_NAMES.join()) throw new Error(`the shipped Leg (${names.join(', ')}) is not V4's (${V4_LEG_NAMES.join(', ')}): refusing to encode executeFrom`);
    const data = IFACE4.encodeFunctionData('executeFrom', [call.source, call.lender, p.asset, p.amount, p.minProfit, p.deadline, legs]);
    const back = IFACE4.decodeFunctionData('executeFrom', data);
    if (Number(back[0]) !== call.source || back[1] !== call.lender || back[2].toLowerCase() !== String(p.asset).toLowerCase() || back[3] !== BigInt(p.amount) || back[6].length !== legs.length) throw new Error('the executeFrom call does not decode back to what was built: refusing to return it');
    return data;
  })()
  : p.v === 2
    ? IFACE2.encodeFunctionData('execute', [p.source || 0, p.asset, p.amount, p.minProfit, p.deadline, p.legs.map((l) => [l.v2dex, l.target, l.tokenOut, l.fee, l.minOut])])
    : IFACE.encodeFunctionData('execute', [p.asset, p.amount, p.minProfit, p.deadline, p.legs.map((l) => [l.dex, l.router, l.tokenOut, l.fee, l.minOut])]));

/**
 * Every requirement for this exact call, read at one block.
 * aave: { pool, flashEnabled, availableLiquidity|null } from the scanner's reading of the Aave reserve.
 * A v3 call whose shipped ABI has the token allowlist (ChronosFlashArbV3 3.3.0 R1) also checks allowedTokens for the
 * loan asset and every leg's tokenOut (the contract reverts TokenNotAllowed otherwise), naming setToken(token, true)
 * for each one missing. If the contract cannot answer allowedTokens, the check fails closed (READINESS R-COR-8).
 */
async function preflight({ provider, contract, executor, params, aave, flash = null, blockTag = 'latest' }) {
  const v2 = params.v === 2;
  const v3 = params.v === 3;
  const c = new ethers.Contract(contract, ifaceFor(params), provider);
  const o = { blockTag };
  // v3 router legs are dex 0 (UniV3Router) and 1 (UniV2Router) and name the router in `target`; a v3 leg has no `router`
  // field at all. Every other v3 leg is pool-, pair-, Curve- or V4-direct and needs no router allowlist.
  // On ChronosFlashArbV4, Dex 6 (UniV3RouterLegacy) is a router leg too and needs the same allowlist.
  const routerLegs = params.legs.filter((l) => (v3 ? l.dex === 0 || l.dex === 1 || l.dex === 6 : !v2 || l.v2dex === 0 || l.v2dex === 1));
  const routers = [...new Set(routerLegs.map((l) => ethers.getAddress(v3 || v2 ? l.target : l.router)))];
  // direct legs: a Curve leg (v2dex 4) has a pool but no factory; the others name the factory their pool/pair belongs to.
  // v3 legs carry no factory field (the contract resolves the pool from its own allowlist), so there is nothing to check here.
  const direct = v2 ? params.legs.filter((l) => l.v2dex === 2 || l.v2dex === 3) : [];
  const curvePools = v2 ? [...new Set(params.legs.filter((l) => l.v2dex === 4).map((l) => ethers.getAddress(l.target)))] : [];
  const factories = [...new Set(direct.map((l) => ethers.getAddress(l.factory)))];
  // v3's Source enum: 0 Aave, 1 Balancer, 2 Morpho Blue, 3 Uniswap V4. A v3 leg set must be checked against the lender the
  // call actually names, not against Aave by default.
  const source = Number(params.source) || 0;
  const balancer = (v2 || v3) && source === 1;
  const morpho = (v2 || v3) && source === 2;
  const v4loan = v3 && source === 3;
  // ChronosFlashArbV4 4.2.0 per-call lenders (4 Balancer V3, 5 a V3-style pool, 6 a V2 pair): the call names the lender,
  // so the checks are about that address, never Aave's. v4Call refuses a per-call source without its lender.
  const perCall = v3 && source >= FIXED_SOURCES ? v4Call(params) : null;
  const [code, block, paused, isOp, cap, pool, maxLegs, vault, ...rest] = await Promise.all([
    provider.getCode(contract, blockTag), provider.getBlock(blockTag), c.paused(o), c.operators(executor, o), c.maxLoan(params.asset, o), c.POOL(o), c.MAX_LEGS(o), v2 || v3 ? c.VAULT(o) : null,
    ...routers.map((r) => c.allowedRouters(r, o)),
    ...factories.flatMap((f) => [c.allowedFactories(f, o), c.v2FeeBps(f, o), c.v3Lookup(f, o).catch(() => 0)]),
    ...curvePools.map((p) => c.allowedCurvePools(p, o).catch(() => false)),
  ]);
  const allowed = rest.slice(0, routers.length);
  const fstate = rest.slice(routers.length, routers.length + factories.length * 3);
  const curveAllowed = rest.slice(routers.length + factories.length * 3);
  const factoryOk = factories.map((_, i) => !!fstate[i * 3]);
  const factoryFee = factories.map((_, i) => Number(fstate[i * 3 + 1]));
  const factoryLookup = factories.map((_, i) => Number(fstate[i * 3 + 2]));
  const amount = BigInt(params.amount);
  // ChronosFlashArbV3 3.3.0 R1: the loan asset and every leg's output must be on the owner's token allowlist. Asked only
  // when the interface this call is encoded with has allowedTokens (v1 and v2 have none). A read that fails is null and
  // fails the check: a contract that cannot say a token is allowed is not assumed to allow it.
  const tokenList = v3 && !!ifaceFor(params).getFunction('allowedTokens');
  const tokens = tokenList ? [...new Set([params.asset, ...params.legs.map((l) => l.tokenOut)].map((t) => ethers.getAddress(t)))] : [];
  const tokenOk = await Promise.all(tokens.map((t) => c.allowedTokens(t, o).then((x) => x === true, () => null)));
  const tokenUnread = tokens.filter((_, i) => tokenOk[i] === null);
  const morphoOf = morpho ? await c.MORPHO(o).catch(() => null) : null;
  const v4Of = v4loan ? await c.V4(o).catch(() => null) : null;
  // A V4 loan holds the PoolManager's unlock, which is not reentrant, so a V4 swap leg under it is refused with NestedV4.
  const nestedV4 = v4loan && params.legs.some((l) => l.dex === 5);
  const b3Of = perCall && perCall.source === 4 ? await new ethers.Contract(contract, IFACE4, provider).balancerV3Vault(o).catch(() => null) : null;
  const lc = (x) => String(x || '').toLowerCase();
  const lender = perCall
    ? [{ name: 'the call names the lender the scan chose', ok: !flash || !flash.lender || lc(flash.lender) === lc(perCall.lender) },
      ...(perCall.source === 4 ? [{ name: 'contract borrows from this Balancer V3 vault (balancerV3Vault)', ok: !!b3Of && b3Of !== ethers.ZeroAddress && lc(b3Of) === lc(perCall.lender), fix: `owner: setBalancerV3Vault(${perCall.lender})` }]
        : [{ name: 'the lending pool or pair is not a leg of this route (it is locked while it lends)', ok: !params.legs.some((l) => lc(l.target) === lc(perCall.lender)) }]),
      { name: 'the lender holds enough to lend', ok: !!flash && (flash.available === null || flash.available === undefined || amount <= BigInt(flash.available)) }]
    : morpho
    ? [{ name: 'contract borrows from this Morpho Blue', ok: !!morphoOf && !!flash && String(morphoOf).toLowerCase() === String(flash.vault).toLowerCase() },
      { name: 'Morpho Blue holds enough to lend', ok: !!flash && (flash.available === null || flash.available === undefined || amount <= BigInt(flash.available)) }]
    : v4loan
    ? [{ name: 'contract has the Uniswap V4 PoolManager this loan uses', ok: !!v4Of && v4Of !== ethers.ZeroAddress && (!flash || !flash.vault || String(v4Of).toLowerCase() === String(flash.vault).toLowerCase()) },
      { name: 'no Uniswap V4 swap leg under a V4 loan (unlock is not reentrant: NestedV4)', ok: !nestedV4 }]
    : balancer
    ? [{ name: 'contract borrows from this Balancer vault', ok: !!vault && !!flash && String(vault).toLowerCase() === String(flash.vault).toLowerCase() },
      { name: 'Balancer has the liquidity to lend', ok: !!flash && (flash.available === null || flash.available === undefined || amount <= BigInt(flash.available)) }]
    : [{ name: 'contract uses this Aave pool', ok: !!aave && String(pool).toLowerCase() === String(aave.pool).toLowerCase() },
      { name: 'Aave reserve active, not frozen/paused, flash loans on', ok: !!(aave && aave.flashEnabled) },
      { name: 'Aave has the liquidity to lend', ok: !aave || aave.availableLiquidity === null || aave.availableLiquidity === undefined || amount <= BigInt(aave.availableLiquidity) }];
  const checks = [
    { name: 'contract deployed at this address', ok: !!code && code !== '0x' },
    { name: 'contract not paused', ok: !paused, fix: 'owner: unpause()' },
    { name: 'executor is an operator', ok: !!isOp, fix: `owner: setOperator(${executor}, true)` },
    { name: 'every router allowed', ok: allowed.every(Boolean), fix: routers.filter((_, i) => !allowed[i]).map((r) => `owner: setRouter(${r}, true)`).join('; ') },
    ...(v2 ? [{ name: 'every pool/pair factory allowed', ok: factoryOk.every(Boolean), fix: factories.filter((_, i) => !factoryOk[i]).map((f) => `owner: setFactory(${f}, true, fee)`).join('; ') }] : []),
    ...(curvePools.length ? [{ name: 'every Curve pool allowed', ok: curveAllowed.every(Boolean), fix: curvePools.filter((_, i) => !curveAllowed[i]).map((p) => `owner: setCurvePool(${p}, true)`).join('; ') }] : []),
    ...(tokenList ? [{
      name: 'every token allowed (the loan asset and each leg output)',
      ok: tokenOk.every((x) => x === true),
      fix: tokenUnread.length
        ? `${contract} answered no allowedTokens(${tokenUnread.join(', ')}): it is not a build with the token allowlist, or the node failed; not sent`
        : tokens.filter((_, i) => tokenOk[i] === false).map((t) => `owner: setToken(${t}, true)`).join('; '),
    }] : []),
    { name: 'amount within maxLoan for the asset', ok: amount <= cap, fix: `owner: setMaxLoan(${params.asset}, ≥ ${amount})` },
    { name: 'legs within MAX_LEGS', ok: params.legs.length <= Number(maxLegs) },
    { name: 'minProfit above zero (reverts instead of losing)', ok: BigInt(params.minProfit) > 0n },
    { name: 'deadline in the future', ok: Number(params.deadline) > Number(block.timestamp) },
    ...lender,
  ];
  // Camelot-style V2 pairs: the contract swaps with the fee the owner stored for the factory, not the leg's.
  // The leg carries the fee the scanner measured (when it had one), so a mismatch is caught here with the exact call.
  const at = (f) => factories.indexOf(f);
  for (const f of new Set(direct.filter((l) => l.v2dex === 3).map((l) => ethers.getAddress(l.factory)))) {
    const leg = direct.find((l) => l.v2dex === 3 && ethers.getAddress(l.factory) === f);
    const measured = Number(leg.fee) > 0 ? Number(leg.fee) : null;
    const fee = factoryFee[at(f)];
    checks.push({
      name: measured ? `V2 pair factory fee is the measured ${measured} bps` : 'V2 pair factory fee is set to the measured bps',
      ok: fee > 0 && (measured === null || fee === measured || fee === measured + 1), // deploy sets measured + 1 so the contract never understates
      fix: `owner: setFactory(${f}, true, ${measured === null ? '<measured bps>' : Math.min(9999, measured + 1)})`,
    });
  }
  // Dromos/Ramses CL pools: the contract resolves the pool by tick spacing only in lookup mode 1, and a CL factory
  // must carry fee 0 (the fee lives inside the pool). Without both, a pool-direct leg cannot be simulated.
  for (const f of new Set(direct.filter((l) => l.v2dex === 2 && (l.kind === 'dromos' || l.kind === 'ramses')).map((l) => ethers.getAddress(l.factory)))) {
    const leg = direct.find((l) => l.v2dex === 2 && (l.kind === 'dromos' || l.kind === 'ramses') && ethers.getAddress(l.factory) === f);
    const fee = factoryFee[at(f)], lookup = factoryLookup[at(f)];
    const fix = [];
    if (fee !== 0) fix.push(`setFactory(${f}, true, 0)`);
    if (lookup !== 1) fix.push(`setV3Lookup(${f}, 1)`);
    checks.push({
      name: `${leg.kind === 'ramses' ? 'Ramses' : 'Dromos'} CL factory: fee 0 and lookup mode 1 (tick spacing)`,
      ok: fee === 0 && lookup === 1,
      fix: fix.length ? 'owner: ' + fix.join(' + ') : undefined,
    });
  }
  // Curve legs: fee packs the pool's coin indexes as (i << 8) | j. They must name this leg's tokenIn and tokenOut;
  // otherwise exchange() trades the wrong coins (or the contract reverts PoolNotAllowed).
  for (let n = 0; n < params.legs.length; n++) {
    const leg = params.legs[n];
    if (!v2 || leg.v2dex !== 4) continue;
    const tokenIn = n ? params.legs[n - 1].tokenOut : params.asset;
    const i = Number(leg.fee) >> 8, j = Number(leg.fee) & 0xff;
    let ok = false, fix = null;
    try {
      const p = new ethers.Contract(leg.target, CURVE_COINS, provider);
      const [ci, cj] = await Promise.all([p.coins(i, o), p.coins(j, o)]);
      ok = i !== j && ci.toLowerCase() === String(tokenIn).toLowerCase() && cj.toLowerCase() === String(leg.tokenOut).toLowerCase();
      if (!ok) { // find the indexes this pool actually uses, for the exact leg fee
        const find = async (addr) => { for (let k = 0; k < 8; k++) { try { if ((await p.coins(k, o)).toLowerCase() === String(addr).toLowerCase()) return k; } catch (_) { return null; } } return null; };
        const [a, b] = await Promise.all([find(tokenIn), find(leg.tokenOut)]);
        fix = a !== null && b !== null ? `leg fee = ${(a << 8) | b} (coin index ${a} -> ${b})` : "rebuild the Curve leg with this pool's coin indexes";
      }
    } catch (_) { fix = "rebuild the Curve leg with this pool's coin indexes"; }
    checks.push({ name: `Curve leg ${n + 1} fee indexes point at tokenIn and tokenOut`, ok, fix: fix || undefined });
  }
  return { ok: checks.every((x) => x.ok), checks, block: Number(block.number), timestamp: Number(block.timestamp) };
}

/** execute(...) as an eth_call from the executor: the contract's own profit figure, or its own error. */
async function simulate({ provider, contract, executor, params, blockTag = 'latest' }) {
  const data = encodeExecute(params);
  const tx = { from: executor, to: contract, data };
  let profit;
  try {
    const ret = await provider.call({ ...tx, blockTag });
    profit = params.v === 3 && v4Call(params).fn === 'executeFrom' ? IFACE4.decodeFunctionResult('executeFrom', ret)[0] : ifaceFor(params).decodeFunctionResult('execute', ret)[0];
  } catch (e) { return { ok: false, error: decodeError(e), data }; }
  let gas = null;
  try { gas = await provider.estimateGas(tx); } catch (e) { return { ok: false, error: 'gas estimate failed: ' + decodeError(e), data, profit }; }
  return { ok: true, profit, gas, data };
}

/**
 * One shadow run for one approved candidate: preflight, then the simulation, priced in USD.
 * px: { assetPrice8, decimals, ethPrice8, gasPriceWei }. floorUsd: MIN_NET_PROFIT_USD.
 */
async function run({ provider, contract, executor, cand, aave, px, floorUsd, blockTag }) {
  const at = Date.now();
  const base = { at, route: cand.routeKey || null, asset: cand.runParams.asset, amount: cand.runParams.amount, quotedNetUsd: cand.netUsd };
  let pf;
  try { pf = await preflight({ provider, contract, executor, params: cand.runParams, aave, flash: cand.flash, blockTag }); } catch (e) { return { ...base, ok: false, win: false, stage: 'preflight', error: decodeError(e) }; }
  if (!pf.ok) return { ...base, ok: false, win: false, stage: 'preflight', block: pf.block, failed: pf.checks.filter((c) => !c.ok).map((c) => ({ name: c.name, fix: c.fix || null })) };
  const sim = await simulate({ provider, contract, executor, params: cand.runParams, blockTag });
  if (!sim.ok) return { ...base, ok: false, win: false, stage: 'simulation', block: pf.block, error: sim.error };
  const profitUsd = Number((sim.profit * BigInt(px.assetPrice8)) / 10n ** BigInt(px.decimals)) / 1e8;
  const gasUsd = Number((sim.gas * BigInt(px.gasPriceWei) * BigInt(px.ethPrice8)) / 10n ** 18n) / 1e8;
  const netUsd = profitUsd - gasUsd;
  return { ...base, ok: true, win: netUsd >= floorUsd, stage: 'done', block: pf.block, profit: sim.profit.toString(), profitUsd, gas: sim.gas.toString(), gasUsd, netUsd };
}

module.exports = { preflight, simulate, run, decodeError, encodeExecute, v4Call, IFACE, IFACE2, IFACE4, V4_SIGNATURES, V4_SELECTORS };
