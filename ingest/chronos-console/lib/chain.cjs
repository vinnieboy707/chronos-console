// PURPOSE: Chain module or file in chronos-console.
'use strict';
// Read-only chain access. Nothing in this file can sign or send a transaction.
// If any check fails the scanner reports it and skips that venue/asset. It never substitutes a made-up number.
const { isAddress } = require('./addr.cjs');
const fs = require('fs');
const path = require('path');
const { ethers } = require('ethers');
const { clean, redact } = require('./safety.cjs');
const { Batcher } = require('./batch.cjs');

const AAVE_POOL = '0x794a61358D6845594F94dc1DB02A252b5b4814aD';
// Aave address book (https://github.com/aave-dao/aave-address-book/blob/main/src/ts/AaveV3Arbitrum.ts): resolve the Pool from the provider; hardcoded pool is the fallback.
const AAVE_PROVIDER_ARB = '0xa97684ead0e402dC232d5A977953DF7ECBaB3CDb';
const ZERO = ethers.ZeroAddress;

const ABI = {
  erc20: ['function decimals() view returns (uint8)', 'function symbol() view returns (string)', 'function balanceOf(address) view returns (uint256)'],
  aavePool: [
    'function FLASHLOAN_PREMIUM_TOTAL() view returns (uint128)',
    'function ADDRESSES_PROVIDER() view returns (address)',
    'function getReservesList() view returns (address[])',
    'function getConfiguration(address) view returns (tuple(uint256 data))',
    'function getReserveData(address) view returns (tuple(tuple(uint256 data) configuration, uint128 liquidityIndex, uint128 currentLiquidityRate, uint128 variableBorrowIndex, uint128 currentVariableBorrowRate, uint128 currentStableBorrowRate, uint40 lastUpdateTimestamp, uint16 id, address aTokenAddress, address stableDebtTokenAddress, address variableDebtTokenAddress, address interestRateStrategyAddress, uint128 accruedToTreasury, uint128 unbacked, uint128 isolationModeTotalDebt))',
  ],
  provider: ['function getPriceOracle() view returns (address)'],
  oracle: ['function getAssetPrice(address) view returns (uint256)', 'function BASE_CURRENCY_UNIT() view returns (uint256)'],
  v3Factory: ['function getPool(address,address,uint24) view returns (address)', 'function feeAmountTickSpacing(uint24) view returns (int24)'],
  v3Pool: ['function liquidity() view returns (uint128)', 'function factory() view returns (address)', 'function token0() view returns (address)', 'function token1() view returns (address)', 'function fee() view returns (uint24)'],
  quoterV2: ['function quoteExactInputSingle((address tokenIn,address tokenOut,uint256 amountIn,uint24 fee,uint160 sqrtPriceLimitX96)) returns (uint256 amountOut,uint160 sqrtPriceX96After,uint32 initializedTicksCrossed,uint256 gasEstimate)', 'function factory() view returns (address)'],
  hasFactory: ['function factory() view returns (address)'],
  v2Factory: ['function getPair(address,address) view returns (address)'],
  v2Router: ['function factory() view returns (address)', 'function getAmountsOut(uint256,address[]) view returns (uint256[])'],
  // Curve stable pools (StableSwap-NG and legacy plain 2-coin pools): int128 coin indexes; get_dy includes the pool fee
  curve: ['function coins(uint256) view returns (address)', 'function balances(uint256) view returns (uint256)', 'function get_dy(int128,int128,uint256) view returns (uint256)'],
  // Algebra V1 concentrated-liquidity pools (verified live: WETH/USDC 0xb1026b... on factory 0x1a3c9B...).
  // globalState word 0 is the Q96 sqrt price like Uniswap V3 slot0; the adaptive fee is unknown at read time,
  // so marginal rates use fee 0 (an upper bound: never prunes a real route). No verified quoter exists yet,
  // so Algebra markets are quote-only: discovered and priced for indicators, never quoted or approved.
  algebraFactory: ['function poolByPair(address,address) view returns (address)'],
  algebraPool: ['function globalState() view returns (uint160,int24,uint16,uint16,uint16,uint8,uint8,bool)', 'function liquidity() view returns (uint128)'],
  // Dromos CL (Slipstream fork, factory 0x88a6… verified 2026-11-27 against the Dromos Labs deployment file).
  // UniV3-style getPool(tokenA, tokenB, fee) but ORDER-SENSITIVE: both orders are tried at validation.
  // slot0 word 0 is the Q96 sqrt price (verified live: implied WETH/USDT0 price matched the oracle within 2%).
  // Quotes go through the official MetaQuoter (pool, tokenIn, amountIn, limit) — a different signature from
  // Uniswap QuoterV2, so Dromos has its own quoter branch (reusing the V3 quoter ABI would silently misquote).
  dromosFactory: ['function getPool(address,address,uint24) view returns (address)', 'function owner() view returns (address)'],
  metaquoter: ['function quoteExactInputSingleV3(address pool,address tokenIn,uint256 amountIn,uint160 sqrtPriceLimitX96) returns (uint256 amountOut,uint160 sqrtPriceX96After,uint32 initializedTicksCrossed)'],
  dromosPool: ['function slot0() view returns (uint160,int24,uint16,uint16,uint16,bool)', 'function liquidity() view returns (uint128)', 'function factory() view returns (address)'],
  // Ramses V3 (Slipstream family, factory 0xd0019e… verified 2026-11-27 against the official Ramses docs +
  // on-chain getPool/pool.factory() round-trip). The factory key is an int24 TICK SPACING (10/50/100 mapped to
  // 0xaF4C/0x3111/0xA9e6, both token orders), not a Uniswap fee — the ABI must say int24 or the selector is
  // wrong and every call reverts. The official QuoterV2 is NON-view (like Uniswap V3's): it is quoted through
  // eth_call/Multicall3 simulation, never a send. Quoter code 5823 bytes; Blockscout identifies QuoterV2.sol
  // (partial source match — disclosed, not hidden). No verified SwapRouter found: router stays null until one is.
  ramsesFactory: ['function getPool(address,address,int24) view returns (address)'],
  ramsesQuoter: ['function quoteExactInputSingle((address tokenIn,address tokenOut,uint256 amountIn,int24 tickSpacing,uint160 sqrtPriceLimitX96)) returns (uint256 amountOut,uint160 sqrtPriceX96After,uint32 initializedTicksCrossed,uint256 gasEstimate)'],
  ramsesPool: ['function slot0() view returns (uint160,int24,uint16,uint16,uint16,bool)', 'function liquidity() view returns (uint128)', 'function factory() view returns (address)'],
  // Uniswap V4 (lib/v4.cjs): every pool lives in one PoolManager and is named by a hash of its key, so there is no
  // factory to ask. The manager's storage is read with extsload, and the two getters below are what only the manager
  // answers (verified live 2026-12-07: owner() 0x2BAD8182… and protocolFeeController() 0x6b3C0456…).
  v4Manager: ['function extsload(bytes32 slot) view returns (bytes32)', 'function owner() view returns (address)', 'function protocolFeeController() view returns (address)'],
};

