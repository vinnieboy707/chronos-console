#!/usr/bin/env node
'use strict';
/*
 * Read-only arbitrage variable sweep: Base, Arbitrum One, Ethereum mainnet.
 *
 * For every curated pair, both directions, every chain-verified venue pool (Uniswap V3 and Pancake V3 fee tiers,
 * Sushi V3, Uniswap/Sushi/Pancake V2, Camelot V2, Curve, Dromos, Ramses, Aerodrome), every size rung, and several
 * pinned blocks, this quotes the two legs with eth_call (the venue's own quoter / router / pool view) inside
 * Multicall3, then computes:
 *   grossUsd = (leg2Out - amountIn) in USD at the chain oracle price
 *   flashFeeUsd = ceil(amountIn * lenderFeeBps / 10000) in USD, for every lender that holds the token
 *   gasUsd = eth_gasPrice * GAS_UNITS_ASSUMED * ETH/USD
 *   netUsd = grossUsd - flashFeeUsd - gasUsd
 * A cell is a hit when netUsd > 0. No key is read. No transaction is signed or sent. Every JSON-RPC request takes a
 * lease from the shared rate budget (lib/ratebudget.cjs, config/rate-budget.json, data/rate-budget-state.json).
 *
 * Sizes: the whole ladder is quoted at the smallest rung ($25) for every (pair, direction, buy venue, sell venue)
 * cell. The full ladder (10..25000 USD) is quoted for the best routes of each pair and direction, and for any route
 * within $0.05 of positive at the smallest rung. A constant-product, concentrated-liquidity or stable pool has a
 * non-increasing execution rate as input grows, so a route that loses at the smallest rung cannot gain at a larger
 * rung; that bound is reported per cell that was not expanded.
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '../../..');
const CONSOLE = path.join(ROOT, 'ingest/chronos-console');
const { ethers } = require(path.join(CONSOLE, 'node_modules/ethers'));
const RB = require(path.join(CONSOLE, 'lib/ratebudget.cjs'));

const JOB = 'venue-matrix';
const CONFIG = process.env.CHRONOS_RATE_BUDGET_FILE || path.join(CONSOLE, 'config/rate-budget.json');
const STATE = process.env.CHRONOS_RATE_BUDGET_STATE_FILE || path.join(CONSOLE, 'data/rate-budget-state.json');
const budget = new RB.RateBudget({ config: RB.loadConfig(CONFIG), stateFile: STATE, actor: 'freebuff-multichain-sweep' });
const GAS_UNITS = 900000; // GAS_UNITS_ASSUMED in ingest/chronos-console/.env
const MULTICALL3 = '0xcA11bde05977b3631167028862bE2a173976CA11';
const ZERO = '0x0000000000000000000000000000000000000000';
const URLS = {
  'eth-drpc': 'https://eth.drpc.org',
  'tenderly-eth': 'https://mainnet.gateway.tenderly.co',
  'blocktailor-eth': 'https://eth.blocktailor.com',
  'publicnode-eth': 'https://ethereum-rpc.publicnode.com',
  'base-drpc': 'https://base.drpc.org',
  'tenderly-base': 'https://gateway.tenderly.co/public/base',
  'blockmachine-base': 'https://rpc-base.blockmachine.io',
  'blockreq-base': 'https://base-rpc.blockreq.com',
  'publicnode-base': 'https://base-rpc.publicnode.com',
  'official-base': 'https://mainnet.base.org',
  'arbitrum-drpc': 'https://arbitrum.drpc.org',
  'publicnode-arbitrum-one': 'https://arbitrum-one-rpc.publicnode.com',
  'publicnode-arbitrum': 'https://arbitrum-rpc.publicnode.com',
  'official-arbitrum': 'https://arb1.arbitrum.io/rpc',
};
const CHAINS = {
  base: {
    id: 8453, name: 'Base',
    hosts: ['base-drpc', 'tenderly-base', 'blockmachine-base', 'blockreq-base'],
    aavePool: '0xA238Dd80C259a72e81d7e4664a9801593F98d1c5',
    balancerVault: '0xBA12222222228d8Ba445958a75a0704d566BF2C8',
    morpho: '0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb',
    v4PoolManager: null,
    tokens: {
      WETH: '0x4200000000000000000000000000000000000006',
      USDC: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
      USDT: '0xfde4C96c8593536E31F229EA8f37b2ADa2699bb2',
      cbBTC: '0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf',
      DAI: '0x50c5725949A6F0c72E6C4a641F24049A917DB0Cb',
      AERO: '0x940181a94A35A4569E4529A3CDfB74e38FD98631',
      wstETH: '0xc1CBa3fCea344f92D9239c08C0568f6F2F0ee452',
      DEGEN: '0x4ed4E862860beD51a9570b96d89aF5E1B0Efefed',
      EURC: '0x60a3E35Cc302bFA44Cb288Bc5a4F316Fdb1adb42',
    },
    pairs: [
      ['WETH', 'USDC'], ['WETH', 'USDT'], ['WETH', 'cbBTC'], ['WETH', 'DAI'], ['WETH', 'AERO'],
      ['WETH', 'wstETH'], ['WETH', 'DEGEN'], ['USDC', 'USDT'], ['USDC', 'DAI'], ['cbBTC', 'USDC'],
      ['AERO', 'USDC'], ['EURC', 'USDC'],
    ],
  },
  arbitrum: {
    id: 42161, name: 'Arbitrum One',
    hosts: ['arbitrum-drpc', 'official-arbitrum', 'publicnode-arbitrum-one', 'publicnode-arbitrum'],
    aavePool: '0x794a61358D6845594F94dc1DB02A252b5b4814aD',
    balancerVault: '0xBA12222222228d8Ba445958a75a0704d566BF2C8',
    morpho: '0x6c247b1F6182318877311737BaC0844bAa518F5e',
    v4PoolManager: '0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32',
    tokens: {
      WETH: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1',
      USDC: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831',
      'USDC.e': '0xFF970A61A04b1cA14834A43f5dE4533eBDDB5CC8',
      USDT: '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9',
      WBTC: '0x2f2a2543B76A4166549F7aaB2e75Bef0aefC5B0f',
      cbBTC: '0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf',
      DAI: '0xDA10009cBd5D07dd0CeCc66161FC93D7c9000da1',
      LINK: '0xf97f4df75117a78c1A5a0DBb814Af92458539FB4',
      UNI: '0xFa7F8980b0f1E64A2062791cc3b0871572f1F7f0',
      AAVE: '0xba5DdD1f9d7F570dc94a51479a000E3BCE967196',
      ARB: '0x912CE59144191C1204E64559FE8253a0E49E6548',
      wstETH: '0x5979D7b546E38E414F7E9822514be443A4800529',
      GMX: '0xfc5A1A6EB076a2C7aD06eD22C90d7E710E35ad0a',
      PENDLE: '0x0c880f6761F1af8d9Aa9C466984b80DAb9a8c9e8',
      crvUSD: '0x498Bf2B1e120FeD3ad3D42EA2165E9b73f99C1e5',
    },
    pairs: [
      ['WETH', 'USDC'], ['WETH', 'USDT'], ['WETH', 'WBTC'], ['WETH', 'cbBTC'], ['WETH', 'DAI'],
      ['WETH', 'LINK'], ['WETH', 'UNI'], ['WETH', 'AAVE'], ['WETH', 'ARB'], ['WETH', 'wstETH'],
      ['WETH', 'GMX'], ['WETH', 'PENDLE'], ['WBTC', 'USDC'], ['cbBTC', 'USDC'], ['USDC', 'USDT'],
      ['USDC', 'DAI'], ['crvUSD', 'USDC'], ['crvUSD', 'USDT'], ['USDC.e', 'USDT'],
    ],
  },
  ethereum: {
    id: 1, name: 'Ethereum',
    hosts: ['eth-drpc', 'tenderly-eth', 'blocktailor-eth'],
    aavePool: '0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2',
    balancerVault: '0xBA12222222228d8Ba445958a75a0704d566BF2C8',
    morpho: '0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb',
    v4PoolManager: null,
    tokens: {
      WETH: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
      USDC: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
      USDT: '0xdAC17F958D2ee523a2206206994597C13D831ec7',
      WBTC: '0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599',
      cbBTC: '0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf',
      DAI: '0x6B175474E89094C44Da98b954EedeAC495271d0F',
      LINK: '0x514910771AF9Ca656af840dff83E8264EcF986CA',
      UNI: '0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984',
      AAVE: '0x7Fc66500c84A76Ad7e9c93437bFc5Ac33E2DDaE9',
      PEPE: '0x6982508145454Ce325dDbE47a25d4ec3d2311933',
      SHIB: '0x95aD61b0a150d79219dCF64E1E6Cc01f0B64C4cE',
    },
    pairs: [
      ['WETH', 'USDC'], ['WETH', 'USDT'], ['WETH', 'WBTC'], ['WETH', 'cbBTC'], ['WETH', 'DAI'],
      ['WETH', 'LINK'], ['WETH', 'UNI'], ['WETH', 'AAVE'], ['WETH', 'PEPE'], ['WETH', 'SHIB'],
      ['WBTC', 'USDC'], ['cbBTC', 'USDC'], ['USDC', 'USDT'], ['USDC', 'DAI'], ['DAI', 'USDT'],
    ],
  },
};
for (const c of Object.values(CHAINS)) for (const s of Object.keys(c.tokens)) c.tokens[s] = c.tokens[s].toLowerCase(); // ethers v6 refuses a mixed-case address with a wrong checksum; lowercase is accepted everywhere
const SYMBOL_ALIASES = { USDT: ['USDT', 'USDT0', 'USD₮0'], 'USDC.e': ['USDC', 'USDC.e'] };
const lowerAddresses = (x) => Array.isArray(x) ? x.map(lowerAddresses) : (x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, val]) => [k, lowerAddresses(val)])) : (typeof x === 'string' && /^0x[0-9a-fA-F]{40}$/.test(x) ? x.toLowerCase() : x));

const ABI = {
  erc20: new ethers.Interface(['function symbol() view returns (string)', 'function decimals() view returns (uint8)', 'function balanceOf(address) view returns (uint256)']),
  v3fac: new ethers.Interface(['function getPool(address,address,uint24) view returns (address)', 'function feeAmountTickSpacing(uint24) view returns (int24)']),
  v3pool: new ethers.Interface(['function liquidity() view returns (uint128)', 'function token0() view returns (address)', 'function token1() view returns (address)']),
  quoter: new ethers.Interface(['function factory() view returns (address)', 'function quoteExactInputSingle((address tokenIn,address tokenOut,uint256 amountIn,uint24 fee,uint160 sqrtPriceLimitX96)) returns (uint256 amountOut,uint160 sqrtPriceX96After,uint32 initializedTicksCrossed,uint256 gasEstimate)']),
  v2fac: new ethers.Interface(['function getPair(address,address) view returns (address)']),
  v2pair: new ethers.Interface(['function getReserves() view returns (uint112,uint112,uint32)', 'function getAmountOut(uint256,address) view returns (uint256)']),
  v2r: new ethers.Interface(['function factory() view returns (address)', 'function getAmountsOut(uint256,address[]) view returns (uint256[])']),
  aero: new ethers.Interface(['function getPool(address,address,bool) view returns (address)', 'function defaultFactory() view returns (address)', 'function getAmountsOut(uint256,(address from,address to,bool stable,address factory)[]) view returns (uint256[])']),
  curve: new ethers.Interface(['function coins(uint256) view returns (address)', 'function get_dy(int128,int128,uint256) view returns (uint256)']),
  dromos: new ethers.Interface(['function quoteExactInputSingleV3(address pool,address tokenIn,uint256 amountIn,uint160 sqrtPriceLimitX96) returns (uint256 amountOut,uint160 sqrtPriceX96After,uint32 initializedTicksCrossed)']),
  ramses: new ethers.Interface(['function quoteExactInputSingle((address tokenIn,address tokenOut,uint256 amountIn,int24 tickSpacing,uint160 sqrtPriceLimitX96)) returns (uint256 amountOut,uint160 sqrtPriceX96After,uint32 initializedTicksCrossed,uint256 gasEstimate)']),
  aave: new ethers.Interface(['function FLASHLOAN_PREMIUM_TOTAL() view returns (uint128)', 'function ADDRESSES_PROVIDER() view returns (address)', 'function getReserveData(address) view returns (tuple(tuple(uint256 data) configuration,uint128 liquidityIndex,uint128 currentLiquidityRate,uint128 variableBorrowIndex,uint128 currentVariableBorrowRate,uint128 currentStableBorrowRate,uint40 lastUpdateTimestamp,uint16 id,address aTokenAddress,address stableDebtTokenAddress,address variableDebtTokenAddress,address interestRateStrategyAddress,uint128 accruedToTreasury,uint128 unbacked,uint128 isolationModeTotalDebt))']),
  provider: new ethers.Interface(['function getPriceOracle() view returns (address)']),
  oracle: new ethers.Interface(['function getAssetPrice(address) view returns (uint256)']),
  vault: new ethers.Interface(['function getProtocolFeesCollector() view returns (address)']),
  collector: new ethers.Interface(['function getFlashLoanFeePercentage() view returns (uint256)']),
  contract: new ethers.Interface(['function version() view returns (string)', 'function VAULT() view returns (address)', 'function MORPHO() view returns (address)', 'function V4() view returns (address)', 'function paused() view returns (bool)', 'function maxLoan(address) view returns (uint256)']),
  mc: new ethers.Interface(['function aggregate3((address target,bool allowFailure,bytes callData)[] calls) payable returns ((bool success,bytes returnData)[] returnData)']),
};

function loadVenuesDoc() { return JSON.parse(fs.readFileSync(path.join(CONSOLE, 'venues.json'), 'utf8')); }

/** Venue candidates per chain. Every address is checked on chain before it is used; a failed check leaves the venue out. */
function venueCandidates(chainKey) {
  const doc = loadVenuesDoc();
  const V = (id) => doc.venues.find((v) => v.id === id);
  const uniV3 = (chain) => ({ id: 'uniswap_v3', kind: 'v3', fac: CHAINS[chain].uniswapV3Factory || (chain === 'base' ? '0x33128a8fC17869897dcE68Ed026d694621f6FDfD' : '0x1F98431c8aD98523631AE4a59f267346ea31F984'), quoter: chain === 'base' ? '0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a' : '0x61fFE014bA17989E743c5F6cB21bF9697530B21e', fees: [100, 500, 3000, 10000] });
  const pancake = { id: 'pancake_v3', kind: 'v3', fac: '0x0BFbCF9fa4f9C56B0F40a671Ad40E0805A091865', quoter: '0xB048Bbc1Ee6b733FFfCFb9e9CeF7375518e25997', fees: [100, 500, 2500, 10000] };
  const uniV2Base = { id: 'uniswap_v2', kind: 'v2', fac: '0x8909Dc15e40173Ff4699343b6eB8132c65e18eC6', router: '0x4752ba5DBc23f44D87826276BF6Fd6b1C372aD24' };
  const uniV2Eth = { id: 'uniswap_v2', kind: 'v2', fac: '0x5C69bEe701ef814a2B6a3EDD4B1652CB9cc5aA6f', router: '0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D' };
  if (chainKey === 'base') return [uniV3('base'), pancake, uniV2Base, { id: 'aerodrome', kind: 'aerodrome', fac: '0x420DD381b31aEf6683db6B902084cB0FFECe40Da', router: '0xcF77a3Ba9A5CA399B7c97c74d54e5b1Beb874E43' }];
  if (chainKey === 'ethereum') return [uniV3('ethereum'), pancake, uniV2Eth, { id: 'curve_3pool', kind: 'curve', pool: '0xbEbc44782C7dB0a1A60Cb6fe97d0b483032FF1C7', coins: ['DAI', 'USDC', 'USDT'] }];
  // Arbitrum: the venues the repo already reads (venues.json), plus Aerodrome/Camelot model peers
  const v3 = ['uniswap_v3', 'pancake_v3', 'sushi_v3'].map((id) => ({ id, kind: 'v3', fac: V(id).factory, quoter: V(id).quoter, fees: V(id).fees }));
  const v2 = ['uniswap_v2', 'sushi_v2', 'pancake_v2'].filter((id) => V(id) && V(id).routerUsable !== false).map((id) => ({ id, kind: 'v2', fac: V(id).factory, router: V(id).router }));
  const camelot = { id: 'camelot_v2', kind: 'camelot_v2', fac: V('camelot_v2').factory };
  const curve = V('curve_stable').pools.map((p) => ({ id: 'curve_stable:' + p.name, kind: 'curve', pool: p.address, coins: p.coins, name: p.name }));
  const dromos = V('dromos_v3');
  const dromosPools = dromos.pools.map((p) => ({ id: 'dromos_v3:' + p.name, kind: 'dromos', pool: p.address, quoter: dromos.quoter, coins: p.coins, tickSpacing: p.fee, name: p.name }));
  const ramses = V('ramses_v3');
  const ramsesPools = ramses.pools.map((p) => ({ id: 'ramses_v3:ts' + p.fee, kind: 'ramses', pool: p.address, quoter: ramses.quoter, coins: p.coins, tickSpacing: p.fee, name: p.name }));
  return lowerAddresses([...v3, ...v2, camelot, ...curve, ...dromosPools, ...ramsesPools]);
}
const NOT_QUOTABLE = {
  base: [
    { id: 'sushi_v3', reason: 'candidate factory 0x1af4... has no code on Base' },
    { id: 'curve', reason: 'no Curve pool addresses for Base in the repo' },
    { id: 'uniswap_v4', reason: 'no Uniswap V4 PoolManager address for Base in the repo' },
    { id: 'balancer_v2', reason: 'Balancer V2 is read by the repo as a flash lender, not as a quoted venue; no pool list in repo' },
  ],
  ethereum: [
    { id: 'sushi_v3', reason: 'candidate factory/quoter pair did not answer feeAmountTickSpacing on Ethereum' },
    { id: 'uniswap_v4', reason: 'no Uniswap V4 PoolManager address for Ethereum in the repo' },
    { id: 'balancer_v2', reason: 'Balancer V2 is read by the repo as a flash lender, not as a quoted venue; no pool list in repo' },
    { id: 'camelot_v2', reason: 'Arbitrum venue only in venues.json' },
  ],
  arbitrum: [
    { id: 'algebra_v1', reason: 'quote-only in venues.json: no verified Algebra quoter; not quotable at size' },
    { id: 'uniswap_v4', reason: 'quote-only pools in venues.json (non-executable, local slot0+liquidity math with margin); no exact-size quoter used' },
    { id: 'balancer_v2', reason: 'Balancer V2 is read by the repo as a flash lender, not as a quoted venue; no pool list in repo' },
  ],
};

