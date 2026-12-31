// PURPOSE: Live module or file in chronos-console.
'use strict';
// Glue between the chain and the engine. Read-only: nothing here can sign or send.
const { isAddress } = require('./addr.cjs');
const fs = require('fs');
const os = require('os');
const path = require('path');
const C = require('./chain.cjs');
const { Batcher, multicallAvailable, MULTICALL3 } = require('./batch.cjs');
const { ethers } = require('ethers');
const TK = require('./tokens.cjs');
const CY = require('./cycles.cjs');
const { clean } = require('./safety.cjs');
const PG = require('./livePriceGate.cjs');

const ROOT = path.join(__dirname, '..');
// all runtime data (history, state, logs, reports) lives here; CHRONOS_DATA_DIR moves it (used by the tests)
const DATA = process.env.CHRONOS_DATA_DIR || path.join(ROOT, 'data');
// Mainnet defaults. The CHRONOS_* overrides exist so the console can be exercised against a local test chain.
const WETH_MAINNET = '0x82af49447d8a07e3bd95bd0d56f35241523fbab1';
const WETH = (process.env.CHRONOS_WETH || WETH_MAINNET).toLowerCase();
// Aave ToS + address book: Pool resolved via PoolAddressesProvider at runtime (C.resolveAavePool) unless CHRONOS_AAVE_POOL pins one; premium read live via FLASHLOAN_PREMIUM_TOTAL, oracle unit asserted 1e8.
const AAVE = process.env.CHRONOS_AAVE_POOL || C.AAVE_POOL;
const AAVE_PROVIDER = process.env.CHRONOS_AAVE_PROVIDER || C.AAVE_PROVIDER_ARB;
const VENUES_FILE = process.env.CHRONOS_VENUES_FILE || path.join(ROOT, 'venues.json');
// Balancer V2 vault on Arbitrum One (flash loans at the fee its ProtocolFeesCollector reports; read every scan)
const BALANCER_VAULT = '0xBA12222222228d8Ba445958a75a0704d566BF2C8';
// Morpho Blue on Arbitrum One (fee-free flash loans; seen in profitable competitor trades, verified on Blockscout)
const MORPHO = process.env.CHRONOS_MORPHO === 'off' ? null : (process.env.CHRONOS_MORPHO || '0x6c247b1F6182318877311737BaC0844bAa518F5e');
// Uniswap V4's PoolManager: flash accounting, no fee; it can lend whatever it holds of a token (v2.3 contract)
const UNI_V4 = process.env.CHRONOS_UNI_V4 === 'off' ? null : (process.env.CHRONOS_UNI_V4 || '0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32');
/** the console points at a non-mainnet Aave pool or WETH (a local test chain, test/devchain.cjs and test/evm.cjs). Not
 *  enough on its own to skip the live price gate: enforce() also needs the real Chainlink ETH/USD feed to have no code
 *  at the scan block (gateCode below) */
const addressOverride = () => String(AAVE).toLowerCase() !== String(C.AAVE_POOL).toLowerCase() || WETH !== WETH_MAINNET;
/** the gate's eth_getCode: the same node as the scan-block batcher, at the scan block. Sent as a plain request, so ethers'
 *  short request cache never answers it: one request per scan on an overridden chain, none on mainnet addresses */
const gateCode = (provider, block) => (address) => provider.send('eth_getCode', [address, '0x' + Number(block.number).toString(16)]);
/** the gate's eth_call: through the scan-block batcher (pinned to the block, batched in Multicall3); a revert throws */
const gateCall = (batcher) => async (to, data) => { const r = await batcher.call(to, data); if (!r.ok) throw new Error('eth_call reverted'); return r.data; };
const IF = {
  erc20: new ethers.Interface(['function decimals() view returns (uint8)', 'function symbol() view returns (string)', 'function balanceOf(address) view returns (uint256)']),
  v3: new ethers.Interface(['function slot0() view returns (uint160)']),
  algebra: new ethers.Interface(['function globalState() view returns (uint160,int24,uint16,uint16,uint16,uint8,uint8,bool)']),
  v2: new ethers.Interface(['function getReserves() view returns (uint112, uint112)']),
  v2r: new ethers.Interface(['function getAmountsOut(uint256,address[]) view returns (uint256[])']),
  // Camelot pairs expose their own exact output calculator; its router resolves a different pool for the same pair,
  // so the pair is the only faithful fee oracle there (verified 2026-11-29: pair output == the contract's 30 bps math)
  v2pair: new ethers.Interface(['function getAmountOut(uint256,address) view returns (uint256)']),
  vault: new ethers.Interface(['function getProtocolFeesCollector() view returns (address)']),
  coll: new ethers.Interface(['function getFlashLoanFeePercentage() view returns (uint256)']),
  curve: new ethers.Interface(['function get_dy(int128,int128,uint256) view returns (uint256)']),
};
const word = (data, i) => BigInt('0x' + (data.slice(2 + 64 * i, 66 + 64 * i) || '0'));