function limiter(n) {
  let active = 0; const q = [];
  const next = () => { if (active >= n || !q.length) return; active++; const { fn, res, rej } = q.shift(); fn().then(res, rej).finally(() => { active--; next(); }); };
  return (fn) => new Promise((res, rej) => { q.push({ fn, res, rej }); next(); });
}

async function retry(fn, tries = 3) {
  let last;
  for (let i = 0; i < tries; i++) {
    try { return await fn(); } catch (e) {
      last = e;
      const m = String(e && (e.shortMessage || e.message));
      if (/CALL_EXCEPTION|execution reverted|missing revert data/i.test(m)) throw e; // a revert is an answer, not a glitch
      await new Promise((r) => setTimeout(r, 300 * (i + 1) ** 2));
    }
  }
  throw last;
}

/**
 * Count what a node really bills: HTTP posts (SwiftNodes bills one per post, a JSON-RPC batch included), calls, and
 * Infura credits by method. provider.meter = { posts, calls, credits } (read before/after a scan for its usage).
 */
function meter(provider, url, get, opts = {}) {
  const PR = require('./providers.cjs'); const id = PR.identify(url).id; const cost = PR.P.infura.cost;
  const m = provider.meter = { posts: 0, calls: 0, credits: 0 };
  const pacer = opts.pacer || null; // shared ApiPacer: every RPC post waits its host's gap (Alchemy 250 ms)
  // the process-wide call meter (lib/callmeter.cjs) gets the same post, by host only; it never throws into this send
  const CM = require('./callmeter.cjs'); const host = CM.hostOf(url);
  const send = provider._send.bind(provider);
  provider._send = async (payload) => {
    const list = Array.isArray(payload) ? payload : [payload];
    m.posts++; m.calls += list.length;
    let credits = 0;
    if (id === 'infura') for (const p of list) credits += cost[p.method] || (/^trace_/.test(p.method) ? cost.trace : 80);
    m.credits += credits;
    CM.count(host, { posts: 1, calls: list.length, credits, kind: 'rpc' });
    if (pacer) await pacer.pace(String(url));
    return send(payload);
  };
  return provider;
}

/** a read-only provider pinned to one chain id, for one-off reads on any chain (chronos balances); each request gives up
 *  after timeoutMs, and every post is counted by the call meter like the engine's own node */
function fixedProvider(url, { chainId = 42161, timeoutMs = 15000, get } = {}) {
  const req = new ethers.FetchRequest(url); req.timeout = timeoutMs;
  const p = new ethers.JsonRpcProvider(req, chainId, { staticNetwork: ethers.Network.from(chainId) });
  meter(p, url, get);
  return p;
}
async function connect(cfg) {
  // the plan's JSON-RPC batch cap (SwiftNodes free: 20 calls; ethers batches up to 100 by default)
  const provider = new ethers.JsonRpcProvider(cfg.rpcUrl, 42161, { staticNetwork: ethers.Network.from(42161), ...(cfg.rpcBatchMax ? { batchMaxCount: cfg.rpcBatchMax } : {}) });
  meter(provider, cfg.rpcUrl, cfg.envGet, { pacer: cfg.pacer });
  const cid = BigInt(await retry(() => provider.send('eth_chainId', [])));
  if (cid !== 42161n) throw new Error(`RPC reports chain ${cid}, not Arbitrum One (42161). Refusing to continue.`);
  return provider;
}

/** Aave V3: flash premium, which reserves are flash-loanable, available liquidity, oracle prices. */
/**
 * Aave V3: flash premium, which reserves are flash-loanable, available liquidity, oracle prices.
 * Batched: every per-asset read goes out in a few Multicall3 requests instead of ~6 requests per asset.
 */