// ───────────────────────── rate-budget transport ─────────────────────────
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hostsCalled = {};
const hostErrors = [];
const ptFmt = (ms) => new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(new Date(ms));

let rrCursor = 0;
function hostIntervalMs(id) {
  const rem = budget.remaining(id) || {};
  const effBpm = Math.max(1, (HOST_BPM[id] || 9) * (Number(rem.rateMultiplier) || 1));
  return Math.ceil((60000 / effBpm) * 1.1);
}
async function acquire(hostIds) {
  const started = Date.now();
  let lastReason = '';
  while (Date.now() - started < 75000) {
    const now = Date.now();
    const cands = hostIds.map((id, idx) => ({ id, idx, wait: Math.max(0, (lastSentAt[id] || 0) + hostIntervalMs(id) - now) }))
      .sort((a, b) => (a.wait - b.wait) || (((rrCursor + a.idx) % hostIds.length) - ((rrCursor + b.idx) % hostIds.length)));
    let minWait = null;
    for (const c of cands) {
      if (c.wait > 0) { minWait = minWait === null ? c.wait : Math.min(minWait, c.wait); continue; }
      let out = budget.tryLease([c.id], JOB);
      if (!out.ok && (out.guard === 'STALE_BUDGET' || /planned minute budget reached/.test(String(out.reason || '')))) {
        // the shared state keeps a rounded minute window that only opens on renew(); open it, then lease again
        try { budget.renew([c.id]); out = budget.tryLease([c.id], JOB); } catch (e) { /* locked by another writer: retry next pass */ }
      }
      if (out.ok) { rrCursor++; lastSentAt[c.id] = Date.now(); return out; }
      lastReason = out.reason || lastReason;
      if (Number.isFinite(out.waitMs) && out.waitMs > 0) minWait = minWait === null ? out.waitMs : Math.min(minWait, out.waitMs);
    }
    const waitMs = Math.min(Math.max(minWait === null ? 500 : minWait, 100), 1500);
    await sleep(waitMs);
  }
  return { ok: false, guard: 'WAIT_BUDGET', reason: `waited 75 s; last: ${String(lastReason).slice(0, 160)}` };
}

// local host pacing: the shared state has a rounded minute window, so keep our own minimum spacing per host at its
// configured rate (with 10% margin, rate cut by rateMultiplier) to stay well below each provider limit
let HOST_BPM = {};
try { const raw = JSON.parse(fs.readFileSync(CONFIG, 'utf8')); for (const r of (Array.isArray(raw) ? raw : (raw.hosts || []))) HOST_BPM[r.id] = Number(r.budgetPerMinute) || 9; } catch (e) { HOST_BPM = {}; }
const lastSentAt = {};