/** Where is the .env? First existing of: ENV_FILE, ./.env, <console>/.env, <console>/../.env, ~/workspaces/chronos-master-workspace/.env */
function findEnvFile() {
  const c = [process.env.ENV_FILE, path.join(process.cwd(), '.env'), path.join(ROOT, '.env'), path.join(ROOT, '..', '.env'),
    path.join(os.homedir(), 'workspaces', 'chronos-master-workspace', '.env')].filter(Boolean);
  return c.find((f) => { try { return fs.statSync(f).isFile(); } catch (_) { return false; } }) || null;
}

/** Where a new .env should go when none exists yet. */
function defaultEnvFile() {
  const found = findEnvFile(); if (found) return found;
  const ws = path.join(os.homedir(), 'workspaces', 'chronos-master-workspace');
  return fs.existsSync(ws) ? path.join(ws, '.env') : path.join(ROOT, '..', '.env');
}

/** Workspace root (for verified_mainnet_actions.json, src/registry.ts): folder that holds the .env, unless CHRONOS_WORKSPACE says otherwise. */
function workspaceDir(envFile) { return process.env.CHRONOS_WORKSPACE || (envFile ? path.dirname(envFile) : process.cwd()); }

async function init(cfg, step = () => {}) {
  step('rpc', 'run');
  const t0 = Date.now();
  const provider = await C.connect(cfg);
  step('rpc', 'ok', `chain 42161 · ${Date.now() - t0} ms`);
  const lim = C.limiter(cfg.CONCURRENCY);
  const multicall = await multicallAvailable(provider);
  const poolAddr = process.env.CHRONOS_AAVE_POOL || await C.resolveAavePool(provider, AAVE_PROVIDER);
  const venuesCfg = require('./strict.cjs').mustReadJson(VENUES_FILE, 'venues.json');
  if (!venuesCfg || !Array.isArray(venuesCfg.venues)) throw new Error('venues.json has no venues array; reinstall');
  step('aave', 'run');
  step('venues', 'run');
  // Aave and the venue checks are independent: run them at the same time
  const [aave, venuesChecked] = await Promise.all([C.readAave(provider, lim, poolAddr, new Batcher(provider, { blockTag: 'latest', multicall })), C.validateVenues(provider, venuesCfg, lim)]);
  const flash = aave.assets.filter((a) => a.flashEnabled).length;
  step('aave', 'ok', `${aave.assets.length} reserves · ${flash} flash-loanable · premium ${aave.premiumBps} bps`);
  const usable = aave.assets.filter((a) => a.decimals !== null && a.price8 > 0n);
  const { good, report } = venuesChecked;
  step('venues', good.length ? 'ok' : 'fail', `${good.length}/${report.length} passed on-chain checks`);
  if (!good.length) throw new Error('no venue passed its on-chain check');
  // tokens beyond Aave's reserves: nominated by the public token list, confirmed on-chain here
  const bs = process.env.CHRONOS_BLOCKSCOUT_URL === 'off' ? null : /^https:\/\//.test(process.env.CHRONOS_BLOCKSCOUT_URL || '') ? process.env.CHRONOS_BLOCKSCOUT_URL.replace(/\/+$/, '') : 'https://arbitrum.blockscout.com';
  const want = cfg.DISCOVER_TOKENS !== undefined ? cfg.DISCOVER_TOKENS : Number(process.env.CHRONOS_DISCOVER_TOKENS ?? 40);
  const known = new Set([...usable.map((a) => a.address), ...cfg.SCAN_EXTRA_TOKENS.map((x) => x.toLowerCase())]);
  const nominated = (await TK.discover({ url: bs, limit: want, cacheFile: path.join(DATA, 'tokens_cache.json'), log: (m) => step('discover', 'run', m) })).filter((t) => !known.has(t.address));
  const tokenInfo = new Map(aave.assets.filter((a) => a.decimals !== null).map((a) => [a.address, { symbol: a.symbol, decimals: a.decimals, source: 'aave' }]));
  const vb = new Batcher(provider, { blockTag: 'latest', multicall, size: 200 });
  const extra = [...cfg.SCAN_EXTRA_TOKENS.map((x) => ({ address: x.toLowerCase(), listedSymbol: '' })), ...nominated].filter((t) => !tokenInfo.has(t.address));
  await Promise.all(extra.map(async (t) => {
    const [d, sy] = await Promise.all([vb.call(t.address, IF.erc20.encodeFunctionData('decimals')), vb.call(t.address, IF.erc20.encodeFunctionData('symbol'))]);
    if (!d.ok) return; let dec; try { dec = Number(IF.erc20.decodeFunctionResult('decimals', d.data)[0]); } catch (_) { return; }
    let symbol = t.listedSymbol || t.address.slice(0, 8); if (sy.ok) { try { symbol = clean(IF.erc20.decodeFunctionResult('symbol', sy.data)[0], 12) || symbol; } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* keep */ } }
    tokenInfo.set(t.address, { symbol, decimals: dec, source: nominated.includes(t) ? 'token list, checked on-chain' : 'SCAN_EXTRA_TOKENS' });
  }));
  const tokens = [...new Set([...usable.map((a) => a.address), ...extra.filter((t) => tokenInfo.has(t.address)).map((t) => t.address)])];
  step('discover', 'run', `${tokens.length} tokens × ${good.length} venues`);
  const cacheMin = Number(process.env.MARKET_CACHE_MIN || 360);
  const dstats = { batches: 0, calls: 0, fallbacks: 0, rpc: 0 };
  const discoverProblems = [];
  const markets = await C.discoverMarkets(provider, good, tokens, lim, path.join(DATA, 'markets_cache.json'), cacheMin, new Batcher(provider, { blockTag: 'latest', multicall, stats: dstats, size: 400 }), discoverProblems);
  step('discover', 'ok', `${tokens.length} tokens (${tokens.length - usable.length} beyond Aave) · ${markets.length} pools with liquidity · ${discoverProblems.length} READ_FAILED · ${multicall ? `batched: ${dstats.calls} calls in ${dstats.rpc} requests` : 'no Multicall3: one request per call'}`);
  // a second flash-loan source, for comparison (your contract borrows from Aave; using this one needs a contract change you approve)
  let balancer = null;
  const bv = process.env.CHRONOS_BALANCER_VAULT === 'off' ? null : (process.env.CHRONOS_BALANCER_VAULT || BALANCER_VAULT);
  if (bv) {
    try {
      if ((await provider.getCode(bv)) !== '0x') {
        const r = await vb.call(bv, IF.vault.encodeFunctionData('getProtocolFeesCollector'));
        if (r.ok) balancer = { vault: bv, collector: IF.vault.decodeFunctionResult('getProtocolFeesCollector', r.data)[0] };
      }
    } catch (_) { balancer = null; }
  }
  return { provider, lim, aave, assets: aave.assets, usable, venueReport: report, markets, discoverProblems, tokens, tokenInfo, balancer, multicall, multicallAddress: MULTICALL3 };
}

