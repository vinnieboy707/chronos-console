// PURPOSE: Contractinfo module or file in chronos-console.
'use strict';
// Which contract is deployed at your address, read from the chain: v1 (ChronosFlashArb: Aave + routers) or v2
// (ChronosFlashArbV2: Aave or Balancer loans; routers, or direct swaps on pools/pairs of factories it allows). For v2 it
// also reads its Balancer vault and, for each venue factory, whether the contract allows it and the V2 fee it assumes.
// Read-only. The engine only builds calls the deployed contract accepts; anything unknown falls back to router legs.
const { ethers } = require('ethers');

const ABI = ['function version() view returns (string)', 'function VAULT() view returns (address)', 'function MORPHO() view returns (address)', 'function V4() view returns (address)', 'function allowedFactories(address) view returns (bool)', 'function v2FeeBps(address) view returns (uint16)', 'function v3Lookup(address) view returns (uint8)', 'function allowedCurvePools(address) view returns (bool)', 'function MAX_LEGS() view returns (uint8)', 'function maxLoan(address) view returns (uint256)', 'function balancerV3Vault() view returns (address)'];

// Assets whose per-asset loan cap (maxLoan) is read with the contract, so the scanner never sizes a route past it.
// WETH and USDC are the two V4's Deploy.s.sol caps (2 WETH, 5,000 USDC); the rest are the other Arbitrum assets a
// route borrows. A cap of 0 means the contract will not lend that asset at all. An asset not listed is not clamped
// here and is still refused by the shadow preflight's 'amount within maxLoan' check.
const CAP_ASSETS = [
  '0x82af49447d8a07e3bd95bd0d56f35241523fbab1', // WETH
  '0xaf88d065e77c8cc2239327c5edb3a432268e5831', // USDC
  '0xff970a61a04b1ca14834a43f5de4533ebddb5cc8', // USDC.e
  '0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9', // USDT0
  '0x2f2a2543b76a4166549f7aab2e75bef0aefc5b0f', // WBTC
  '0xda10009cbd5d07dd0cecc66161fc93d7c9000da1', // DAI
  '0x912ce59144191c1204e64559fe8253a0e49e6548', // ARB
];

/** → { kind: 1|2, vault: address|null, morpho: address|null, v4: address|null, factories: { lowercased factory: { allowed, v2FeeBps } } } */
/** → { kind: 1|2|3, … }. kind 3 is ChronosFlashArbV3: same allowlist reads, plus the V4 PoolManager it swaps on. */
async function read(provider, address, factories = [], blockTag = 'latest', curvePools = [], capAssets = CAP_ASSETS) {
  const c = new ethers.Contract(address, ABI, provider);
  let vault;
  try { vault = await c.VAULT({ blockTag }); } catch (_) { return { kind: 1, vault: null, factories: {} }; } // v1 has no VAULT()
  let morpho = null; try { const m = await c.MORPHO({ blockTag }); morpho = m === ethers.ZeroAddress ? null : m.toLowerCase(); } catch (_) { morpho = null; } // v2.2+
  let v4 = null; try { const m = await c.V4({ blockTag }); v4 = m === ethers.ZeroAddress ? null : m.toLowerCase(); } catch (_) { v4 = null; } // v2.3+
  let maxLegs = 4; try { maxLegs = Number(await c.MAX_LEGS({ blockTag })); } catch (_) { maxLegs = 4; } // v2.1+: 5
  // v3 answers version() with "3.x" and v4 with "4.x"; a v2 build has no such function, so an older contract stays kind 2.
  // V4 (chronos-arb-contracts src/ChronosFlashArbV4.sol) keeps V3's 7-field Leg tuple and enum order, so it is kind 3 here;
  // what changed is the router leg: in V4 Dex.UniV3Router (0) is SwapRouter02's 7-field call and the 8-field call with a
  // deadline (SwapRouter V1 and its forks) is Dex.UniV3RouterLegacy (6). routerSplit records that.
  let version = null; try { version = String(await c.version({ blockTag })); } catch (_) { version = null; }
  const major = version ? Number((/^(\d+)\./.exec(version) || [])[1]) : null;
  const out = { kind: kindFor(version), version, routerSplit: Number.isFinite(major) && major >= 4, vault: vault === ethers.ZeroAddress ? null : vault.toLowerCase(), morpho, v4, maxLegs, factories: {}, curvePools: {}, maxLoan: {} };
  // V4 4.2.0+: the Balancer V3 vault the owner set for Source.BalancerV3 (address(0) = that lender is off). Read only
  // from a build that has it, so an older contract's read costs no extra call.
  if (require('./lenders.cjs').perCallLenders(out)) {
    try { const b = await c.balancerV3Vault({ blockTag }); out.balancerV3Vault = b === ethers.ZeroAddress ? null : b.toLowerCase(); } catch (_) { out.balancerV3Vault = null; }
  }
  // per-asset loan caps (every contract since v1 has maxLoan); an unreadable cap is left out, never guessed
  await Promise.all([...new Set(capAssets.map((x) => x.toLowerCase()))].map(async (x) => {
    try { out.maxLoan[x] = BigInt(await c.maxLoan(x, { blockTag })); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* unknown: not clamped, preflight still checks */ }
  }));
  // Curve pools the owner allowed (v2.3+; an older contract has no allowedCurvePools: none allowed)
  await Promise.all([...new Set(curvePools.map((x) => x.toLowerCase()))].map(async (x) => {
    try { out.curvePools[x] = !!(await c.allowedCurvePools(x, { blockTag })); } catch (_) { out.curvePools[x] = false; }
  }));
  await Promise.all([...new Set(factories.map((f) => f.toLowerCase()))].map(async (f) => {
    try {
      const [allowed, fee] = await Promise.all([c.allowedFactories(f, { blockTag }), c.v2FeeBps(f, { blockTag })]);
      let lookup = null; try { lookup = Number(await c.v3Lookup(f, { blockTag })); } catch (_) { lookup = null; } // older builds have no lookup table
      out.factories[f] = { allowed: !!allowed, v2FeeBps: Number(fee), lookup };
    } catch (_) { out.factories[f] = { allowed: false, v2FeeBps: 0, lookup: null }; }
  }));
  return out;
}