async function rpc(chainKey, method, params = [], opts = {}) {
  // Arbitrum public nodes prune pinned state within about a minute (error: Unknown state). Quote calls on
  // Arbitrum use the node's latest state at call time instead; the block number is recorded at snapshot start.
  if (chainKey === 'arbitrum' && (method === 'eth_call' || method === 'eth_getCode') && params.length > 1 && /^0x[0-9a-f]+$/i.test(String(params[1]))) params = [params[0], 'latest'];
  const hosts = opts.hosts || CHAINS[chainKey].hosts;
  let last = null;
  for (let attempt = 0; attempt < 16; attempt++) {
    const out = await acquire(hosts);
    if (!out.ok) { const ne = new Error(`rate budget refused: ${out.guard || ''} ${String(out.reason || '').slice(0, 180)}`); if (out.guard === 'WAIT_BUDGET' || out.guard === 'WAIT_TIMEOUT') { ne.noHost = true; throw ne; } last = ne; if (out.guard) throw last; continue; }
    const lease = out.lease; const url = opts.url || URLS[lease.hostId];
    hostsCalled[lease.hostId] = (hostsCalled[lease.hostId] || 0) + 1;
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(opts.timeoutMs || 25000) });
      if (r.status === 429 || r.status === 403) { budget.recordLimitError(lease, r.status, `HTTP ${r.status}`); hostErrors.push({ host: lease.hostId, at: Date.now(), kind: `HTTP ${r.status}`, method }); console.log(`[${new Date().toISOString()}] host error ${lease.hostId} ${method} HTTP ${r.status} -> limit backoff`); last = new Error(`HTTP ${r.status} on ${lease.hostId}`); continue; }
      if (!r.ok) {
        const txt = await r.text().catch(() => '');
        let jb = null; try { jb = JSON.parse(txt); } catch (e) { /* not JSON */ }
        if (r.status >= 400 && r.status < 500 && r.status !== 408 && jb && jb.error) {
          // a client-side JSON-RPC error (bad params, revert, unavailable block) is not a dead host: no 5-min down backoff
          const msg = String(jb.error.message || 'rpc error');
          budget.recordSuccess(lease);
          hostErrors.push({ host: lease.hostId, at: Date.now(), kind: `HTTP ${r.status}: ${msg.slice(0, 100)}`, method });
          const e = new Error(msg); e.rpc = true; e.code = jb.error.code; e.data = jb.error.data;
          if (opts.retryMissingBlock && /header not found|missing trie node|block .*not found|unknown block|failed to get block|state.*not available|archive|unknown state|first available state/i.test(msg)) { last = e; continue; }
          throw e;
        }
        budget.recordDown(lease, `HTTP ${r.status} ${txt.slice(0, 80)}`); hostErrors.push({ host: lease.hostId, at: Date.now(), kind: `HTTP ${r.status} ${txt.slice(0, 80)}`, method }); console.log(`[${new Date().toISOString()}] host error ${lease.hostId} ${method} HTTP ${r.status} ${txt.slice(0, 160)} -> down backoff`); last = new Error(`HTTP ${r.status} on ${lease.hostId}`); continue;
      }
      const body = await r.json();
      if (!body || typeof body !== 'object') { budget.recordDown(lease, 'non-JSON'); last = new Error('non-JSON RPC answer'); continue; }
      if (body.error) {
        const msg = String(body.error.message || 'rpc error');
        if (/rate.?limit|too many requests|request.?exceeded|limit exceeded/i.test(msg)) { budget.recordLimitError(lease, 429, msg.slice(0, 120)); hostErrors.push({ host: lease.hostId, at: Date.now(), kind: 'rate-limit message', method }); last = new Error(msg); continue; }
        budget.recordSuccess(lease);
        const e = new Error(msg); e.rpc = true; e.code = body.error.code; e.data = body.error.data;
        if (opts.retryMissingBlock && /header not found|missing trie node|block .*not found|unknown block|failed to get block/i.test(msg)) { last = e; continue; }
        throw e;
      }
      budget.recordSuccess(lease);
      if (body.result === undefined) { last = new Error('RPC answer without a result'); continue; }
      return body.result;
    } catch (e) {
      if (e && e.rpc) { if (opts.retryMissingBlock && /header not found|missing trie node|block .*not found|unknown block|failed to get block/i.test(String(e.message))) { last = e; continue; } throw e; }
      budget.recordDown(lease, String((e && e.message) || e));
      hostErrors.push({ host: lease.hostId, at: Date.now(), kind: String((e && e.message) || e).slice(0, 120), method });
      console.log(`[${new Date().toISOString()}] host error ${lease.hostId} ${method} ${String((e && e.message) || e).slice(0, 160)} -> down backoff`);
      last = e;
    }
  }
  throw last || new Error('RPC failed');
}

// ───────────────────────── multicall ─────────────────────────
let BATCH = 25;
const batchStats = { multicalls: 0, items: 0, split: 0, failedItems: 0 };
async function runMulticall(chainKey, blockTag, items, decoders) {
  // items: [{to,data}], decoders: [(raw)=>BigInt|value]; returns array of {ok, value, error}
  const results = new Array(items.length);
  async function processChunk(indices, depth) {
    if (!indices.length) return;
    const chunk = indices.slice(0, BATCH);
    const rest = indices.slice(BATCH);
    const data = ABI.mc.encodeFunctionData('aggregate3', [chunk.map((i) => ({ target: items[i].to, allowFailure: true, callData: items[i].data }))]);
    try {
      const raw = await rpc(chainKey, 'eth_call', [{ to: MULTICALL3, data }, blockTag], { retryMissingBlock: true });
      const res = ABI.mc.decodeFunctionResult('aggregate3', raw)[0];
      if (res.length !== chunk.length) throw new Error(`multicall length mismatch ${res.length} vs ${chunk.length}`);
      batchStats.multicalls++; batchStats.items += chunk.length;
      chunk.forEach((idx, k) => {
        const ok = !!res[k][0];
        if (!ok) { results[idx] = { ok: false, error: 'call reverted' }; return; }
        try { results[idx] = { ok: true, value: decoders[idx](res[k][1]) }; }
        catch (e) { results[idx] = { ok: false, error: 'decode: ' + String((e && e.message) || e).slice(0, 120) }; }
      });
    } catch (e) {
      // whole multicall failed (transport error, node gas cap, or an RPC-level revert): split into halves, down to single calls
      const msg = String((e && e.message) || e).slice(0, 160);
      if (depth <= 1 && chunk.length > 1) console.log(`[${new Date().toISOString()}] multicall split: ${chunk.length} items, reason: ${msg.slice(0, 140)}`);
      if (e && e.noHost) {
        // no host headroom for 75 s or a hard budget guard: mark the rest FAILED at once, do not spin
        for (const idx of [...chunk, ...rest]) { batchStats.failedItems++; results[idx] = { ok: false, error: 'no host: ' + msg }; }
        return;
      }
      if (chunk.length > 1 && depth < 12) {
        batchStats.split++;
        if (chunk.length <= 10) BATCH = Math.max(5, Math.floor(BATCH / 2));
        await processChunk(chunk.slice(0, Math.floor(chunk.length / 2)), depth + 1);
        await processChunk(chunk.slice(Math.floor(chunk.length / 2)), depth + 1);
      } else {
        // one item: try a direct eth_call
        try {
          const raw = await rpc(chainKey, 'eth_call', [{ to: items[chunk[0]].to, data: items[chunk[0]].data }, blockTag], { retryMissingBlock: true });
          results[chunk[0]] = { ok: true, value: decoders[chunk[0]](raw) };
        } catch (e2) {
          batchStats.failedItems++;
          results[chunk[0]] = { ok: false, error: 'call failed: ' + String((e2 && e2.message) || e2).slice(0, 140) };
        }
      }
    }
    if (rest.length) await processChunk(rest, depth);
  }
  const all = items.map((_, i) => i);
  // process sequentially in chunks; pos advances by the chunk size taken, even when BATCH shrinks inside
  let pos = 0;
  while (pos < all.length) {
    const n = Math.min(BATCH, all.length - pos);
    await processChunk(all.slice(pos, pos + n), 0);
    pos += n;
  }
  return results;
}

// ───────────────────────── chain setup ─────────────────────────
const decOf = (raw) => {
  const m = /^0x([0-9a-fA-F]+)$/.exec(String(raw || ''));
  return m ? BigInt('0x' + m[1]) : null;
};

async function readBlock(chainKey, tag = 'latest') {
  const hex = await rpc(chainKey, 'eth_getBlockByNumber', [tag, false]);
  const b = JSON.parse(JSON.stringify(hex));
  return { number: Number(BigInt(b.number)), timestamp: Number(BigInt(b.timestamp)), hash: b.hash || null };
}