/** Fresh numbers for one scan: block, gas price, oracle prices. */
/** provider: the node this scan runs on (lib/nodepool.cjs staggers scans across all of yours); default the init node */
/** o.pools: a lib/poolstate.cjs PoolStates — which pool states to read again and which to keep (none: read every pool);
 *  o.full: a reason to read every pool anyway (the full scan passes 'scan'). The quotes are pinned to this block either way. */
async function snapshot(cfg, st, provider = st.provider, o = {}) {
  const { aave } = st;
  const counter = { n: 0, fail: 0, cached: 0 };
  const t0 = Date.now();
  const [block, gp] = await Promise.all([provider.getBlock('latest'), provider.send('eth_gasPrice', [])]);
  // every quote in this scan is pinned to this block
  const stats = { batches: 0, calls: 0, fallbacks: 0, rpc: 0 };
  // calls per Multicall3 eth_call, learned per node: grows while the node accepts full batches (each eth_call is billed,
  // its size is not), shrinks when it refuses one (gas cap, response size)
  if (!st.batchSizes) st.batchSizes = new WeakMap();
  const learned = st.batchSizes.get(provider) || {};
  const base = Number(process.env.QUOTE_BATCH || 100); const maxQ = Number(process.env.QUOTE_BATCH_MAX || 500);
  const batcher = new Batcher(provider, { blockTag: block.number, multicall: st.multicall !== false, stats, size: learned.q || base, maxSize: Math.max(base, maxQ), onSize: (n) => { learned.q = n; } });
  st.batchSizes.set(provider, learned);
  const keep = () => { learned.q = batcher.size; st.batchSize = batcher.size; };
  const rpcMs = Date.now() - t0;
  // oracle prices at the same block as the quotes
  const oi = new (require('ethers').Interface)(C.ABI.oracle);
  const oAddr = aave.oracle.target;
  const oracleRead = Promise.all(st.assets.map(async (a) => {
    if (a.decimals === null) return;
    // a read that fails (an RPC hiccup) is not "no price": it is tried once more at the same block (2.10.2's WETH fix,
    // adapted). The price is never reused from an earlier scan; a read that fails twice is reported as unread.
    const q = oi.encodeFunctionData('getAssetPrice', [a.address]);
    let r = await batcher.call(oAddr, q);
    if (!r.ok) r = await batcher.call(oAddr, q);
    a.priceUnread = !r.ok;
    try { a.price8 = r.ok ? BigInt(oi.decodeFunctionResult('getAssetPrice', r.data)[0]) : 0n; } catch (_) { a.price8 = 0n; }
  }));
  // the live price gate (lib/livePriceGate.cjs): Chainlink ETH/USD and USDC/USD fresh, the L2 sequencer up past its grace
  // period, the Uniswap V3 TWAP and the Aave oracle's WETH price within 1% of Chainlink, every read at this scan's block.
  // Started in the same tick as the oracle reads, so its 8 reads ride in their Multicall3 eth_call (no extra request
  // unless that batch is full). It throws when any rule fails, so this scan makes no trade decision (shadow or live) on
  // these prices (fail-closed). Skipped only on a local test chain: an address override AND no Chainlink ETH/USD feed code
  // at this block; where the feed exists, the override changes nothing and the full gate runs.
  const wethUsd = oracleRead.then(() => { const w = st.assets.find((a) => a.address === WETH); return w && w.price8 ? Number(w.price8) / 1e8 : null; });
  const gateRun = PG.enforce({ call: gateCall(batcher), getCode: gateCode(provider, block), block, addressOverride: addressOverride(), aaveEthUsd: wethUsd });
  gateRun.catch(() => { /* awaited below; this only stops a rejection that lands first from being reported as unhandled */ });
  await oracleRead;
  const weth = st.assets.find((a) => a.address === WETH);
  if (weth && !weth.price8 && weth.priceUnread) throw new Error('the Aave oracle could not be read for WETH (the call failed twice at this block); cannot convert gas to USD (fail-closed). This is an RPC failure, not a missing price source: check the node in ARB_RPC_URL (chronos doctor); the next scan tries again');
  if (!weth || !weth.price8) throw new Error('no oracle price for WETH; cannot convert gas to USD (fail-closed)');
  const priceGate = await gateRun;
  // every pool's price at this block (one batched read): the cycle finder's free screen and the indicators
  const sb = new Batcher(provider, { blockTag: block.number, multicall: st.multicall !== false, stats, size: learned.s || 400, maxSize: 2000, onSize: (n) => { learned.s = n; } });
  const states = new Map();
  // the fast lane keeps the last-read state of a pool whose Swap/Sync logs say it has not moved (lib/poolstate.cjs)
  const plan = o.pools ? o.pools.plan({ markets: st.markets, block: block.number, prev: st.lastStates || null, full: o.full || null }) : null;
  await Promise.all(st.markets.map(async (m) => {
    if (plan && plan.keep.has(m.id)) { states.set(m.id, plan.keep.get(m.id)); return; }
    if (m.kind === 'curve') {
      // both directions of a tiny trade (dx = 0.01% of the pool's balance, set at discovery), fee included
      const [a, b] = await Promise.all([0, 1].map((i) => sb.call(m.address, IF.curve.encodeFunctionData('get_dy', [i, 1 - i, BigInt(m.dx[i])]))));
      if (a.ok && b.ok && a.data.length >= 66 && b.data.length >= 66) states.set(m.id, { q01: Number(word(a.data, 0)) / Number(m.dx[0]), q10: Number(word(b.data, 0)) / Number(m.dx[1]) });
      return;
    }
    // Dromos CL shares the slot0 word-0 Q96 sqrt price layout (verified live 2026-11-27: the word-0-implied WETH/USDT0 price matched the Aave oracle within 2%), so it reads through the same call as V3
    if (m.kind === 'v3' || m.kind === 'dromos' || m.kind === 'ramses') { const r = await sb.call(m.address, IF.v3.encodeFunctionData('slot0')); if (r.ok && r.data.length >= 66) states.set(m.id, { sqrtPriceX96: word(r.data, 0) & ((1n << 160n) - 1n) }); }
    // Algebra V1: globalState word 0 is the Q96 sqrt price, same layout as Uniswap V3 slot0 word 0
    // Uniswap V4: slot0 sits in the PoolManager's storage, packed as sqrtPriceX96 | tick | protocolFee | lpFee
    // (lib/v4.cjs documents the layout and how it was verified). Price only, never depth.
    else if (m.kind === 'v4') { const V4 = require('./v4.cjs'); const pool = await V4.readPool((to, data) => sb.call(to, data), m.poolManager, m.poolId); if (pool) states.set(m.id, { sqrtPriceX96: pool.sqrtPriceX96, lpFee: pool.lpFee, liquidity: pool.liquidity }); }
    else if (m.kind === 'algebra') { const r = await sb.call(m.address, IF.algebra.encodeFunctionData('globalState')); if (r.ok && r.data.length >= 66) states.set(m.id, { sqrtPriceX96: word(r.data, 0) & ((1n << 160n) - 1n) }); }
    else { const r = await sb.call(m.address, IF.v2.encodeFunctionData('getReserves')); if (r.ok && r.data.length >= 130) states.set(m.id, { r0: word(r.data, 0), r1: word(r.data, 1) }); }
  }));
  if (plan) o.pools.commit(plan, states, st.markets);
  // each V2-style venue's swap fee, derived once from a real quote against real reserves (same block). The deepest
  // pair is sampled (0.1 % of its input reserve, so integer rounding cannot distort the fee); a pair that exposes
  // getAmountOut is asked directly — Camelot's router prices a different pool, which produced a 457 bps "fee" when the
  // router was trusted. A fee outside 0–200 bps is noise, never a setting (too high only under-trades; too low reverts).
  if (!st.v2Fees) {
    const fees = {};
    const usdRaw = new Map(st.assets.filter((a) => a.price8 && a.decimals !== null).map((a) => [a.address.toLowerCase(), Number(a.price8) / 1e8 / 10 ** a.decimals]));
    const depthUsd = (m) => { const s = states.get(m.id); if (!s) return 0; const [a, b] = m.pair.map((x) => String(x).toLowerCase()); const pa = usdRaw.get(a) || 0, pb = usdRaw.get(b) || 0; return Math.min(Number(s.r0) * pa, Number(s.r1) * pb); };
    for (const v of [...new Set(st.markets.filter((m) => m.kind === 'v2').map((m) => m.venueId))]) {
      const m = st.markets.filter((x) => x.venueId === v && states.get(x.id) && states.get(x.id).r0 > 0n && states.get(x.id).r1 > 0n).sort((x, y) => depthUsd(y) - depthUsd(x))[0];
      if (!m) continue;
      const s0 = states.get(m.id); const [a, b] = m.pair; const t0 = a < b ? a : b; const t1 = a < b ? b : a;
      const amountIn = s0.r0 / 1000n;
      if (amountIn === 0n) continue;
      let amountOut = null;
      const pr = await sb.call(m.address, IF.v2pair.encodeFunctionData('getAmountOut', [amountIn, t0]));
      if (pr.ok) { try { amountOut = BigInt(IF.v2pair.decodeFunctionResult('getAmountOut', pr.data)[0]); } catch (_) { amountOut = null; } }
      if (amountOut === null) {
        const r = await sb.call(m.router, IF.v2r.encodeFunctionData('getAmountsOut', [amountIn, [t0, t1]]));
        if (!r.ok) continue;
        try { const outs = IF.v2r.decodeFunctionResult('getAmountsOut', r.data)[0]; amountOut = BigInt(outs[outs.length - 1]); } catch (_) { continue; }
      }
      const f = CY.v2FeeFromQuote({ amountIn, amountOut, reserveIn: s0.r0, reserveOut: s0.r1 });
      if (f !== null && f >= 0 && f <= 200) fees[v] = f; // outside that: rounding noise or a different pool, not a fee
    }
    st.v2Fees = fees;
  }
  // Balancer: its flash fee and what it holds of each flash-loanable asset, at this block
  let altFlash = null;
  if (st.balancer) {
    const fr = await sb.call(st.balancer.collector, IF.coll.encodeFunctionData('getFlashLoanFeePercentage'));
    if (fr.ok) {
      const pct = BigInt(IF.coll.decodeFunctionResult('getFlashLoanFeePercentage', fr.data)[0]); // 1e18 = 100 %
      const feeBps = Number((pct * 10000n + 10n ** 18n - 1n) / 10n ** 18n); // rounded up
      const available = new Map();
      await Promise.all(st.assets.filter((a) => a.flashEnabled && a.decimals !== null).map(async (a) => {
        const r = await sb.call(a.address, IF.erc20.encodeFunctionData('balanceOf', [st.balancer.vault]));
        if (r.ok) { try { available.set(a.address, BigInt(IF.erc20.decodeFunctionResult('balanceOf', r.data)[0])); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* unknown */ } }
      }));
      altFlash = { id: 'balancer_v2', feeBps, available, vault: String(st.balancer.vault).toLowerCase() };
    }
  }
  // Morpho Blue: no flash fee; it can lend whatever it holds of a token (docs.morpho.org/learn/concepts/flashloans)
  let morphoFlash = null;
  if (MORPHO) {
    const available = new Map();
    await Promise.all(st.assets.filter((a) => a.flashEnabled && a.decimals !== null).map(async (a) => {
      const r = await sb.call(a.address, IF.erc20.encodeFunctionData('balanceOf', [MORPHO]));
      if (r.ok) { try { available.set(a.address, BigInt(IF.erc20.decodeFunctionResult('balanceOf', r.data)[0])); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* unknown */ } }
    }));
    morphoFlash = { id: 'morpho_blue', feeBps: 0, available, vault: MORPHO.toLowerCase() };
  }
  let v4Flash = null;
  if (UNI_V4) {
    const available = new Map();
    await Promise.all(st.assets.filter((a) => a.flashEnabled && a.decimals !== null).map(async (a) => {
      const r = await sb.call(a.address, IF.erc20.encodeFunctionData('balanceOf', [UNI_V4]));
      if (r.ok) { try { available.set(a.address, BigInt(IF.erc20.decodeFunctionResult('balanceOf', r.data)[0])); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* unknown */ } }
    }));
    v4Flash = { id: 'uniswap_v4', feeBps: 0, available, vault: UNI_V4.toLowerCase() };
  }
  const prevStates = st.lastStates || null; st.lastStates = states;
  // the deployed contract's own allowlists: every leg is then built from calls it accepts, instead of assuming the
  // venue's static adapter flag is enough (Curve pools and V2 pair factories are not). Read through the shared cache
  // below, not at every block: they change only when the owner signs a setter, and the cache sees that.
  let contract = null;
  const cAddr = cfg.envGet ? cfg.envGet('CHRONOS_FLASH_ARB_ADDRESS') || cfg.envGet('CONTRACT_ADDRESS') : null;
  if (isAddress(String(cAddr || ''))) contract = await contractInfo(provider, cAddr, st.markets, { block: block.number });
  return {
    assets: st.assets, ethUsd: Number(weth.price8) / 1e8, gasPriceWei: BigInt(gp), premiumBps: aave.premiumBps,
    markets: st.markets, quote: C.makeQuoter(provider, counter, batcher), counter, rpcMs, batchStats: stats, done: keep,
    // balanceOf at the scan block, batched: what a per-call lender (Balancer V3 vault, a V3-style pool) holds (lib/lenders.cjs)
    balanceOf: async (token, holder) => { const r = await batcher.call(token, IF.erc20.encodeFunctionData('balanceOf', [holder])); if (!r.ok) return null; try { return BigInt(IF.erc20.decodeFunctionResult('balanceOf', r.data)[0]); } catch (_) { return null; } },
    blockNumber: block.number, nowSec: block.timestamp, contract, priceGate,
    poolRead: plan ? require('./poolstate.cjs').summary(plan) : { block: block.number, full: true, why: 'every pool', read: st.markets.length, kept: 0 },
    states, prevStates, v2Fees: st.v2Fees, altFlash, morphoFlash, v4Flash, deadPools: st.deadPools || (st.deadPools = loadBench()), saveBench, tokenInfo: st.tokenInfo || new Map(),
  };
}