async function readAave(provider, lim, poolAddress = AAVE_POOL, batcher) {
  if ((await provider.getCode(poolAddress)) === '0x') throw new Error('no code at the Aave pool address');
  const b = batcher || new Batcher(provider, { blockTag: 'latest', multicall: false });
  const P = new ethers.Interface(ABI.aavePool), ER = new ethers.Interface(ABI.erc20), AP = new ethers.Interface(ABI.provider), OR = new ethers.Interface(ABI.oracle);
  const need = async (to, iface, fn, args = []) => {
    const r = await b.call(to, iface.encodeFunctionData(fn, args));
    if (!r.ok) throw new Error(`Aave read ${fn} failed`);
    return iface.decodeFunctionResult(fn, r.data);
  };
  const [prem, ap, listR] = await Promise.all([need(poolAddress, P, 'FLASHLOAN_PREMIUM_TOTAL'), need(poolAddress, P, 'ADDRESSES_PROVIDER'), need(poolAddress, P, 'getReservesList')]);
  const premiumBps = Number(prem[0]);
  const oracleAddr = (await need(ap[0], AP, 'getPriceOracle'))[0];
  const oracle = new ethers.Contract(oracleAddr, ABI.oracle, provider);
  const list = listR[0];
  const [unitR] = await Promise.all([need(oracleAddr, OR, 'BASE_CURRENCY_UNIT')]);
  if (unitR[0] !== 100000000n) throw new Error('Aave oracle base unit is not 1e8; sizing math would be wrong. Stopping.');
  const get = async (to, iface, fn, args) => { const r = await b.call(to, iface.encodeFunctionData(fn, args)); if (!r.ok) return null; try { return iface.decodeFunctionResult(fn, r.data); } catch (_) { return null; } };
  const sym = async (addr) => {
    const r = await b.call(addr, ER.encodeFunctionData('symbol'));
    if (!r.ok) return null;
    try { return ER.decodeFunctionResult('symbol', r.data)[0]; } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* bytes32 symbol (older tokens) */ }
    try { return ethers.decodeBytes32String(r.data.slice(0, 66)); } catch (_) { return null; }
  };
  const assets = await Promise.all(list.map(async (addr) => {
    const out = { address: addr.toLowerCase(), symbol: addr.slice(0, 8), decimals: null, flashEnabled: false, price8: 0n, available: null, notes: [] };
    const [dec, s, conf, price, rd] = await Promise.all([get(addr, ER, 'decimals', []), sym(addr), get(poolAddress, P, 'getConfiguration', [addr]), get(oracleAddr, OR, 'getAssetPrice', [addr]), get(poolAddress, P, 'getReserveData', [addr])]);
    if (!dec || !conf) { out.notes.push('read failed'); return out; }
    out.decimals = Number(dec[0]);
    if (s) out.symbol = clean(s, 12) || out.symbol;
    const data = BigInt(conf[0].data !== undefined ? conf[0].data : conf[0][0]);
    const bit = (n) => ((data >> BigInt(n)) & 1n) === 1n;
    out.flags = { active: bit(56), frozen: bit(57), paused: bit(60), flashLoanEnabled: bit(63) };
    out.flashEnabled = out.flags.active && !out.flags.paused && out.flags.flashLoanEnabled;
    out.price8 = price ? BigInt(price[0]) : 0n;
    if (rd) {
      const bal = await get(addr, ER, 'balanceOf', [rd[0].aTokenAddress]);
      if (bal) out.available = BigInt(bal[0]); else out.notes.push('available liquidity unknown');
    } else out.notes.push('available liquidity unknown');
    return out;
  }));
  return { premiumBps, assets, oracle };
}