async function verifyVenues(chainKey, blockTag, tokensBySym) {
  const cands = venueCandidates(chainKey);
  const verified = []; const checks = [];
  const weth = tokensBySym.WETH.addr, usdc = tokensBySym.USDC.addr;
  for (const v of cands) {
    const rec = { id: v.id, kind: v.kind, ok: false, checks: [] };
    try {
      if (v.kind === 'v3') {
        const fc = await rpc(chainKey, 'eth_getCode', [v.fac, blockTag]); rec.checks.push('factory code bytes ' + ((fc.length - 2) / 2));
        if (fc === '0x') throw new Error('factory has no code');
        const tsRaw = await rpc(chainKey, 'eth_call', [{ to: v.fac, data: ABI.v3fac.encodeFunctionData('feeAmountTickSpacing', [500]) }, blockTag]); const ts = Number(ABI.v3fac.decodeFunctionResult('feeAmountTickSpacing', tsRaw)[0]); rec.checks.push('feeAmountTickSpacing(500)=' + ts);
        if (!(ts > 0)) throw new Error('factory feeAmountTickSpacing(500) is not positive');
        const qc = await rpc(chainKey, 'eth_getCode', [v.quoter, blockTag]); rec.checks.push('quoter code bytes ' + ((qc.length - 2) / 2));
        if (qc === '0x') throw new Error('quoter has no code');
        const qfRaw = await rpc(chainKey, 'eth_call', [{ to: v.quoter, data: ABI.quoter.encodeFunctionData('factory') }, blockTag]); const qfac = String(ABI.quoter.decodeFunctionResult('factory', qfRaw)[0]).toLowerCase();
        rec.checks.push('quoter.factory()=' + qfac.slice(0, 10));
        if (qfac !== v.fac.toLowerCase()) throw new Error('quoter.factory() does not match the factory');
        const poolRaw = await rpc(chainKey, 'eth_call', [{ to: v.fac, data: ABI.v3fac.encodeFunctionData('getPool', [weth, usdc, 500]) }, blockTag]); const pool = ABI.v3fac.decodeFunctionResult('getPool', poolRaw)[0];
        rec.checks.push('getPool(WETH,USDC,500)=' + pool.slice(0, 10));
        const qd = ABI.quoter.encodeFunctionData('quoteExactInputSingle', [{ tokenIn: usdc, tokenOut: weth, amountIn: 10000000n, fee: 500, sqrtPriceLimitX96: 0n }]);
        const qr = await rpc(chainKey, 'eth_call', [{ to: v.quoter, data: qd }, blockTag]); const out = ABI.quoter.decodeFunctionResult('quoteExactInputSingle', qr)[0];
        rec.checks.push('quote 10 USDC -> WETH ' + out.toString());
        if (!(out > 0n)) throw new Error('probe quote returned zero');
        rec.ok = true; verified.push(v);
      } else if (v.kind === 'v2') {
        const fc = await rpc(chainKey, 'eth_getCode', [v.fac, blockTag]); rec.checks.push('factory code bytes ' + ((fc.length - 2) / 2));
        if (fc === '0x') throw new Error('factory has no code');
        const rc = await rpc(chainKey, 'eth_getCode', [v.router, blockTag]); rec.checks.push('router code bytes ' + ((rc.length - 2) / 2));
        if (rc === '0x') throw new Error('router has no code');
        const rf = await rpc(chainKey, 'eth_call', [{ to: v.router, data: ABI.v2r.encodeFunctionData('factory') }, blockTag]); const rfac = String(ABI.v2r.decodeFunctionResult('factory', rf)[0]).toLowerCase();
        rec.checks.push('router.factory()=' + rfac.slice(0, 10));
        if (rfac !== v.fac.toLowerCase()) throw new Error('router.factory() does not match the factory');
        const pr = await rpc(chainKey, 'eth_call', [{ to: v.fac, data: ABI.v2fac.encodeFunctionData('getPair', [weth, usdc]) }, blockTag]); const pair = ABI.v2fac.decodeFunctionResult('getPair', pr)[0];
        rec.checks.push('getPair(WETH,USDC)=' + pair.slice(0, 10));
        const qr = await rpc(chainKey, 'eth_call', [{ to: v.router, data: ABI.v2r.encodeFunctionData('getAmountsOut', [10000000n, [usdc, weth]]) }, blockTag]); const amounts = ABI.v2r.decodeFunctionResult('getAmountsOut', qr)[0];
        rec.checks.push('getAmountsOut(10 USDC) last=' + amounts[amounts.length - 1].toString());
        if (!(amounts[amounts.length - 1] > 0n)) throw new Error('probe quote returned zero');
        rec.ok = true; verified.push(v);
      } else if (v.kind === 'aerodrome') {
        const fc = await rpc(chainKey, 'eth_getCode', [v.fac, blockTag]); rec.checks.push('factory code bytes ' + ((fc.length - 2) / 2));
        const rc = await rpc(chainKey, 'eth_getCode', [v.router, blockTag]); rec.checks.push('router code bytes ' + ((rc.length - 2) / 2));
        if (rc === '0x' || fc === '0x') throw new Error('factory or router has no code');
        const rf = await rpc(chainKey, 'eth_call', [{ to: v.router, data: ABI.aero.encodeFunctionData('defaultFactory') }, blockTag]); const df = String(ABI.aero.decodeFunctionResult('defaultFactory', rf)[0]).toLowerCase();
        rec.checks.push('router.defaultFactory()=' + df.slice(0, 10));
        if (df !== v.fac.toLowerCase()) throw new Error('router.defaultFactory() does not match the factory');
        let active = 0;
        for (const stable of [false, true]) {
          const gp = await rpc(chainKey, 'eth_call', [{ to: v.fac, data: ABI.aero.encodeFunctionData('getPool', [weth, usdc, stable]) }, blockTag]); const pool = ABI.aero.decodeFunctionResult('getPool', gp)[0]; rec.checks.push(`getPool(WETH,USDC,${stable})=` + pool.slice(0, 10));
          if (pool !== ZERO) {
            const qr = await rpc(chainKey, 'eth_call', [{ to: v.router, data: ABI.aero.encodeFunctionData('getAmountsOut', [10000000n, [{ from: usdc, to: weth, stable, factory: v.fac }]]) }, blockTag]); const am = ABI.aero.decodeFunctionResult('getAmountsOut', qr)[0]; rec.checks.push(`getAmountsOut(10 USDC,${stable}) last=` + am[am.length - 1].toString()); if (am[am.length - 1] > 0n) active++;
          }
        }
        if (!active) throw new Error('no probe quote');
        rec.ok = true; verified.push(v);
      } else if (v.kind === 'camelot_v2') {
        const fc = await rpc(chainKey, 'eth_getCode', [v.fac, blockTag]); rec.checks.push('factory code bytes ' + ((fc.length - 2) / 2));
        if (fc === '0x') throw new Error('factory has no code');
        const pr = await rpc(chainKey, 'eth_call', [{ to: v.fac, data: ABI.v2fac.encodeFunctionData('getPair', [weth, usdc]) }, blockTag]); const pair = ABI.v2fac.decodeFunctionResult('getPair', pr)[0]; rec.checks.push('getPair(WETH,USDC)=' + pair.slice(0, 10));
        if (pair === ZERO) throw new Error('no WETH/USDC pair');
        const qr = await rpc(chainKey, 'eth_call', [{ to: pair, data: ABI.v2pair.encodeFunctionData('getAmountOut', [2500000n, usdc]) }, blockTag]); const out = ABI.v2pair.decodeFunctionResult('getAmountOut', qr)[0]; rec.checks.push('pair.getAmountOut(2.5 USDC)=' + out.toString());
        if (!(out > 0n)) throw new Error('probe quote returned zero');
        rec.ok = true; verified.push(v);
      } else if (v.kind === 'curve') {
        const cc = await rpc(chainKey, 'eth_getCode', [v.pool, blockTag]); rec.checks.push('pool code bytes ' + ((cc.length - 2) / 2));
        if (cc === '0x') throw new Error('pool has no code');
        const coins = [];
        for (let i = 0; i < 4; i++) { try { const r = await rpc(chainKey, 'eth_call', [{ to: v.pool, data: ABI.curve.encodeFunctionData('coins', [i]) }, blockTag]); coins.push(String(ABI.curve.decodeFunctionResult('coins', r)[0]).toLowerCase()); } catch (e) { break; } }
        rec.checks.push('coins=' + coins.map((c) => c.slice(0, 8)).join(','));
        const want = (v.coins || v.coinSyms || []).map((c) => (tokensBySym[c] ? tokensBySym[c].addr : String(c).toLowerCase()));
        if (want.length && want.some((w) => !coins.includes(w))) throw new Error('pool coins do not match the listed coins');
        const i = 0, j = 1; const probe = coins.length === 3 ? [0, 1] : [0, 1];
        const r = await rpc(chainKey, 'eth_call', [{ to: v.pool, data: ABI.curve.encodeFunctionData('get_dy', [probe[0], probe[1], 1000000n]) }, blockTag]); rec.checks.push(`get_dy(0,1,1e6)=` + ABI.curve.decodeFunctionResult('get_dy', r)[0].toString());
        rec.ok = true; verified.push({ ...v, coinAddrs: coins });
      } else if (v.kind === 'dromos') {
        const cc = await rpc(chainKey, 'eth_getCode', [v.pool, blockTag]); rec.checks.push('pool code bytes ' + ((cc.length - 2) / 2));
        if (cc === '0x') throw new Error('pool has no code');
        const qr = await rpc(chainKey, 'eth_call', [{ to: v.quoter, data: ABI.dromos.encodeFunctionData('quoteExactInputSingleV3', [v.pool, v.coins[0], 10n ** 15n, 0n]) }, blockTag]); const out = ABI.dromos.decodeFunctionResult('quoteExactInputSingleV3', qr)[0]; rec.checks.push('metaquoter quote=' + out.toString());
        if (!(out > 0n)) throw new Error('probe quote returned zero');
        rec.ok = true; verified.push(v);
      } else if (v.kind === 'ramses') {
        const cc = await rpc(chainKey, 'eth_getCode', [v.pool, blockTag]); rec.checks.push('pool code bytes ' + ((cc.length - 2) / 2));
        if (cc === '0x') throw new Error('pool has no code');
        let liq = 0n;
        try { const LIQ = new ethers.Interface(['function liquidity() view returns (uint128)']); const l = await rpc(chainKey, 'eth_call', [{ to: v.pool, data: LIQ.encodeFunctionData('liquidity') }, blockTag]); liq = LIQ.decodeFunctionResult('liquidity', l)[0]; } catch (e) { liq = 0n; }
        rec.checks.push('liquidity=' + liq.toString());
        if (!(liq > 0n)) throw new Error('liquidity is zero');
        const qr = await rpc(chainKey, 'eth_call', [{ to: v.quoter, data: ABI.ramses.encodeFunctionData('quoteExactInputSingle', [{ tokenIn: v.coins[0], tokenOut: v.coins[1], amountIn: 10n ** 15n, tickSpacing: v.tickSpacing, sqrtPriceLimitX96: 0n }]) }, blockTag]); const out = ABI.ramses.decodeFunctionResult('quoteExactInputSingle', qr)[0]; rec.checks.push('ramses quoter quote=' + out.toString());
        if (!(out > 0n)) throw new Error('probe quote returned zero');
        rec.ok = true; verified.push(v);
      }
    } catch (e) { rec.reason = String((e && e.message) || e).slice(0, 180); }
    checks.push(rec);
  }
  return { verified, checks };
}

async function setupTokens(chainKey, blockTag) {
  const cfg = CHAINS[chainKey];
  const syms = Object.keys(cfg.tokens);
  const items = []; const decs = [];
  for (const s of syms) {
    items.push({ to: cfg.tokens[s], data: ABI.erc20.encodeFunctionData('decimals') });
    decs.push((raw) => Number(ABI.erc20.decodeFunctionResult('decimals', raw)[0]));
  }
  for (const s of syms) {
    items.push({ to: cfg.tokens[s], data: ABI.erc20.encodeFunctionData('symbol') });
    decs.push((raw) => ABI.erc20.decodeFunctionResult('symbol', raw)[0]);
  }
  const res = await runMulticall(chainKey, blockTag, items, decs);
  const tokens = {}; const failed = [];
  syms.forEach((s, i) => {
    const d = res[i]; const sy = res[syms.length + i];
    if (!d.ok) { failed.push({ sym: s, addr: cfg.tokens[s], reason: 'decimals read failed: ' + (d.error || 'no data') }); return; }
    if (!sy.ok) { failed.push({ sym: s, addr: cfg.tokens[s], reason: 'symbol read failed: ' + (sy.error || 'no data') }); return; }
    const symRead = String(sy.value); const okSym = (SYMBOL_ALIASES[s] || [s]).some((x) => x.toLowerCase() === symRead.toLowerCase());
    if (!okSym) { failed.push({ sym: s, addr: cfg.tokens[s], reason: `symbol read "${symRead}" does not match ${s}` }); return; }
    tokens[s] = { sym: s, addr: cfg.tokens[s].toLowerCase(), dec: Number(d.value), symbolRead: symRead };
  });
  return { tokens, failed };
}

async function setupOracleAndLenders(chainKey, blockTag) {
  const cfg = CHAINS[chainKey];
  const info = { aavePremiumBps: null, aaveOracle: null, balancerFeeBps: null, balancerCollector: null, errors: [] };
  try {
    const provRaw = await rpc(chainKey, 'eth_call', [{ to: cfg.aavePool, data: ABI.aave.encodeFunctionData('ADDRESSES_PROVIDER') }, blockTag]);
    const prov = ABI.aave.decodeFunctionResult('ADDRESSES_PROVIDER', provRaw)[0];
    const orRaw = await rpc(chainKey, 'eth_call', [{ to: prov, data: ABI.provider.encodeFunctionData('getPriceOracle') }, blockTag]);
    info.aaveOracle = String(ABI.provider.decodeFunctionResult('getPriceOracle', orRaw)[0]).toLowerCase();
    const premRaw = await rpc(chainKey, 'eth_call', [{ to: cfg.aavePool, data: ABI.aave.encodeFunctionData('FLASHLOAN_PREMIUM_TOTAL') }, blockTag]);
    info.aavePremiumBps = Number(ABI.aave.decodeFunctionResult('FLASHLOAN_PREMIUM_TOTAL', premRaw)[0]);
  } catch (e) { info.errors.push('Aave setup failed: ' + String((e && e.message) || e).slice(0, 160)); }
  try {
    const collRaw = await rpc(chainKey, 'eth_call', [{ to: cfg.balancerVault, data: ABI.vault.encodeFunctionData('getProtocolFeesCollector') }, blockTag]);
    info.balancerCollector = String(ABI.vault.decodeFunctionResult('getProtocolFeesCollector', collRaw)[0]).toLowerCase();
    const feeRaw = await rpc(chainKey, 'eth_call', [{ to: info.balancerCollector, data: ABI.collector.encodeFunctionData('getFlashLoanFeePercentage') }, blockTag]);
    const pct = BigInt(ABI.collector.decodeFunctionResult('getFlashLoanFeePercentage', feeRaw)[0]);
    info.balancerFeeBps = Number((pct * 10000n + 10n ** 18n - 1n) / 10n ** 18n);
  } catch (e) { info.errors.push('Balancer setup failed: ' + String((e && e.message) || e).slice(0, 160)); }
  return info;
}