// the depth bench outlives restarts (2.9.12): it was kept in memory only, and every crash or update put the same dead
// pools back on the shortlist. data/live/deadpools.json; expired entries are dropped on load.
// ── the deployed contract's allowlists, one copy per process ────────────────────────────────────────────────────────
// Until 2.9.99 they were read at every snapshot's block (about 39 eth_calls: 5 getters, each Curve pool, 3 per factory),
// so a fast-lane tick spent most of its calls on numbers that change only when the owner signs setFactory, setV3Lookup
// or setCurvePool, and the daemon then replaced them with its own hourly copy. Now one copy is kept here, for live.snapshot
// and the daemon alike, and read again only when one of these says it may have changed:
//   ttl      an hour has passed (the pace the daemon already used)
//   address  the contract address changed;  markets: the factories or Curve pools to ask about changed (a rediscovery)
//   event    the contract emitted FactorySet, V3LookupSet or CurvePoolSet: one eth_getLogs over the blocks since the last
//            look, at most every ALLOWLOG_EVERY_MS, so a change is seen within seconds instead of within the hour
//   gap      more than ALLOWLOG_MAX_GAP blocks went unlooked (a pause, or a node that refuses eth_getLogs)
//   revert   a leg reverted with PoolNotAllowed (noteLegRevert): the contract disagrees with the copy
// A read that fails keeps the last copy of the same contract (never another contract's) and is tried again after
// RETRY_MS; with no copy at all the answer is null, and lib/contractinfo.cjs legMode then builds no pool-direct leg.
// A kind-1 answer (VAULT() unanswered: a v1 contract, or a node that blinked) is kept for RETRY_MS, not the hour.
const CONTRACT_INFO_TTL_MS = 3600000;
const ALLOWLOG_EVERY_MS = 15000;
const ALLOWLOG_CHUNK = 100; // the narrowest eth_getLogs range a plan in lib/providers.cjs accepts
const ALLOWLOG_MAX_GAP = 2000;
const REVERT_FLOOR_MS = 60000; // a route that keeps reverting re-reads at most once a minute
const RETRY_MS = 60000;
// the setters' events, as ChronosFlashArbV2 (contract/ChronosFlashArbV2.sol) and V3 (contracts/v3) declare them
const ALLOW_TOPICS = ['FactorySet(address,bool,uint16)', 'V3LookupSet(address,uint8)', 'CurvePoolSet(address,bool)'].map((s) => ethers.id(s));
const ALLOW_REVERT = /\bPoolNotAllowed\b/;
const newInfoCache = () => ({ key: null, info: null, at: 0, block: null, logBlock: null, logAt: 0, dirty: null, revertAt: 0, retryAt: 0, inflight: null,
  stats: { reads: 0, hits: 0, readFails: 0, logChecks: 0, logFails: 0, events: 0, reasons: {}, last: null } });