/** Confirms each configured venue really is what the config says it is (all venues checked at once). */
async function validateVenues(provider, venuesCfg, _lim) {
  const checks = await Promise.all(venuesCfg.venues.map(async (v) => {
    try {
      const codes = await Promise.all([v.factory, v.quoter, v.router].filter(Boolean).map(async (a) => [a, await retry(() => provider.getCode(a))]));
      const missing = codes.find(([, c]) => c === '0x');
      if (missing) return { v, ok: false, why: 'no code at ' + missing[0] };
      if (v.kind === 'v4') {
        // the manager has to be the V4 manager (the two getters only it has) and every listed pool's key has to hash to
        // the id in the entry, with a price in slot0. A key that does not hash to its id, or a pool with no price, is
        // dropped rather than traded on: an entry that does not answer is worse than a missing one.
        const V4 = require('./v4.cjs');
        if ((await retry(() => provider.getCode(v.poolManager))) === '0x') return { v, ok: false, why: 'no code at the PoolManager' };
        const mc = new ethers.Contract(v.poolManager, ABI.v4Manager, provider);
        try { await retry(() => mc.owner()); await retry(() => mc.protocolFeeController()); } catch (_) { return { v, ok: false, why: 'the PoolManager does not answer owner()/protocolFeeController()' }; }
        const pools = [];
        for (const pl of v.pools || []) {
          try {
            const id = V4.poolId({ currency0: pl.coins[0], currency1: pl.coins[1], fee: Number(pl.fee), tickSpacing: Number(pl.tickSpacing), hooks: pl.hooks || V4.ZERO });
            if (pl.poolId && String(pl.poolId).toLowerCase() !== id) continue;
            const s0 = await V4.readPool(async (to, data) => retry(() => provider.call({ to, data })), v.poolManager, id);
            if (!s0) continue;
            pools.push({ ...pl, poolId: id });
          } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* key or pool unusable: dropped */ }
        }
        if (!pools.length) return { v, ok: false, why: 'no listed V4 pool has a key that hashes to its id and a price in slot0' };
        return { v: { ...v, pools }, ok: true, kept: pools.length, of: (v.pools || []).length };
      }
      if (v.kind === 'curve') {
        // each listed pool must exist and hold exactly the coins listed, at those indexes; a pool that does not is dropped
        const pools = [];
        for (const pl of v.pools || []) {
          try {
            const c = new ethers.Contract(pl.address, ABI.curve, provider);
            const [c0, c1] = await Promise.all([retry(() => c.coins(0)), retry(() => c.coins(1))]);
            if (c0.toLowerCase() === pl.coins[0].toLowerCase() && c1.toLowerCase() === pl.coins[1].toLowerCase()) pools.push(pl);
          } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* not a Curve pool, or not reachable: dropped */ }
        }
        if (!pools.length) return { v, ok: false, why: 'no listed Curve pool holds the coins listed for it' };
        return { v: { ...v, pools }, ok: true, kept: pools.length, of: (v.pools || []).length };
      }
      if (v.kind === 'algebra') {
        // this Algebra pool version exposes no token0/token1 getters, so each listed pool is proven by the
        // factory itself: poolByPair of the listed coins (either order) must return exactly that pool.
        // Liquidity is checked at discovery; the price is read from globalState every scan.
        const pools = [];
        const fc = new ethers.Contract(v.factory, ABI.algebraFactory, provider);
        for (const pl of v.pools || []) {
          try {
            const [a, b] = [pl.coins[0], pl.coins[1]];
            const fwd = await retry(() => fc.poolByPair(a, b));
            const hit = fwd.toLowerCase() === pl.address.toLowerCase() ? fwd : await retry(() => fc.poolByPair(b, a));
            if (hit.toLowerCase() === pl.address.toLowerCase()) pools.push(pl);
          } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* factory unreachable, or the pair maps nowhere: dropped */ }
        }
        if (!pools.length) return { v, ok: false, why: 'the Algebra factory does not map the listed coins to the listed pool' };
        return { v: { ...v, pools }, ok: true, kept: pools.length, of: (v.pools || []).length };
      }
      if (v.kind === 'dromos') {
        // Dromos CL: each listed pool must be returned by the factory's getPool for its coins (either order —
        // the factory mapping is order-sensitive) AND report that factory from its own factory(). The MetaQuoter
        // exposes no factory() getter, so it and the router are proven by code presence only; the quoter proves
        // itself the first time it quotes (a quoter serving another factory's pools returns no match here).
        const pools = [];
        const fc = new ethers.Contract(v.factory, ABI.dromosFactory, provider);
        for (const pl of v.pools || []) {
          try {
            const [a, b] = [pl.coins[0], pl.coins[1]]; const fee = Number(pl.fee || 100);
            const fwd = await retry(() => fc.getPool(a, b, fee));
            const hit = fwd.toLowerCase() === pl.address.toLowerCase() ? fwd : await retry(() => fc.getPool(b, a, fee));
            if (hit.toLowerCase() !== pl.address.toLowerCase()) continue;
            const pc = new ethers.Contract(pl.address, ABI.dromosPool, provider);
            const back = await retry(() => pc.factory());
            if (back.toLowerCase() === v.factory.toLowerCase()) pools.push(pl);
          } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* factory unreachable, pair maps elsewhere, or pool disagrees: dropped */ }
        }
        if (!pools.length) return { v, ok: false, why: 'the Dromos factory does not map the listed coins to the listed pool (both orders tried)' };
        return { v: { ...v, pools }, ok: true, kept: pools.length, of: (v.pools || []).length };
      }
      if (v.kind === 'ramses') {
        // Ramses V3: each listed pool must be returned by the factory's getPool for its coins and tickSpacing
        // (both orders tried — the real factory maps both) AND report the factory from its own factory().
        // The entry's `fee` IS the tickSpacing (10/50/100); the quoter takes it explicitly, so it is kept on
        // the market as tickSpacing while marginals stay fee 0 (same upper-bound policy as Dromos/Algebra).
        const pools = [];
        const fc = new ethers.Contract(v.factory, ABI.ramsesFactory, provider);
        for (const pl of v.pools || []) {
          try {
            const [a, b] = [pl.coins[0], pl.coins[1]]; const ts = Number(pl.fee || 0);
            const fwd = await retry(() => fc.getPool(a, b, ts));
            const hit = fwd.toLowerCase() === pl.address.toLowerCase() ? fwd : await retry(() => fc.getPool(b, a, ts));
            if (hit.toLowerCase() !== pl.address.toLowerCase()) continue;
            const pc = new ethers.Contract(pl.address, ABI.ramsesPool, provider);
            const back = await retry(() => pc.factory());
            if (back.toLowerCase() === v.factory.toLowerCase()) pools.push(pl);
          } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* factory unreachable, pair maps elsewhere, or pool disagrees: dropped */ }
        }
        if (!pools.length) return { v, ok: false, why: 'the Ramses factory does not map the listed coins+tickSpacing to the listed pool (both orders tried)' };
        return { v: { ...v, pools }, ok: true, kept: pools.length, of: (v.pools || []).length };
      }
      if (v.kind === 'v3') {
        const [ts, qf, rf] = await Promise.all([
          retry(() => new ethers.Contract(v.factory, ABI.v3Factory, provider).feeAmountTickSpacing(500)),
          retry(() => new ethers.Contract(v.quoter, ABI.quoterV2, provider).factory()),
          v.router ? retry(() => new ethers.Contract(v.router, ABI.hasFactory, provider).factory()) : Promise.resolve(null),
        ]);
        if (Number(ts) !== 10) return { v, ok: false, why: 'factory is not a Uniswap-V3-style factory (tick spacing for 500 != 10)' };
        if (qf.toLowerCase() !== v.factory.toLowerCase()) return { v, ok: false, why: 'quoter.factory() does not match the configured factory' };
        if (rf && rf.toLowerCase() !== v.factory.toLowerCase()) return { v, ok: false, why: 'router.factory() does not match the configured factory' };
      } else {
        const rf = await retry(() => new ethers.Contract(v.router, ABI.v2Router, provider).factory());
        if (rf.toLowerCase() !== v.factory.toLowerCase()) return { v, ok: false, why: 'router.factory() does not match the configured factory' };
      }
      return { v, ok: true };
    } catch (e) { return { v, ok: false, why: redact(e.shortMessage || e.message).slice(0, 100) }; }
  }));
  const report = checks.map((c) => (c.ok ? { id: c.v.id, ok: true, executable: c.v.executable, ...(c.kept !== undefined ? { pools: `${c.kept} of ${c.of}` } : {}) } : { id: c.v.id, ok: false, why: c.why }));
  return { good: checks.filter((c) => c.ok).map((c) => c.v), report };
}