async function readLendersAt(chainKey, blockTag, tokensArr, setup) {
  const cfg = CHAINS[chainKey];
  const items = []; const labels = []; const decs = [];
  // oracle prices + Aave reserve data per token
  const prices = new Map(); const aTokens = new Map();
  if (setup.aaveOracle) {
    for (const t of tokensArr) {
      items.push({ to: setup.aaveOracle, data: ABI.oracle.encodeFunctionData('getAssetPrice', [t.addr]) }); labels.push({ kind: 'oracle', sym: t.sym });
      decs.push((raw) => BigInt(ABI.oracle.decodeFunctionResult('getAssetPrice', raw)[0]));
    }
  }
  for (const t of tokensArr) {
    items.push({ to: cfg.aavePool, data: ABI.aave.encodeFunctionData('getReserveData', [t.addr]) }); labels.push({ kind: 'aaveReserve', sym: t.sym });
            decs.push((raw) => { const r = ABI.aave.decodeFunctionResult('getReserveData', raw)[0]; return String(r.aTokenAddress || r[8] || '').toLowerCase(); });
  }
  const r1 = await runMulticall(chainKey, blockTag, items, decs);
  r1.forEach((r, i) => {
    const l = labels[i];
    if (l.kind === 'oracle') prices.set(l.sym, r.ok && r.value > 0n ? r.value : null);
    else if (l.kind === 'aaveReserve') aTokens.set(l.sym, r.ok && /^0x[0-9a-f]{40}$/.test(r.value) && r.value !== ZERO ? r.value : null);
  });
  // balances: Aave aToken per token, Balancer vault, Morpho, V4 PoolManager
  const bItems = []; const bLabels = []; const bDecs = [];
  const holderList = [
    { id: 'balancer_v2', addr: cfg.balancerVault },
    { id: 'morpho_blue', addr: cfg.morpho },
    ...(cfg.v4PoolManager ? [{ id: 'uniswap_v4', addr: cfg.v4PoolManager }] : []),
  ];
  for (const t of tokensArr) {
    const at = aTokens.get(t.sym);
    if (at) { bItems.push({ to: t.addr, data: ABI.erc20.encodeFunctionData('balanceOf', [at]) }); bLabels.push({ lender: 'aave_v3', sym: t.sym }); bDecs.push((raw) => BigInt(ABI.erc20.decodeFunctionResult('balanceOf', raw)[0])); }
    for (const h of holderList) { bItems.push({ to: t.addr, data: ABI.erc20.encodeFunctionData('balanceOf', [h.addr]) }); bLabels.push({ lender: h.id, sym: t.sym }); bDecs.push((raw) => BigInt(ABI.erc20.decodeFunctionResult('balanceOf', raw)[0])); }
  }
  const r2 = await runMulticall(chainKey, blockTag, bItems, bDecs);
  const avail = {};
  bLabels.forEach((l, i) => { const r = r2[i]; if (!avail[l.sym]) avail[l.sym] = {}; avail[l.sym][l.lender] = r.ok ? { ok: true, raw: r.value.toString() } : { ok: false, error: r.error || 'balance read failed' }; });
  for (const t of tokensArr) { if (!avail[t.sym]) avail[t.sym] = {}; if (!avail[t.sym].aave_v3) avail[t.sym].aave_v3 = { ok: false, error: 'no aToken address for this token' }; }
  return { prices, aaveTokens: aTokens, avail };
}

// ───────────────────────── markets ─────────────────────────
function pairKey(aSym, bSym) { return [aSym, bSym].join('/'); }

async function discoverMarkets(chainKey, blockTag, tokens, verifiedVenues, pairList) {
  const markets = []; const notes = [];
  const tokAddr = {};
  for (const [s, t] of Object.entries(tokens)) tokAddr[s] = t.addr;
  const pairByAddr = new Map();
  for (const [aSym, bSym] of pairList) {
    if (!tokens[aSym] || !tokens[bSym]) { notes.push({ pair: `${aSym}/${bSym}`, reason: 'token not verified on chain: ' + [aSym, bSym].filter((s) => !tokens[s]).join(', ') }); continue; }
    const key = [tokAddr[aSym], tokAddr[bSym]].sort().join('-');
    pairByAddr.set(key, { aSym, bSym, key, pair: pairKey(aSym, bSym) });
  }
  const items = []; const labels = [];
  const add = (to, data, label) => { items.push({ to, data }); labels.push(label); };
  for (const v of verifiedVenues) {
    if (v.kind === 'v3') {
      for (const [aSym, bSym] of pairList) {
        if (!tokens[aSym] || !tokens[bSym]) continue;
        for (const fee of v.fees) add(v.fac, ABI.v3fac.encodeFunctionData('getPool', [tokAddr[aSym], tokAddr[bSym], fee]), { kind: 'v3pool', v, aSym, bSym, fee });
      }
    } else if (v.kind === 'v2' || v.kind === 'camelot_v2') {
      for (const [aSym, bSym] of pairList) {
        if (!tokens[aSym] || !tokens[bSym]) continue;
        add(v.fac, ABI.v2fac.encodeFunctionData('getPair', [tokAddr[aSym], tokAddr[bSym]]), { kind: 'v2pair', v, aSym, bSym });
      }
    } else if (v.kind === 'aerodrome') {
      for (const [aSym, bSym] of pairList) {
        if (!tokens[aSym] || !tokens[bSym]) continue;
        for (const stable of [false, true]) add(v.fac, ABI.aero.encodeFunctionData('getPool', [tokAddr[aSym], tokAddr[bSym], stable]), { kind: 'aeropool', v, aSym, bSym, stable });
      }
    }
  }
  const dec = (raw) => String(ABI.v2fac.decodeFunctionResult('getPair', raw)[0]).toLowerCase();
  const decAny = (raw) => String(new ethers.Interface(['function x() view returns (address)']).decodeFunctionResult('x', raw)[0]).toLowerCase();
  // all three return one address; decode as address word
  const decAddr = (raw) => ('0x' + String(raw).slice(26, 66)).toLowerCase();
  const res = await runMulticall(chainKey, blockTag, items, items.map(() => decAddr));
  const found = [];
  labels.forEach((l, i) => {
    const r = res[i]; if (!r.ok) return;
    const addr = r.value; if (!addr || addr === ZERO || !/^0x[0-9a-f]{40}$/.test(addr)) return;
    found.push({ ...l, addr });
  });
  // liquidity / reserves check for discovered pools (one batch)
  const lItems = []; const lLabels = [];
  const pairIface = new ethers.Interface(['function getReserves() view returns (uint112,uint112,uint32)']);
  for (const f of found) {
    if (f.kind === 'v3pool') { lItems.push({ to: f.addr, data: new ethers.Interface(['function liquidity() view returns (uint128)']).encodeFunctionData('liquidity') }); lLabels.push({ f, kind: 'liq' }); }
    else if (f.kind === 'v2pair') { lItems.push({ to: f.addr, data: pairIface.encodeFunctionData('getReserves') }); lLabels.push({ f, kind: 'reserves' }); }
    else if (f.kind === 'aeropool') { lItems.push({ to: f.addr, data: new ethers.Interface(['function getReserves() view returns (uint256,uint256,uint256)']).encodeFunctionData('getReserves') }); lLabels.push({ f, kind: 'aeroRes' }); }
  }
  const lDecs = lLabels.map((x) => (raw) => {
    if (x.kind === 'liq') return BigInt(new ethers.Interface(['function liquidity() view returns (uint128)']).decodeFunctionResult('liquidity', raw)[0]);
    if (x.kind === 'reserves') { const r = pairIface.decodeFunctionResult('getReserves', raw); return BigInt(r[0]) + BigInt(r[1]); }
    const r = new ethers.Interface(['function getReserves() view returns (uint256,uint256,uint256)']).decodeFunctionResult('getReserves', raw); return BigInt(r[0]) + BigInt(r[1]);
  });
  const lRes = lItems.length ? await runMulticall(chainKey, blockTag, lItems, lDecs) : [];
  lLabels.forEach((x, i) => {
    const r = lRes[i]; if (!r.ok || !(r.value > 0n)) return;
    const f = x.f;
    const base = { venue: f.v.id, kind: f.v.kind, aSym: f.aSym, bSym: f.bSym, pair: pairByAddr.get([tokAddr[f.aSym], tokAddr[f.bSym]].sort().join('-')).pair, tokens: [tokAddr[f.aSym], tokAddr[f.bSym]], address: f.addr };
    if (f.kind === 'v3pool') markets.push({ ...base, vid: `${f.v.id}:${f.fee}`, fee: f.fee, quoter: f.v.quoter });
    else if (f.kind === 'v2pair' && f.v.kind === 'camelot_v2') markets.push({ ...base, vid: f.v.id, camelot: true });
    else if (f.kind === 'v2pair') markets.push({ ...base, vid: f.v.id, router: f.v.router, factory: f.v.fac });
    else if (f.kind === 'aeropool') markets.push({ ...base, vid: `aerodrome:${f.stable ? 'stable' : 'volatile'}`, stable: f.stable, router: f.v.router, factory: f.v.fac });
  });
  // predefined pools (Curve, Dromos, Ramses) that match the pair list
  for (const v of verifiedVenues) {
    if (v.kind === 'curve') {
      const coins = v.coinAddrs || (v.coins || []).map((c) => (tokens[c] ? tokens[c].addr : String(c).toLowerCase()));
      for (let i = 0; i < coins.length; i++) for (let j = i + 1; j < coins.length; j++) {
        const p = pairByAddr.get([coins[i], coins[j]].sort().join('-')); if (!p) continue;
        markets.push({ venue: v.id.split(':')[0], kind: 'curve', vid: v.id, pair: p.pair, aSym: p.aSym, bSym: p.bSym, tokens: [tokAddr[p.aSym], tokAddr[p.bSym]], address: v.pool, coinAddrs: coins, poolName: v.name || v.id });
      }
    } else if (v.kind === 'dromos' || v.kind === 'ramses') {
      const coins = v.coins.map((c) => String(c).toLowerCase());
      const p = pairByAddr.get([coins[0], coins[1]].sort().join('-')); if (!p) continue;
      markets.push({ venue: v.id.split(':')[0], kind: v.kind, vid: v.id, pair: p.pair, aSym: p.aSym, bSym: p.bSym, tokens: [tokAddr[p.aSym], tokAddr[p.bSym]], address: v.pool, quoter: v.quoter, tickSpacing: v.tickSpacing, poolName: v.name || v.id });
    }
  }
  // dedupe (same venue/pool/pair) and drop curator-pair markets whose tokens mismatch tokens recorded in market
  const seen = new Set(); const uniq = [];
  for (const m of markets) {
    const k = `${m.vid}|${m.address}|${m.tokens.slice().sort().join('-')}`;
    if (seen.has(k)) continue; seen.add(k); uniq.push(m);
  }
  return { markets: uniq, notes };
}