const CINFO = newInfoCache();
const MKEY = new WeakMap();
/** the factories and Curve pools a market list needs asked about, lowercased and sorted, with a key for the cache */
function marketsKey(markets) {
  const list = Array.isArray(markets) ? markets : [];
  const memo = MKEY.get(list);
  if (memo && memo.n === list.length) return memo;
  const factories = [...new Set(list.map((m) => m && m.factory).filter(Boolean).map((x) => String(x).toLowerCase()))].sort();
  const curvePools = [...new Set(list.filter((m) => m && m.kind === 'curve' && m.address).map((m) => String(m.address).toLowerCase()))].sort();
  const out = { n: list.length, factories, curvePools, key: factories.join(',') + '|' + curvePools.join(',') };
  if (Array.isArray(markets)) MKEY.set(list, out);
  return out;
}

/** one eth_getLogs (in ALLOWLOG_CHUNK pages) over the blocks not looked at yet → 'event', 'gap' or null */
async function allowlistLogs(provider, address, block, now) {
  CINFO.logAt = now;
  const from = (CINFO.logBlock ?? CINFO.block ?? block) + 1;
  if (from > block) return null; // nothing new (the same block, or this node is behind the last one read)
  if (block - from + 1 > ALLOWLOG_MAX_GAP) return 'gap';
  CINFO.stats.logChecks++;
  try {
    for (let a = from; a <= block; a += ALLOWLOG_CHUNK) {
      const b = Math.min(block, a + ALLOWLOG_CHUNK - 1);
      const logs = await provider.getLogs({ address, topics: [ALLOW_TOPICS], fromBlock: a, toBlock: b });
      if (logs.length) { CINFO.stats.events += logs.length; return 'event'; }
      CINFO.logBlock = b;
    }
  } catch (_) { CINFO.stats.logFails++; } // not advanced: the same blocks are asked next time; past ALLOWLOG_MAX_GAP it reads again
  return null;
}