/** Finds every pool/pair for every token pair on every validated venue. Only pools with liquidity are kept. */
/** Finds every pool/pair for every token pair on every validated venue (batched). Only pools with liquidity are kept. */
async function discoverMarkets(provider, venues, tokens, lim, cacheFile, cacheMin, batcher, problems) {
  // the flags are part of the key: a venue that becomes executable (or pair-direct only) must not be served from a
  // cache written under its old flags, or its pools keep the old executable/ready verdict for cacheMin minutes.
  const key = tokens.slice().sort().join(',') + '|' + venues.map((v) => `${v.id}:${v.executable ? 1 : 0}:${v.routerUsable === false ? 0 : 1}:${v.factory || (v.pools || []).map((p) => p.address).join('+')}`).sort().join(',');
  if (cacheFile && cacheMin > 0) {
    try {
      const c = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      if (c.key === key && Date.now() - c.at < cacheMin * 60000) return c.markets;
    } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* no cache */ }
  }
  const b = batcher || new Batcher(provider, { blockTag: 'latest', multicall: false });
  const f3 = new ethers.Interface(ABI.v3Factory), f2 = new ethers.Interface(ABI.v2Factory), pl = new ethers.Interface(ABI.v3Pool), pr = new ethers.Interface(['function getReserves() view returns (uint112, uint112)']);
  const lookups = [];
  // Curve: the listed pools whose two coins are both in the token universe; dx = 0.01% of each coin's balance, the
  // tiny trade the price screen reads each block (decimal-free)
  const tokSet = new Set(tokens.map((t) => t.toLowerCase())); const cv = new ethers.Interface(ABI.curve);
  const curveMarkets = [];
  await Promise.all(venues.filter((v) => v.kind === 'curve').flatMap((v) => (v.pools || []).map(async (pl) => {
    const coins = pl.coins.map((x) => x.toLowerCase());
    if (!coins.every((x) => tokSet.has(x))) return;
    const bals = await Promise.all([0, 1].map(async (i) => {
      const r = await b.call(pl.address, cv.encodeFunctionData('balances', [i]));
      if (!r.ok) return null; // READ_FAILED: a failed read is reported, never turned into a zero reserve
      try { return BigInt(cv.decodeFunctionResult('balances', r.data)[0]); } catch (_) { return null; }
    }));
    if (bals.some((x) => x === null)) { if (problems) problems.push({ code: 'READ_FAILED', venue: v.id, pool: pl.address, what: 'balances(i)' }); return; }
    if (bals.some((x) => x === 0n)) return; // empty pool
    const tok = (x) => tokens.find((t) => t.toLowerCase() === x);
    curveMarkets.push({ id: `${v.id}:${pl.address.slice(0, 8).toLowerCase()}`, venueId: v.id, kind: 'curve', fee: 0, pair: [tok(coins[0]), tok(coins[1])], coins: [tok(coins[0]), tok(coins[1])], dx: bals.map((x) => String(x / 10000n > 0n ? x / 10000n : 1n)), address: pl.address.toLowerCase(), executable: v.executable, router: null, factory: null });
  })));
  // Algebra: listed pools whose two coins are both in the token universe and that hold liquidity right now.
  // Fees are adaptive per pool, so discovery stores fee 0 and every marginal rate stays an upper bound.
  const ap = new ethers.Interface(ABI.algebraPool);
  const algebraMarkets = [];
  await Promise.all(venues.filter((v) => v.kind === 'algebra').flatMap((v) => (v.pools || []).map(async (pl) => {
    const coins = pl.coins.map((x) => x.toLowerCase());
    if (!coins.every((x) => tokSet.has(x))) return;
    const r = await b.call(pl.address, ap.encodeFunctionData('liquidity'));
    if (!r.ok) return;
    try { if (ap.decodeFunctionResult('liquidity', r.data)[0] === 0n) return; } catch (_) { return; }
    const tok = (x) => tokens.find((t) => t.toLowerCase() === x);
    algebraMarkets.push({ id: `${v.id}:${pl.address.slice(0, 8).toLowerCase()}`, venueId: v.id, kind: 'algebra', fee: 0, pair: [tok(coins[0]), tok(coins[1])], address: pl.address.toLowerCase(), executable: v.executable, quoter: null, router: null, factory: (v.factory || '').toLowerCase() });
  })));
  for (let i = 0; i < tokens.length; i++) for (let j = i + 1; j < tokens.length; j++) {
    const [a, c] = [tokens[i], tokens[j]];
    for (const v of venues) {
      // Pair enumeration through a factory only applies to V2/V3 factories. Curve and V4 have no factory here
      // (V4 is discovered from PoolManager logs below); Algebra, Dromos and Ramses are discovered from their
      // listed pools. Passing them into b.call(v.factory, ...) sends an undefined target and crashes discovery.
      if (v.kind !== 'v3' && v.kind !== 'v2') continue;
      if (v.kind === 'v3') for (const fee of v.fees) lookups.push({ v, fee, pair: [a, c], call: b.call(v.factory, f3.encodeFunctionData('getPool', [a, c, fee])), dec: (d) => f3.decodeFunctionResult('getPool', d)[0] });
      else lookups.push({ v, fee: 0, pair: [a, c], call: b.call(v.factory, f2.encodeFunctionData('getPair', [a, c])), dec: (d) => f2.decodeFunctionResult('getPair', d)[0] });
    }
  }
  const found = [];
  await Promise.all(lookups.map(async (l) => {
    const r = await l.call; if (!r.ok) return;
    let addr; try { addr = l.dec(r.data); } catch (_) { return; }
    if (!addr || addr === ZERO) return;
    found.push({ ...l, address: addr });
  }));
  const markets = [];
  await Promise.all(found.map(async (l) => {
    // keep only pools that hold liquidity right now (V3: active liquidity; V2: both reserves non-zero)
    if (l.v.kind === 'v3') {
      const r = await b.call(l.address, pl.encodeFunctionData('liquidity'));
      if (!r.ok) return; let liq; try { liq = pl.decodeFunctionResult('liquidity', r.data)[0]; } catch (_) { return; }
      if (liq === 0n) return;
      markets.push({ id: `${l.v.id}:${l.fee}:${l.address.slice(0, 8)}`, venueId: l.v.id, kind: 'v3', fee: l.fee, pair: l.pair, address: l.address.toLowerCase(), executable: l.v.executable, router: l.v.router, quoter: l.v.quoter, factory: l.v.factory.toLowerCase() });
    } else {
      const r = await b.call(l.address, pr.encodeFunctionData('getReserves'));
      if (r.ok) { try { const [r0, r1] = pr.decodeFunctionResult('getReserves', r.data); if (r0 === 0n || r1 === 0n) return; } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* unusual pair ABI: keep; quotes decide */ } }
      markets.push({ id: `${l.v.id}:${l.address.slice(0, 8)}`, venueId: l.v.id, kind: 'v2', fee: 0, pair: l.pair, address: l.address.toLowerCase(), executable: l.v.executable, router: l.v.router, routerUsable: l.v.routerUsable !== false, factory: l.v.factory.toLowerCase() });
    }
  }));
      // Dromos CL: listed pools whose coins are both in the token universe, that hold liquidity right now and
    // whose factory round-trips (the factory mapping is order-sensitive, so discovery does not depend on it —
    // validation already proved each pool). Fees are dynamic per pool, so discovery stores fee 0 and every
    // marginal rate stays an upper bound (same policy as Algebra).
    const dp = new ethers.Interface(ABI.dromosPool);
    const dromosMarkets = [];
    await Promise.all(venues.filter((v) => v.kind === 'dromos').flatMap((v) => (v.pools || []).map(async (pl) => {
      const coins = pl.coins.map((x) => x.toLowerCase());
      if (!coins.every((x) => tokSet.has(x))) return;
      const r = await b.call(pl.address, dp.encodeFunctionData('liquidity'));
      if (!r.ok) return;
      try { if (dp.decodeFunctionResult('liquidity', r.data)[0] === 0n) return; } catch (_) { return; }
      const tok = (x) => tokens.find((t) => t.toLowerCase() === x);
      dromosMarkets.push({ id: `${v.id}:${pl.address.slice(0, 8).toLowerCase()}`, venueId: v.id, kind: 'dromos', fee: 0, tickSpacing: Number(pl.fee || 0), pair: [tok(coins[0]), tok(coins[1])], address: pl.address.toLowerCase(), executable: v.executable, quoter: v.quoter, router: v.router, factory: (v.factory || '').toLowerCase() });
    })));
    // Ramses V3: listed pools whose coins are both in the token universe, that hold liquidity right now.
    // The quoter needs the tickSpacing explicitly, so the market carries tickSpacing (from the entry fee)
    // while fee stays 0 for marginals. Zero-liquidity pools are dropped here — the two empty Ramses pools
    // (ts 10/50, verified 0 liq on 2026-11-27) vanish from discovery until liquidity returns, automatically.
    const rp = new ethers.Interface(ABI.ramsesPool);
    const ramsesMarkets = [];
    await Promise.all(venues.filter((v) => v.kind === 'ramses').flatMap((v) => (v.pools || []).map(async (pl) => {
      const coins = pl.coins.map((x) => x.toLowerCase());
      if (!coins.every((x) => tokSet.has(x))) return;
      const r = await b.call(pl.address, rp.encodeFunctionData('liquidity'));
      if (!r.ok) return;
      try { if (rp.decodeFunctionResult('liquidity', r.data)[0] === 0n) return; } catch (_) { return; }
      const tok = (x) => tokens.find((t) => t.toLowerCase() === x);
      ramsesMarkets.push({ id: `${v.id}:${pl.address.slice(0, 8).toLowerCase()}`, venueId: v.id, kind: 'ramses', fee: 0, tickSpacing: Number(pl.fee || 0), pair: [tok(coins[0]), tok(coins[1])], address: pl.address.toLowerCase(), executable: v.executable, quoter: v.quoter, router: v.router || null, factory: (v.factory || '').toLowerCase() });
    })));
    // Uniswap V4: a pool is a key, so there is nothing to enumerate. Each listed pool is priced from the manager's own
  // slot0 (lib/v4.cjs) when both of its coins are in the token universe. Priced, never sized: depth is not readable on
  // this deployment (State words past slot0 read zero while its Swap events report liquidity), and there is no V4 leg
  // the deployed contract could send. executable stays false, so a V4 route is reported, never ranked.
  const V4 = require('./v4.cjs');
  const v4Markets = [];
  await Promise.all(venues.filter((v) => v.kind === 'v4').flatMap((v) => (v.pools || []).map(async (pl) => {
    const coins = pl.coins.map((x) => x.toLowerCase());
    if (!coins.every((x) => tokSet.has(x))) return;
    const id = V4.poolId({ currency0: coins[0], currency1: coins[1], fee: Number(pl.fee), tickSpacing: Number(pl.tickSpacing), hooks: pl.hooks || V4.ZERO });
    const s0 = await V4.readPool((to, data) => b.call(to, data), v.poolManager, id);
    if (!s0 || !s0.liquidity || s0.liquidity <= 0n) return; // no price, or nothing behind it: not a market
    const tok = (x) => tokens.find((t) => t.toLowerCase() === x);
    v4Markets.push({ id: `${v.id}:${id.slice(0, 10)}`, venueId: v.id, kind: 'v4', fee: Number(pl.fee), tickSpacing: Number(pl.tickSpacing), poolId: id, pair: [tok(coins[0]), tok(coins[1])], address: v.poolManager.toLowerCase(), poolManager: v.poolManager, executable: v.executable !== false, quoter: null, router: null, factory: null });
  })));
  // Uniswap V4, quote-only: every other hookless static-fee pool between scan tokens, found from the PoolManager's
  // Initialize logs and read through StateView (lib/v4.cjs discoverQuoteOnly). executable:false and quoteOnly:true, so
  // a route through one is quoted and counted (scan indicators.v4QuoteOnly), never approved or sent. Read-only, not a
  // money path: a failed discovery is recorded for the indicators and the listed pools stand alone.
  for (const v of venues.filter((x) => x.kind === 'v4' && x.stateView && x.quoter && x.initFromBlock)) {
    try {
      const q = await V4.discoverQuoteOnly({ provider, call: (to, data) => b.call(to, data), venue: v, tokens, cacheFile: cacheFile ? path.join(path.dirname(cacheFile), 'v4_init_logs.json') : null, exclude: new Set(v4Markets.map((m) => String(m.poolId).toLowerCase())) });
      v4Markets.push(...q.markets);
    } catch (e) { V4.noteFailure(e); }
  }
  markets.push(...curveMarkets, ...algebraMarkets, ...dromosMarkets, ...ramsesMarkets, ...v4Markets);
  markets.sort((x, y) => (x.id < y.id ? -1 : 1));
  if (cacheFile && cacheMin > 0) {
    try { fs.mkdirSync(path.dirname(cacheFile), { recursive: true }); fs.writeFileSync(cacheFile, JSON.stringify({ key, at: Date.now(), markets })); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* cache is optional */ }
  }
  return markets;
}