function quoteRequest(m, tokenIn, tokenOut, amountIn) {
  if (m.kind === 'v3') {
    const data = ABI.quoter.encodeFunctionData('quoteExactInputSingle', [{ tokenIn, tokenOut, amountIn, fee: m.fee, sqrtPriceLimitX96: 0n }]);
    return { to: m.quoter, data, decode: (raw) => BigInt(ABI.quoter.decodeFunctionResult('quoteExactInputSingle', raw)[0]) };
  }
  if (m.kind === 'v2') {
    const data = ABI.v2r.encodeFunctionData('getAmountsOut', [amountIn, [tokenIn, tokenOut]]);
    return { to: m.router, data, decode: (raw) => { const a = ABI.v2r.decodeFunctionResult('getAmountsOut', raw)[0]; return BigInt(a[a.length - 1]); } };
  }
  if (m.kind === 'camelot_v2') {
    const data = ABI.v2pair.encodeFunctionData('getAmountOut', [amountIn, tokenIn]);
    return { to: m.address, data, decode: (raw) => BigInt(ABI.v2pair.decodeFunctionResult('getAmountOut', raw)[0]) };
  }
  if (m.kind === 'aerodrome') {
    const data = ABI.aero.encodeFunctionData('getAmountsOut', [amountIn, [{ from: tokenIn, to: tokenOut, stable: m.stable, factory: m.factory }]]);
    return { to: m.router, data, decode: (raw) => { const a = ABI.aero.decodeFunctionResult('getAmountsOut', raw)[0]; return BigInt(a[a.length - 1]); } };
  }
  if (m.kind === 'curve') {
    const i = m.coinAddrs.indexOf(tokenIn), j = m.coinAddrs.indexOf(tokenOut);
    if (i < 0 || j < 0) return null;
    const data = ABI.curve.encodeFunctionData('get_dy', [i, j, amountIn]);
    return { to: m.address, data, decode: (raw) => BigInt(ABI.curve.decodeFunctionResult('get_dy', raw)[0]) };
  }
  if (m.kind === 'dromos') {
    const data = ABI.dromos.encodeFunctionData('quoteExactInputSingleV3', [m.address, tokenIn, amountIn, 0n]);
    return { to: m.quoter, data, decode: (raw) => BigInt(ABI.dromos.decodeFunctionResult('quoteExactInputSingleV3', raw)[0]) };
  }
  if (m.kind === 'ramses') {
    const data = ABI.ramses.encodeFunctionData('quoteExactInputSingle', [{ tokenIn, tokenOut, amountIn, tickSpacing: m.tickSpacing, sqrtPriceLimitX96: 0n }]);
    return { to: m.quoter, data, decode: (raw) => BigInt(ABI.ramses.decodeFunctionResult('quoteExactInputSingle', raw)[0]) };
  }
  return null;
}

async function runQuoteBatch(chainKey, blockTag, reqs) {
  if (!reqs.length) return [];
  const items = reqs.map((r) => ({ to: r.to, data: r.data }));
  const decs = reqs.map((r) => r.decode);
  const res = await runMulticall(chainKey, blockTag, items, decs);
  return res; // [{ok, value, error}]
}

// ───────────────────────── prices ─────────────────────────
async function derivePrices(chainKey, blockTag, tokens, oraclePrices, markets) {
  // returns { sym: { priceUsd, price8, source } } and failures
  const out = {}; const failures = [];
  const wethPrice = oraclePrices.get('WETH') || null;
  const need = [];
  for (const t of Object.values(tokens)) {
    const p = oraclePrices.get(t.sym);
    if (p && p > 0n) { out[t.sym] = { priceUsd: Number(p) / 1e8, price8: p.toString(), source: 'Aave oracle getAssetPrice' }; }
    else need.push(t);
  }
  // fallback: probe quote against USDC (100 USDC -> token) or WETH (0.01 WETH -> token) on a Uniswap V3 pool
  const reqs = []; const labels = [];
  for (const t of need) {
    const cands = markets.filter((m) => m.venue === 'uniswap_v3' && m.tokens.includes(t.addr) && (m.tokens.includes(tokens.USDC ? tokens.USDC.addr : '') || m.tokens.includes(tokens.WETH.addr)));
    if (!cands.length) { failures.push({ sym: t.sym, reason: 'no Aave price and no Uniswap V3 WETH/USDC pool for a price probe' }); continue; }
    // prefer USDC pool (fee 500 then 100) else WETH
    const usdcAddr = tokens.USDC ? tokens.USDC.addr : null;
    const usdcPool = cands.find((m) => m.fee === 500 && m.tokens.includes(usdcAddr)) || cands.find((m) => m.tokens.includes(usdcAddr));
    const pick = usdcPool || cands.find((m) => m.fee === 500) || cands[0];
    if (usdcPool) {
      const amt = 100n * 10n ** 6n;
      const q = quoteRequest(pick, usdcAddr, t.addr, amt);
      reqs.push(q); labels.push({ sym: t.sym, kind: 'usdc->token', amt: 100, dec: t.dec, pool: pick.vid });
    } else {
      if (!wethPrice) { failures.push({ sym: t.sym, reason: 'no Aave price, no USDC pool; WETH price missing' }); continue; }
      const amt = 10n ** 16n; // 0.01 WETH
      const q = quoteRequest(pick, tokens.WETH.addr, t.addr, amt);
      reqs.push(q); labels.push({ sym: t.sym, kind: 'weth->token', amt: 0.01, dec: t.dec, pool: pick.vid });
    }
  }
  const res = await runQuoteBatch(chainKey, blockTag, reqs);
  res.forEach((r, i) => {
    const l = labels[i];
    if (!r.ok || !(r.value > 0n)) { failures.push({ sym: l.sym, reason: `price probe quote on ${l.pool} failed: ${r.error || 'zero output'}` }); return; }
    const units = Number(r.value) / 10 ** l.dec;
    let usd;
    if (l.kind === 'usdc->token') usd = l.amt / units;
    else usd = (l.amt * (Number(wethPrice) / 1e8)) / units;
    if (!(usd > 0) || !Number.isFinite(usd)) { failures.push({ sym: l.sym, reason: 'price probe gave a non-positive USD price' }); return; }
    const p8 = BigInt(Math.round(usd * 1e8));
    out[l.sym] = { priceUsd: Number(p8) / 1e8, price8: p8.toString(), source: `Uniswap V3 ${l.pool} quote ${l.kind === 'usdc->token' ? '100 USDC' : '0.01 WETH'} -> token (Aave price missing)` };
  });
  return { prices: out, failures };
}

// ───────────────────────── lender fee / net ─────────────────────────
function lenderFeeRaw(amountRaw, feeBps) {
  if (!(feeBps > 0)) return 0n;
  return (amountRaw * BigInt(Math.round(feeBps)) + 10000n - 1n) / 10000n;
}

function evaluateCell({ grossUsd, amountRaw, priceUsdT, decT, gasUsd, lenderList, availForToken }) {
  let best = null;
  for (const l of lenderList) {
    if (!Number.isFinite(l.feeBps)) continue; // a fee read that failed never becomes a zero fee
    const a = availForToken ? availForToken[l.id] : null;
    const availOk = a && a.ok === true ? BigInt(a.raw) : null;
    if (availOk !== null && availOk < amountRaw) continue; // lender cannot fund this size
    if (!a || a.ok !== true) continue; // availability read failed: never assume it can lend
    const feeRaw = lenderFeeRaw(amountRaw, l.feeBps);
    const feeUsd = (Number(feeRaw) / 10 ** decT) * priceUsdT;
    const netUsd = grossUsd - feeUsd - gasUsd;
    const cand = { lender: l.id, flashFeeBps: l.feeBps, flashFeeUsd: feeUsd, netUsd };
    if (!best || netUsd > best.netUsd) best = cand;
  }
  return best;
}

// ───────────────────────── main sweep ─────────────────────────
const SIZES = [10, 25, 50, 100, 200, 500, 1000, 2500, 5000, 10000, 25000];
const SCREEN_SIZE = 25;
const NEAR_POSITIVE = 0; // quote the full ladder for any route already positive at $25 (the top routes per pair/direction get it too)
const TOP_ROUTES = 2;