/**
 * The deployed contract's allowlists (lib/contractinfo.cjs read) from the shared copy. markets: st.markets (their factories
 * and Curve pools are what is read). opts.block: the snapshot's block, which pins a fresh read and bounds the event look;
 * without it (the daemon's status read) only the copy and its triggers apply, and a fresh read pins to the node's head.
 * opts.now / ttlMs / logEveryMs exist for the tests. → the info, or null when nothing could be read.
 */
async function contractInfo(provider, address, markets, opts = {}) {
  if (!isAddress(String(address || ''))) return null;
  while (CINFO.inflight) await CINFO.inflight.catch(() => { /* one read at a time: the caller that started it reports its error; this one takes the next result */ });
  const now = Number.isFinite(opts.now) ? opts.now : Date.now();
  const ttl = Number.isFinite(opts.ttlMs) ? opts.ttlMs : CONTRACT_INFO_TTL_MS;
  const every = Number.isFinite(opts.logEveryMs) ? opts.logEveryMs : ALLOWLOG_EVERY_MS;
  const block = Number.isInteger(opts.block) ? opts.block : null;
  const mk = marketsKey(markets);
  const addr = String(address).toLowerCase();
  const key = `${addr}|${mk.key}`;
  let why = null;
  if (CINFO.key !== key) why = !CINFO.key ? 'first' : CINFO.key.split('|')[0] !== addr ? 'address' : 'markets';
  else if (CINFO.dirty) why = CINFO.dirty;
  else if (now - CINFO.at >= ttl) why = 'ttl';
  else if (block !== null && now - CINFO.logAt >= every) why = await allowlistLogs(provider, addr, block, now);
  if (!why || (CINFO.key === key && now < CINFO.retryAt)) { CINFO.stats.hits++; return CINFO.info; }
  const p = (async () => {
    const at = block !== null ? block : await provider.getBlockNumber();
    return { at, info: await require('./contractinfo.cjs').read(provider, address, mk.factories, at, mk.curvePools) };
  })();
  CINFO.inflight = p;
  try {
    const { at, info } = await p;
    // contractinfo answers kind 1 when VAULT() does not answer, which is also what a node blink looks like: a v2+
    // contract never becomes v1, so that keeps the copy; and a kind-1 copy is kept for RETRY_MS only, not the hour
    if (info && info.kind === 1 && CINFO.key === key && CINFO.info && CINFO.info.kind >= 2) throw new Error('VAULT() did not answer');
    Object.assign(CINFO, { key, info, at: info && info.kind === 1 ? Math.min(now, now - ttl + RETRY_MS) : now, block: at, logBlock: at, logAt: now, dirty: null, retryAt: 0 });
    CINFO.stats.reads++; CINFO.stats.reasons[why] = (CINFO.stats.reasons[why] || 0) + 1; CINFO.stats.last = why;
  } catch (_) {
    if (CINFO.key !== key) Object.assign(CINFO, { key, info: null, at: 0, block: null, logBlock: null }); // never another contract's copy
    CINFO.dirty = why; CINFO.retryAt = now + RETRY_MS; CINFO.stats.readFails++;
  } finally { if (CINFO.inflight === p) CINFO.inflight = null; }
  return CINFO.info;
}