/** kind from version(): no version() → 2 (ChronosFlashArbV2); 3.x and 4.x → 3 (same Leg tuple and enum order). */
function kindFor(version) { return version && /^[34]\./.test(version) ? 3 : 2; }

/** true for every contract that borrows from more than Aave and swaps pool-direct (v2, v3, v4). */
function flashKind(info) { return !!(info && (info.kind === 2 || info.kind === 3)); }

/** how the contract can trade on this market: a direct pool/pair leg when it allows the market's factory as that
 * kind (V3 factories with fee 0; CL factories — dromos/ramses — with fee 0 AND v3Lookup mode 1, so the leg's fee
 * field carries the tick spacing; V2 factories with their fee), a router leg when the venue has a router the
 * contract can call (routerUsable !== false; Camelot's swap takes a referrer argument, so it is pair-direct only),
 * else 'none'. CL legs prefer pool-direct: no router contract in the path. */
function legMode(info, m) {
  // A V4 pool is executable only from a v3-kind contract (ChronosFlashArbV3) that has THIS PoolManager in V4(): the
  // swap runs inside the manager's unlock and the contract implements unlockCallback. Nothing else can send it.
  if (m.kind === 'v4') {
    if (m.quoteOnly) return 'none'; // found from Initialize logs, quoted only: no contract has it, nothing can send it
    const pm = String(m.poolManager || m.address || '').toLowerCase();
    return info && info.kind === 3 && info.v4 && pm && info.v4 === pm ? 'pool' : 'none';
  }
  if (m.kind === 'curve') return info && (info.kind === 2 || info.kind === 3) && info.curvePools && info.curvePools[m.address] ? 'curve' : 'none'; // no router path for Curve
  if (!info || (info.kind !== 2 && info.kind !== 3) || !m.factory || !m.address) return m && m.router && m.routerUsable !== false ? 'router' : 'none';
  const f = info.factories[m.factory];
  const router = m.router && m.routerUsable !== false ? 'router' : 'none';
  if (!f || !f.allowed) return router;
  if (m.kind === 'v3' && f.v2FeeBps === 0) return 'pool';
  if ((m.kind === 'dromos' || m.kind === 'ramses') && f.v2FeeBps === 0 && f.lookup === 1) return 'pool';
  if (m.kind === 'v2' && f.v2FeeBps > 0) return 'pair';
  return router;
}

/** What is still missing before legMode() can return a mode for this market: the exact owner call. Null when the
 * adapter itself does not exist (no factory and no usable router) — then no owner call helps. */
function blocked(info, m, v2Fees = null) {
  if (!m || !info || legMode(info, m) !== 'none') return null; // nothing missing (or no contract read to compare against)
  const fee = v2Fees && Number.isFinite(v2Fees[m.venueId]) ? `, ${v2Fees[m.venueId]} bps` : ', its measured fee';
  if (m.kind === 'v4') {
    if (m.quoteOnly) return null; // quote-only V4 pool: no owner call makes it sendable
    const pm = String(m.poolManager || m.address || '').toLowerCase();
    if (!info || info.kind !== 3) return { call: 'chronos deploy', why: 'V4 legs need ChronosFlashArbV3: a v3-kind contract with unlockCallback' };
    if (!info.v4) return { call: 'chronos deploy', why: 'the deployed contract has V4() unset, so it cannot swap a V4 pool' };
    return { call: `chronos deploy against PoolManager ${pm}`, why: 'the deployed contract swaps a different V4 PoolManager' };
  }
  if (m.kind === 'curve') return m.address ? { call: `setCurvePool(${m.address}, true)`, why: 'Curve pool not allowlisted' } : null;
  if (m.kind === 'v2') return m.factory ? { call: `setFactory(${m.factory}, true${fee})`, why: 'pair factory not allowlisted (pool-direct swap)' } : (m.router && m.routerUsable !== false ? { call: `setRouter(${m.router}, true)`, why: 'router not allowlisted' } : null);
  if (m.factory) {
    const f = info.factories && info.factories[m.factory];
    const cl = m.kind === 'dromos' || m.kind === 'ramses'; // CL pools resolve by tick spacing (v3Lookup mode 1)
    if (!f || !f.allowed) return { call: `setFactory(${m.factory}, true, 0)${cl ? ` + setV3Lookup(${m.factory}, 1)` : ''}`, why: cl ? 'CL pool factory not allowlisted' : 'pool factory not allowlisted' };
    if (cl && f.lookup !== 1) return { call: `setV3Lookup(${m.factory}, 1)`, why: 'CL pools must resolve by tick spacing' };
    return m.router && m.routerUsable !== false ? { call: `setRouter(${m.router}, true)`, why: 'router not allowlisted' } : null;
  }
  return m.router && m.routerUsable !== false ? { call: `setRouter(${m.router}, true)`, why: 'router not allowlisted' } : null;
}

module.exports = { read, legMode, blocked, ABI, kindFor, flashKind, CAP_ASSETS };