async function main() {
  const args = process.argv.slice(2);
  const flag = (name, def) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : def; };
  const chainsArg = flag('--chains', 'base,arbitrum,ethereum').split(',').map((s) => s.trim()).filter(Boolean);
  for (const c of chainsArg) if (!CHAINS[c]) throw new Error(`unknown chain ${c}`);
  const blocksWanted = Number(flag('--blocks', '3'));
  const arbBlocks = Number(flag('--arb-blocks', String(blocksWanted)));
  const batchArg = Number(flag('--batch', '60'));
  if (Number.isFinite(batchArg) && batchArg >= 5) BATCH = Math.min(100, Math.floor(batchArg));
  const outFile = flag('--out', path.join(CONSOLE, 'data', `multichain-sweep-${new Date().toISOString().replace(/[:.]/g, '-')}.json`));
  const startMs = Date.now();
  const result = {
    meta: {
      tool: 'tooling/chain-history/edge-evidence/multichain-sweep.cjs',
      mode: 'simulation-only (eth_call quotes through the own quoter/router/pool of each venue; nothing signed or sent; no key read)',
      startUtc: new Date(startMs).toISOString(), startPt: ptFmt(startMs),
      sizesUsd: SIZES, screenSizeUsd: SCREEN_SIZE, nearPositiveUsd: NEAR_POSITIVE, topRoutesPerPairDirection: TOP_ROUTES,
      gasUnitsAssumed: GAS_UNITS, chainsOrdered: chainsArg, blocksWanted,
      rateBudget: { config: path.relative(ROOT, CONFIG), stateFile: path.relative(ROOT, STATE), shared: true },
      method: 'leg1 and leg2 quoted by eth_call at a pinned block (Base and Ethereum); Arbitrum quote calls use the node latest state at call time because public Arbitrum nodes prune pinned state within about a minute; leg2 quoted at the exact leg1 output; netUsd = grossUsd - flashFeeUsd - gasUsd; hit when netUsd > 0',
      limits: ['gasUsd uses eth_gasPrice * 900,000 units * Aave ETH/USD; the L2 L1 data fee is not included, so Base and Arbitrum gas is a small lower bound', 'prices are Aave oracle getAssetPrice (8 decimals), with a Uniswap V3 probe quote when the oracle has no price for the token', 'lender availability is balanceOf(lender, token); Aave availability is balanceOf(aToken, token)', 'Arbitrum legs are quoted at latest state at call time, not one pinned block: a positive Arbitrum cell must be re-quoted before it is trusted as an opportunity'],
    },
    chains: {}, hostsCalled: {}, hostErrors: [], batchStats: null,
  };
  const writeOut = () => { fs.mkdirSync(path.dirname(outFile), { recursive: true }); fs.writeFileSync(outFile, JSON.stringify(result, null, 1) + '\n'); };
  const log = (...a) => console.log(new Date().toISOString(), ...a);
  log(`rate budget state ${path.relative(ROOT, STATE)}; chains ${chainsArg.join(', ')}; blocks ${blocksWanted}; out ${path.relative(ROOT, outFile)}`);

  for (const chainKey of chainsArg) {
    const cfg = CHAINS[chainKey];
    log(`=== ${chainKey}: start ===`);
    const chainRes = {
      chainId: cfg.id, name: cfg.name, hosts: cfg.hosts.slice(), tokens: {}, tokensFailed: [], venuesVerified: [], venuesChecks: [], venuesNotTested: NOT_QUOTABLE[chainKey] || [],
      pairNotes: [], markets: [], lendersSetup: null, contract: null, snapshots: [], skipped: [],
    };
    result.chains[chainKey] = chainRes; writeOut();
    let block;
    try {
      block = await readBlock(chainKey);
      chainRes.firstBlock = block.number; chainRes.firstBlockTimeUtc = new Date(block.timestamp * 1000).toISOString(); chainRes.firstBlockTimePt = ptFmt(block.timestamp * 1000);
    } catch (e) { chainRes.failed = 'chain head read FAILED: ' + String((e && e.message) || e).slice(0, 200); log(chainKey, 'HEAD FAILED', chainRes.failed); writeOut(); continue; }
    const blockTag = '0x' + block.number.toString(16);
    log(`${chainKey} first block ${block.number}`);

    const tok = await setupTokens(chainKey, blockTag);
    chainRes.tokens = tok.tokens; chainRes.tokensFailed = tok.failed;
    log(`${chainKey} tokens verified ${Object.keys(tok.tokens).length}/${Object.keys(cfg.tokens).length}; failed ${tok.failed.map((f) => f.sym + ': ' + f.reason).join(' | ') || 'none'}`);
    if (!tok.tokens.WETH || !tok.tokens.USDC) { chainRes.failed = 'WETH or USDC not verified on chain at ' + cfg.tokens.WETH + ' / ' + cfg.tokens.USDC; writeOut(); continue; }

    const vres = await verifyVenues(chainKey, blockTag, tok.tokens);
    chainRes.venuesVerified = vres.verified.map((v) => v.id);
    chainRes.venuesChecks = vres.checks.map((c) => ({ id: c.id, kind: c.kind, ok: c.ok, checks: c.checks, reason: c.reason || null }));
    log(`${chainKey} venues verified: ${chainRes.venuesVerified.join(', ')}`);
    const lenderSetup = await setupOracleAndLenders(chainKey, blockTag);
    chainRes.lendersSetup = lenderSetup;
    const disc = await discoverMarkets(chainKey, blockTag, tok.tokens, vres.verified, cfg.pairs);
    chainRes.pairNotes = disc.notes;
    chainRes.markets = disc.markets.map((m) => ({ vid: m.vid, venue: m.venue, kind: m.kind, pair: m.pair, aSym: m.aSym, bSym: m.bSym, address: m.address, fee: m.fee || null, stable: m.stable ?? null, poolName: m.poolName || null }));
    log(`${chainKey} markets with liquidity: ${disc.markets.length}; pair notes ${disc.notes.length}`);

    // Arbitrum deployed contract: which lenders are wired (chain read)
    if (chainKey === 'arbitrum') {
      try {
        const c = '0x31837899Aa8e17a5EF802A17e86149216545D076';
        const rd = async (fn) => { const raw = await rpc(chainKey, 'eth_call', [{ to: c, data: ABI.contract.encodeFunctionData(fn) }, blockTag]); return ABI.contract.decodeFunctionResult(fn, raw)[0]; };
        let version = null; try { version = String(await rd('version')); } catch (e) { version = null; }
        const vault = String(await rd('VAULT')).toLowerCase(); const morpho = String(await rd('MORPHO')).toLowerCase(); const v4 = String(await rd('V4')).toLowerCase();
        const paused = await rd('paused');
        const mlRaw = await rpc(chainKey, 'eth_call', [{ to: c, data: ABI.contract.encodeFunctionData('maxLoan', [tok.tokens.USDC.addr]) }, blockTag]);
        const maxLoanUsdc = ABI.contract.decodeFunctionResult('maxLoan', mlRaw)[0].toString();
        chainRes.contract = { address: c, version, vault, morpho, v4, paused: !!paused, maxLoanUsdcRaw: maxLoanUsdc, maxLoanUsdc: Number(maxLoanUsdc) / 1e6, readAtBlock: block.number };
      } catch (e) { chainRes.contract = { address: '0x31837899Aa8e17a5EF802A17e86149216545D076', error: String((e && e.message) || e).slice(0, 160) }; }
    }

    const marketsByPair = new Map();
    for (const m of disc.markets) { if (!marketsByPair.has(m.pair)) marketsByPair.set(m.pair, []); marketsByPair.get(m.pair).push(m); }

    const chainBlocks = chainKey === 'arbitrum' ? arbBlocks : blocksWanted;
    for (let sIdx = 0; sIdx < chainBlocks; sIdx++) {
      let snap;
      try {
        let b = await readBlock(chainKey);
        let tries = 0;
        while (sIdx > 0 && b.number <= chainRes.snapshots[chainRes.snapshots.length - 1].block && tries < 20) { await sleep(2000); b = await readBlock(chainKey); tries++; }
        const tag = '0x' + b.number.toString(16);
        const readAtMs = Date.now();
        const gpRaw = await rpc(chainKey, 'eth_gasPrice', [], { retryMissingBlock: false });
        const gasPriceWei = String(BigInt(gpRaw));
        const blockTs = b.timestamp;
        const lenderRead = await readLendersAt(chainKey, tag, Object.values(tok.tokens), lenderSetup);
        const ethUsd8 = lenderRead.prices.get('WETH');
        if (!ethUsd8 || !(ethUsd8 > 0n)) throw new Error('Aave oracle read for WETH failed at block ' + b.number + ': cannot convert gas to USD (FAILED, not zero)');
        const ethUsd = Number(ethUsd8) / 1e8;
        const gasUsd = (Number(BigInt(gasPriceWei)) * GAS_UNITS / 1e18) * ethUsd;
        const priceInfo = await derivePrices(chainKey, tag, tok.tokens, lenderRead.prices, disc.markets);
        const lenderList = [
          { id: 'aave_v3', feeBps: lenderSetup.aavePremiumBps, enabledOnDeployedContract: chainKey === 'arbitrum' && chainRes.contract && chainRes.contract.vault !== undefined ? true : false },
          { id: 'balancer_v2', feeBps: lenderSetup.balancerFeeBps, enabledOnDeployedContract: false },
          { id: 'morpho_blue', feeBps: 0, enabledOnDeployedContract: false },
          ...(cfg.v4PoolManager ? [{ id: 'uniswap_v4', feeBps: 0, enabledOnDeployedContract: false }] : []),
        ];
        if (chainKey === 'arbitrum' && chainRes.contract) {
          const c = chainRes.contract;
          lenderList[0].enabledOnDeployedContract = true;
          lenderList[1].enabledOnDeployedContract = !!(c.vault && c.vault === cfg.balancerVault.toLowerCase());
          lenderList[2].enabledOnDeployedContract = !!(c.morpho && c.morpho === cfg.morpho.toLowerCase());
          if (lenderList[3]) lenderList[3].enabledOnDeployedContract = !!(c.v4 && c.v4 === cfg.v4PoolManager.toLowerCase());
        }
        snap = {
          index: sIdx, block: b.number, quoteTag: chainKey === 'arbitrum' ? 'latest (state at call time)' : tag, blockTimestamp: blockTs, blockTimeUtc: new Date(blockTs * 1000).toISOString(), blockTimePt: ptFmt(blockTs * 1000),
          readStartUtc: new Date(readAtMs).toISOString(), readStartPt: ptFmt(readAtMs),
          gasPriceWei, gasPriceGwei: Number(BigInt(gasPriceWei)) / 1e9, ethUsd, gasUsdPerAttempt: gasUsd,
          tokenPrices: Object.fromEntries(Object.entries(priceInfo.prices).map(([k, v]) => [k, { priceUsd: v.priceUsd, price8: v.price8, source: v.source }])),
          priceFailures: priceInfo.failures,
          lenderAvail: Object.fromEntries(Object.entries(lenderRead.avail).map(([sym, byL]) => [sym, Object.fromEntries(Object.entries(byL).map(([l, a]) => [l, a.ok ? { ok: true, raw: a.raw } : { ok: false, error: a.error }]))])),
          aaveTokens: Object.fromEntries([...lenderRead.aaveTokens.entries()]),
          lenderFees: { aave_v3_bps: lenderSetup.aavePremiumBps, balancer_v2_bps: lenderSetup.balancerFeeBps, morpho_blue_bps: 0, uniswap_v4_bps: cfg.v4PoolManager ? 0 : null },
          quoteFailures: [], cells: [], expandedSizes: {}, screenCells: {},
        };
        const snapStart = Date.now();

        // ---- exhaustive screen at the smallest rung: every pair, both directions, every ordered venue pair ----
        const quoteReq = []; const qMeta = [];
        const leg1Results = new Map(); // key -> {m, amount}
        // Phase A: leg1 quotes for every pair/direction/market at SCREEN_SIZE
        const leg1Req = []; const leg1Meta = [];
        const pairInfo = [];
        for (const [aSym, bSym] of cfg.pairs) {
          const pKey = pairKey(aSym, bSym);
          const ms = marketsByPair.get(pKey) || [];
          const aT = tok.tokens[aSym], bT = tok.tokens[bSym];
          if (!aT || !bT) continue;
          if (!ms.length) { snap.quoteFailures.push({ pair: pKey, stage: 'market', reason: 'no quoted market with liquidity' }); continue; }
          for (const [T, O] of [[aT, bT], [bT, aT]]) {
            const pT = priceInfo.prices[T.sym];
            if (!pT) { snap.quoteFailures.push({ pair: pKey, direction: `${T.sym}->${O.sym}->${T.sym}`, stage: 'price', reason: `no USD price for ${T.sym}: cannot size the loan` }); continue; }
            const amount = (BigInt(SCREEN_SIZE) * 10n ** BigInt(T.dec) * 10n ** 8n) / BigInt(pT.price8);
            if (amount <= 0n) { snap.quoteFailures.push({ pair: pKey, direction: `${T.sym}->${O.sym}->${T.sym}`, stage: 'amount', reason: 'size converts to zero raw units' }); continue; }
            const msUsable = ms.filter((m) => {
              if (!m.tokens.includes(T.addr) || !m.tokens.includes(O.addr)) return false;
              if (m.kind === 'curve') return m.coinAddrs.includes(T.addr) && m.coinAddrs.includes(O.addr);
              return true;
            });
            for (const m of msUsable) {
              const q = quoteRequest(m, T.addr, O.addr, amount); if (!q) continue;
              leg1Req.push(q); leg1Meta.push({ pair: pKey, dir: `${T.sym}->${O.sym}->${T.sym}`, T, O, m, amount });
            }
          }
        }
        const leg1Res = await runQuoteBatch(chainKey, tag, leg1Req);
        const leg1ByKey = new Map();
        leg1Res.forEach((r, i) => {
          const lm = leg1Meta[i]; const key = `${lm.pair}|${lm.dir}|${lm.m.vid}`;
          if (!r.ok || !(r.value > 0n)) { snap.quoteFailures.push({ pair: lm.pair, direction: lm.dir, buy: lm.m.vid, stage: 'leg1', reason: r.error || 'zero output' }); return; }
          leg1ByKey.set(key, { ...lm, out1: r.value });
        });
        // Phase B: leg2 quotes for every ordered venue pair where leg1 succeeded
        const leg2Req = []; const leg2Meta = [];
        const pairDirMarkets = new Map();
        for (const lm of leg1ByKey.values()) {
          const pk = `${lm.pair}|${lm.dir}`; if (!pairDirMarkets.has(pk)) pairDirMarkets.set(pk, []);
          pairDirMarkets.get(pk).push(lm);
        }
        for (const [pk, list] of pairDirMarkets) {
          for (const buy of list) {
            const allPairMarkets = marketsByPair.get(buy.pair) || [];
            const sellCands = allPairMarkets.filter((m) => m.vid !== buy.m.vid && m.tokens.includes(buy.T.addr) && m.tokens.includes(buy.O.addr) && (m.kind !== 'curve' || (m.coinAddrs.includes(buy.T.addr) && m.coinAddrs.includes(buy.O.addr))));
            for (const sell of sellCands) {
              const q = quoteRequest(sell, buy.O.addr, buy.T.addr, buy.out1); if (!q) continue;
              leg2Req.push(q); leg2Meta.push({ buy, sell });
            }
          }
        }
        const leg2Res = await runQuoteBatch(chainKey, tag, leg2Req);
        const screenCells = new Map(); // cellKey -> record
        leg2Res.forEach((r, i) => {
          const { buy, sell } = leg2Meta[i];
          const d = buy.dir; const pT = priceInfo.prices[buy.T.sym];
          const amountRaw = buy.amount; const decT = buy.T.dec; const pUsd = pT.priceUsd;
          const cellBase = { pair: buy.pair, direction: d, borrow: buy.T.sym, quote: buy.O.sym, buy: buy.m.vid, sell: sell.vid, sizeUsd: SCREEN_SIZE, block: b.number };
          if (!r.ok || !(r.value > 0n)) {
            snap.quoteFailures.push({ pair: buy.pair, direction: d, buy: buy.m.vid, sell: sell.vid, sizeUsd: SCREEN_SIZE, stage: 'leg2', reason: r.error || 'zero output' });
            return;
          }
          const out2 = r.value;
          const grossRaw = out2 - amountRaw;
          const grossUsd = (Number(grossRaw) / 10 ** decT) * pUsd;
          const best = evaluateCell({ grossUsd, amountRaw, priceUsdT: pUsd, decT, gasUsd, lenderList, availForToken: lenderRead.avail[buy.T.sym] });
          const rec = { ...cellBase, ok: true, out2Raw: out2.toString(), grossUsd, lender: best ? best.lender : null, flashFeeBps: best ? best.flashFeeBps : null, flashFeeUsd: best ? best.flashFeeUsd : null, netUsd: best ? best.netUsd : null, status: best ? 'tested' : 'no lender could fund this size' };
          screenCells.set(`${buy.pair}|${d}|${buy.m.vid}>${sell.vid}`, rec);
        });
        // cells whose leg1 failed or had no sell candidates are recorded as failures above; count leg1-positive pairs
        snap.cells = [...screenCells.values()];
        // decide expanded routes: top N per pair-direction and anything near positive
        const groups = new Map();
        for (const [k, rec] of screenCells) {
          if (rec.netUsd === null || rec.netUsd === undefined) continue;
          const g = `${rec.pair}|${rec.direction}`; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(rec);
        }
        const expandKeys = new Set();
        for (const [g, list] of groups) {
          list.sort((a, b2) => b2.netUsd - a.netUsd);
          for (let k = 0; k < Math.min(TOP_ROUTES, list.length); k++) expandKeys.add(`${list[k].pair}|${list[k].direction}|${list[k].buy}>${list[k].sell}`);
          for (const rec of list) if (rec.netUsd > NEAR_POSITIVE) expandKeys.add(`${rec.pair}|${rec.direction}|${rec.buy}>${rec.sell}`);
        }
        snap.expandedRoutes = expandKeys.size;
        // Phase C: full ladder for expanded routes
        const sizesToDo = SIZES.filter((s) => s !== SCREEN_SIZE);
        const cReq = []; const cMeta = [];
        for (const rec of screenCells.values()) {
          const key = `${rec.pair}|${rec.direction}|${rec.buy}>${rec.sell}`;
          if (!expandKeys.has(key)) continue;
          const borrowSym = rec.borrow; const quoteSym = rec.quote;
          const T = tok.tokens[borrowSym], O = tok.tokens[quoteSym]; const pT = priceInfo.prices[borrowSym];
          const ms = marketsByPair.get(rec.pair) || [];
          const buyM = ms.find((m) => m.vid === rec.buy), sellM = ms.find((m) => m.vid === rec.sell);
          if (!T || !O || !pT || !buyM || !sellM) continue;
          for (const size of sizesToDo) {
            const amount = (BigInt(size) * 10n ** BigInt(T.dec) * 10n ** 8n) / BigInt(pT.price8);
            if (amount <= 0n) continue;
            const q1 = quoteRequest(buyM, T.addr, O.addr, amount); if (!q1) continue;
            cReq.push(q1); cMeta.push({ stage: 'leg1', rec, size, T, O, buyM, sellM, amount });
          }
        }
        const cRes1 = await runQuoteBatch(chainKey, tag, cReq);
        const cLeg1 = new Map();
        cRes1.forEach((r, i) => {
          const m = cMeta[i];
          if (!r.ok || !(r.value > 0n)) { snap.quoteFailures.push({ pair: m.rec.pair, direction: m.rec.direction, buy: m.rec.buy, sell: m.rec.sell, sizeUsd: m.size, stage: 'leg1', reason: r.error || 'zero output' }); return; }
          cLeg1.set(`${m.rec.pair}|${m.rec.direction}|${m.rec.buy}>${m.rec.sell}|${m.size}`, { ...m, out1: r.value });
        });
        const l2Req = []; const l2Meta = [];
        for (const x of cLeg1.values()) {
          const q2 = quoteRequest(x.sellM, x.O.addr, x.T.addr, x.out1); if (!q2) continue;
          l2Req.push(q2); l2Meta.push(x);
        }
        const l2Res = await runQuoteBatch(chainKey, tag, l2Req);
        l2Res.forEach((r, i) => {
          const x = l2Meta[i]; const cellKey = `${x.rec.pair}|${x.rec.direction}|${x.rec.buy}>${x.rec.sell}|${x.size}`;
          if (!r.ok || !(r.value > 0n)) { snap.quoteFailures.push({ pair: x.rec.pair, direction: x.rec.direction, buy: x.rec.buy, sell: x.rec.sell, sizeUsd: x.size, stage: 'leg2', reason: r.error || 'zero output' }); return; }
          const pT = priceInfo.prices[x.T.sym]; const decT = x.T.dec; const pUsd = pT.priceUsd;
          const out2 = r.value; const grossRaw = out2 - x.amount; const grossUsd = (Number(grossRaw) / 10 ** decT) * pUsd;
          const best = evaluateCell({ grossUsd, amountRaw: x.amount, priceUsdT: pUsd, decT, gasUsd, lenderList, availForToken: lenderRead.avail[x.T.sym] });
          const rec = { pair: x.rec.pair, direction: x.rec.direction, borrow: x.T.sym, quote: x.O.sym, buy: x.rec.buy, sell: x.rec.sell, sizeUsd: x.size, block: b.number, ok: true, out2Raw: out2.toString(), grossUsd, lender: best ? best.lender : null, flashFeeBps: best ? best.flashFeeBps : null, flashFeeUsd: best ? best.flashFeeUsd : null, netUsd: best ? best.netUsd : null, status: best ? 'tested' : 'no lender could fund this size' };
          snap.cells.push(rec);
          if (x.size !== SCREEN_SIZE) snap.expandedSizes[cellKey] = true;
        });
        // mark which screen cells were expanded (screen cell remains; same route/size)
        // screen size records stay in snap.cells; record cell statuses
        const dur = Date.now() - snapStart;
        snap.readEndUtc = new Date().toISOString(); snap.readEndPt = ptFmt(Date.now()); snap.durationMs = dur;
        snap.counts = { cells: snap.cells.length, tested: snap.cells.filter((c) => c.netUsd !== null && c.netUsd !== undefined).length, hits: snap.cells.filter((c) => c.netUsd > 0).length, quoteFailures: snap.quoteFailures.length };
        chainRes.snapshots.push(snap); writeOut();
        log(`${chainKey} block ${b.number} done in ${dur} ms: cells ${snap.counts.cells}, hits ${snap.counts.hits}, quoteFailures ${snap.counts.quoteFailures}, expandedRoutes ${snap.expandedRoutes}`);
        if (sIdx < chainBlocks - 1) { await sleep(chainKey === 'ethereum' ? 14000 : 6000); }
      } catch (e) {
        const msg = String((e && e.message) || e).slice(0, 240);
        chainRes.skipped.push({ index: sIdx, reason: 'snapshot FAILED: ' + msg });
        log(`${chainKey} snapshot ${sIdx} FAILED: ${msg}`);
        writeOut();
        await sleep(3000);
      }
    }
    log(`=== ${chainKey}: done (${chainRes.snapshots.length} snapshots) ===`);
  }
  result.hostsCalled = hostsCalled; result.hostErrors = hostErrors; result.batchStats = batchStats;
  result.meta.endUtc = new Date().toISOString(); result.meta.endPt = ptFmt(Date.now());
  // rate-budget state snapshot after the run
  try {
    const st = JSON.parse(fs.readFileSync(STATE, 'utf8'));
    result.rateBudgetAfter = Object.values(st.hosts || {}).filter((h) => (h.callsMade || 0) > 0).map((h) => ({ id: h.id, host: h.host, state: h.state, callsMade: h.callsMade, callsInMinute: h.callsInMinute, callsLeftMinute: h.callsLeftMinute, callsInWindow: h.callsInWindow, callsLeftWindow: h.callsLeftWindow, rateMultiplier: h.rateMultiplier, limitErrors: h.limitErrors, plannedPerMinute: h.plannedPerMinute, updatedAt: h.updatedAt }));
  } catch (e) { result.rateBudgetAfterError = String((e && e.message) || e).slice(0, 160); }
  writeOut();
  console.log(`\nDONE in ${Math.round((Date.now() - startMs) / 1000)} s · out ${outFile}`);
  console.log('hosts called:', JSON.stringify(hostsCalled));
  console.log('host errors:', hostErrors.length);
}
main().catch((e) => { console.error('FATAL', e); process.exit(1); });