/** the next contractInfo() reads again, whatever the copy's age (why: a short word kept in the counts) */
function invalidateContractInfo(why = 'asked') { if (CINFO.key) CINFO.dirty = String(why).slice(0, 24); CINFO.retryAt = 0; }

/** a leg reverted (shadow simulation or a sent trade) with this reason: PoolNotAllowed means the contract's allowlist is
 * not the copy, so the next snapshot reads it again (at most once per REVERT_FLOOR_MS). → true when it marked the copy. */
function noteLegRevert(reason, now = Date.now()) {
  if (!ALLOW_REVERT.test(String(reason || '')) || now - CINFO.revertAt < REVERT_FLOOR_MS) return false;
  CINFO.revertAt = now; invalidateContractInfo('revert');
  return true;
}

/** what the copy is and how it was kept: counts by reason, the block it was read at, the last block looked at */
function contractInfoStatus(now = Date.now()) {
  return { cached: !!CINFO.info, readAtBlock: CINFO.block, checkedToBlock: CINFO.logBlock, ageSec: CINFO.at ? Math.round((now - CINFO.at) / 1000) : null, pending: CINFO.dirty, ...CINFO.stats, reasons: { ...CINFO.stats.reasons } };
}
/** tests: forget the copy */
function resetContractInfo() { Object.assign(CINFO, newInfoCache()); }

const BENCH_FILE = () => path.join(DATA, 'live', 'deadpools.json');
function loadBench() {
  const m = new Map(); const now = Date.now();
  try { for (const [id, b] of Object.entries(JSON.parse(fs.readFileSync(BENCH_FILE(), 'utf8')))) if (b && b.until > now) m.set(id, b); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* none yet */ }
  return m;
}
function saveBench(m) {
  if (!(m instanceof Map)) return;
  try { fs.mkdirSync(path.dirname(BENCH_FILE()), { recursive: true }); const tmp = BENCH_FILE() + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(m)), { mode: 0o600 }); fs.renameSync(tmp, BENCH_FILE()); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* best effort: the bench still works in memory */ }
}

module.exports = { addressOverride, gateCode, gateCall, contractInfo, invalidateContractInfo, noteLegRevert, contractInfoStatus, resetContractInfo, CONTRACT_INFO_TTL_MS, ALLOWLOG_EVERY_MS, ALLOW_TOPICS, loadBench, saveBench, BENCH_FILE, init, snapshot,findEnvFile, defaultEnvFile, workspaceDir, ROOT, DATA, WETH, AAVE, VENUES_FILE, BALANCER_VAULT, MORPHO, UNI_V4 };