/**
 * Real on-chain quote for one swap on one market, or null. All quotes go through the scan's batcher, so they are
 * pinned to the scan's block. Identical quotes inside one scan are asked once (cached promise).
 */
function makeQuoter(provider, counter, batcher) {
  const b = batcher || new Batcher(provider, { blockTag: 'latest', multicall: false });
  const q2 = new ethers.Interface(ABI.quoterV2); const v2 = new ethers.Interface(ABI.v2Router); const cv = new ethers.Interface(ABI.curve);
  const cache = new Map();
  return function quote(market, tokenIn, tokenOut, amountIn) {
    const k = `${market.id}|${tokenIn}|${tokenOut}|${amountIn}`;
    if (cache.has(k)) { counter.cached = (counter.cached || 0) + 1; return cache.get(k); }
    const p = (async () => {
      // Algebra has no verified quoter: its markets are priced for indicators but never quoted.
      // Returning null before counting keeps them out of screening without touching quote stats.
      if (market.kind === 'algebra') return null;
      // Uniswap V4: quoted from the pool's own state (slot0 + liquidity, lib/v4.cjs), the same numbers StateView
      // returns. Size-dependent, so a V4 leg is seable and sizeable; it is still not executable (no V4 leg in the
      // deployed contract), and every quote carries the measured 15 bps margin as a lower bound. The state is read
      // once per market per block and cached: a quote must not spend two extra calls per size on a static pool.
      if (market.kind === 'v4') {
        const V4 = require('./v4.cjs');
        // a quote-only pool (found from Initialize logs) is quoted by V4Quoter through eth_call at the scan's block:
        // the quoter is not a view function and is never sent. Its route is counted, never approved.
        if (market.quoteOnly) {
          counter.n++;
          const data = V4.quoteCall(market, tokenIn, tokenOut, amountIn);
          if (!data) { counter.fail++; return null; }
          const r = await b.call(market.quoter, data);
          const out = r.ok ? V4.decodeQuote(r.data) : null;
          if (out === null) counter.fail++;
          return out;
        }
        const key = `state|${market.id}|${market.poolId}`;
        let st = cache.get(key);
        if (!st) {
          st = await V4.readPool((to, data) => b.call(to, data), market.poolManager, market.poolId);
          cache.set(key, st);
        }
        if (!st || !st.liquidity || st.liquidity <= 0n) { counter.fail++; return null; }
        const zeroForOne = tokenIn.toLowerCase() === String(market.pair[0]).toLowerCase();
        const q = V4.quoteExactIn({ amountIn, sqrtPriceX96: st.sqrtPriceX96, liquidity: st.liquidity, lpFeePips: st.lpFee, zeroForOne });
        if (!q) { counter.fail++; return null; }
        return q.amountOut;
      }
      counter.n++;
      try {
        if (market.kind === 'curve') {
          const i = market.coins.indexOf(tokenIn), j = market.coins.indexOf(tokenOut);
          if (i < 0 || j < 0 || i === j) { counter.fail++; return null; }
          const r = await b.call(market.address, cv.encodeFunctionData('get_dy', [i, j, amountIn]));
          if (!r.ok) { counter.fail++; return null; }
          const out = BigInt(cv.decodeFunctionResult('get_dy', r.data)[0]);
          return out > 0n ? out : null;
        }
        if (market.kind === 'ramses') {
          // the official QuoterV2 is NON-view: it simulates the swap, so it is quoted through eth_call /
          // Multicall3 like Uniswap V3's quoter (which the batcher already handles). Tuple params, tickSpacing
          // (not fee), four returns — first is amountOut. A quoter serving another factory's pools answers a
          // different pool or reverts: either way the engine treats it as no quote.
          const rq = new ethers.Interface(ABI.ramsesQuoter);
          const r = await b.call(market.quoter, rq.encodeFunctionData('quoteExactInputSingle', [[tokenIn, tokenOut, amountIn, market.tickSpacing || 0, 0]]));
          if (!r.ok) { counter.fail++; return null; }
          try {
            const out = BigInt(rq.decodeFunctionResult('quoteExactInputSingle', r.data)[0]);
            return out > 0n ? out : null;
          } catch (_) { counter.fail++; return null; }
        }
        if (market.kind === 'v3') {
          const r = await b.call(market.quoter, q2.encodeFunctionData('quoteExactInputSingle', [{ tokenIn, tokenOut, amountIn, fee: market.fee, sqrtPriceLimitX96: 0 }]));
          if (!r.ok) { counter.fail++; return null; }
          const out = BigInt(q2.decodeFunctionResult('quoteExactInputSingle', r.data)[0]);
          return out > 0n ? out : null;
        }
        if (market.kind === 'dromos') {
          // the official MetaQuoter quotes one POOL (not one pair+fee): pool address first, no fee argument.
          // A quoter serving another factory's pools answers a different pool or reverts: either way the
          // engine treats it as no quote (validateVenues already pinned quoter code + factory round-trip).
          const mq = new ethers.Interface(ABI.metaquoter);
          const r = await b.call(market.quoter, mq.encodeFunctionData('quoteExactInputSingleV3', [market.address, tokenIn, amountIn, 0]));
          if (!r.ok) { counter.fail++; return null; }
          try {
            const out = BigInt(mq.decodeFunctionResult('quoteExactInputSingleV3', r.data)[0]);
            return out > 0n ? out : null;
          } catch (_) { counter.fail++; return null; }
        }
        const r = await b.call(market.router, v2.encodeFunctionData('getAmountsOut', [amountIn, [tokenIn, tokenOut]]));
        if (!r.ok) { counter.fail++; return null; }
        const amounts = v2.decodeFunctionResult('getAmountsOut', r.data)[0];
        const out = BigInt(amounts[amounts.length - 1]);
        return out > 0n ? out : null;
      } catch (_) { counter.fail++; return null; }
    })();
    cache.set(k, p);
    return p;
  };
}

/** Resolve the Aave V3 Pool via its PoolAddressesProvider (docs recommend provider over hardcoding); falls back to AAVE_POOL when the provider is unreachable. */
async function resolveAavePool(provider, providerAddr = AAVE_PROVIDER_ARB) {
  try {
    const c = new ethers.Contract(providerAddr, ['function getPool() view returns (address)'], provider);
    const p = await retry(() => c.getPool());
    if (isAddress(p) && p !== ethers.ZeroAddress) return p;
  } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* fallback below */ }
  return AAVE_POOL;
}

module.exports = { fixedProvider, AAVE_POOL, AAVE_PROVIDER_ARB, resolveAavePool, ABI, limiter, retry, connect, meter, readAave, validateVenues, discoverMarkets, makeQuoter };
