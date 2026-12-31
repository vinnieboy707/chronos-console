// PURPOSE: V3real module or file in chronos-console.
'use strict';
// Real counterparts (chronos verify-real) of the contract v3 3.3.0 and FlashLiquidatorV2 stand-ins in
// test/mocks/V33Mocks.sol. Read-only: eth_call, eth_getCode, eth_getStorageAt and eth_getLogs; nothing is signed or sent.
//
//  curve-crypto-real   MockCurveCryptoPool ↔ real Curve crypto pools on Arbitrum One. Each Twocrypto-NG / Tricrypto-NG
//                      factory (addresses from Curve's deployment list, docs.curve.finance/developer/deployments, read
//                      2026-12-15 by cell C2; checked here on chain, never assumed) must have code and list a pool
//                      (pool_count / pool_list). That pool must answer coins(uint256) for coins 0 and 1, quote
//                      get_dy(uint256,uint256,uint256) above zero, and REFUSE the stable pools' get_dy(int128,…): the
//                      uint256 index family is what the CurveCryptoPool leg calls (exchange(uint256,uint256,uint256,uint256)).
//  v4-pools-real       MockV4SwapManager ↔ the real Uniswap V4 PoolManager (venues.json uniswap_v4.poolManager). A real
//                      pool key from the manager's own Initialize log must hash to its PoolId (keccak256(abi.encode(key)))
//                      and extsload of keccak256(id, 6) must hold a non-zero sqrtPrice: the two facts _swapV4 relies on to
//                      refuse a key that is not a pool (BadPool). Also counts how many recent pools carry a hook.
//  liquidator-v2-real  MockLiqPool, MockAaveOracle, MockSwapRouter02, MockLyingAave ↔ the real Aave V3 Pool, its oracle
//                      and Uniswap SwapRouter02 on Arbitrum One: the pool's implementation has flashLoanSimple and
//                      liquidationCall and its flash premium is at most 1 %; the oracle prices USDC and WETH (8-decimal
//                      base); the router has exactInput((bytes,address,uint256,uint256)) and multicall(uint256,bytes[]).
//                      The real pool calls back once, with the loan it was asked for and its caller as initiator; the
//                      lying stand-in exists to prove the contracts refuse anything else.
//  legacy-router-real  MockRouterV1 ↔ the executable Uniswap-V3-style routers in venues.json: each has the 8-field
//                      exactInputSingle (with a deadline) that contract v3 sends for Dex 0 and Dex 6.
const { ethers } = require('ethers');

const CURVE_CRYPTO_FACTORIES = {
  arbitrum: [
    { id: 'twocrypto-ng', address: '0x98EE851a00abeE0d95D08cF4CA2BdCE32aeaAF7F' },
    { id: 'tricrypto-ng', address: '0xbC0797015fcFc47d9C1856639CaE50D0e69FbEE8' },
  ],
};
const ARB_USDC = '0xaf88d065e77c8cC2239327C5EDb3A432268e5831';
// IPoolManager.Initialize (Uniswap v4-core src/interfaces/IPoolManager.sol)
const V4_INITIALIZE = 'event Initialize(bytes32 indexed id, address indexed currency0, address indexed currency1, uint24 fee, int24 tickSpacing, address hooks, uint160 sqrtPriceX96, int24 tick)';
const POOLS_SLOT = 6n; // StateLibrary.POOLS_SLOT, the same constant the contract uses
// EIP-1967 implementation slot: bytes32(uint256(keccak256('eip1967.proxy.implementation')) - 1), computed from its
// definition (0x360894a1…382bbc) so no 32-byte hex literal sits in a code file (R1's key-shaped-string scan)
const IMPL_SLOT = ethers.toBeHex(BigInt(ethers.id('eip1967.proxy.implementation')) - 1n, 32);

const IF = new ethers.Interface([
  'function pool_count() view returns (uint256)', 'function pool_list(uint256) view returns (address)',
  'function coins(uint256) view returns (address)', 'function decimals() view returns (uint8)',
  'function get_dy(uint256,uint256,uint256) view returns (uint256)',
  'function extsload(bytes32) view returns (bytes32)', V4_INITIALIZE,
  'function FLASHLOAN_PREMIUM_TOTAL() view returns (uint128)', 'function ADDRESSES_PROVIDER() view returns (address)',
  'function getPriceOracle() view returns (address)', 'function getAssetPrice(address) view returns (uint256)',
  'function BASE_CURRENCY_UNIT() view returns (uint256)',
]);
const STABLE_GET_DY = new ethers.Interface(['function get_dy(int128,int128,uint256) view returns (uint256)']);
const sel = (sig) => ethers.id(sig).slice(2, 10);

const call = async (p, to, fn, args = [], iface = IF) => iface.decodeFunctionResult(fn, await p.call({ to, data: iface.encodeFunctionData(fn, args) }));

/** the PoolId of a pool key: keccak256(abi.encode(currency0, currency1, fee, tickSpacing, hooks)) */
function poolIdOf(key) {
  return ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(['address', 'address', 'uint24', 'int24', 'address'], [key.currency0, key.currency1, key.fee, key.tickSpacing, key.hooks]));
}
/** the PoolManager storage slot holding a pool's slot0 */
const slot0Of = (id) => ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(['bytes32', 'uint256'], [id, POOLS_SLOT]));

/** a pool key from an Initialize log, with the id it was emitted under */
function keyFromLog(log) {
  let e = null; try { e = IF.parseLog(log); } catch (_) { e = null; }
  if (!e || e.name !== 'Initialize') return null;
  return { id: e.args.id, key: { currency0: e.args.currency0, currency1: e.args.currency1, fee: Number(e.args.fee), tickSpacing: Number(e.args.tickSpacing), hooks: e.args.hooks } };
}

/** the Uniswap V4 PoolManager this console trades (venues.json), never a guess */
function v4Manager() {
  const v = require('../venues.json').venues.find((x) => x.kind === 'v4' && x.poolManager);
  if (!v) throw new Error('venues.json names no Uniswap V4 PoolManager');
  return ethers.getAddress(v.poolManager);
}

/** → { ok, rows, why } for every listed Curve crypto factory on this chain */
async function curveCryptoCheck(provider, factories) {
  const rows = [];
  for (const f of factories) {
    if ((await provider.getCode(f.address)) === '0x') return { ok: false, rows, why: `${f.id} factory ${f.address} has no code: Curve's deployment list may have moved. Fix: update Chronos (do not allowlist crypto pools until this passes)` };
    let n, pool;
    try { n = (await call(provider, f.address, 'pool_count'))[0]; pool = n > 0n ? (await call(provider, f.address, 'pool_list', [0n]))[0] : null; } catch (e) { return { ok: false, rows, why: `${f.id} factory did not answer pool_count/pool_list (${String(e.shortMessage || e.message).slice(0, 60)}). Fix: update Chronos` }; }
    if (!pool) return { ok: false, rows, why: `${f.id} factory lists no pool` };
    const [c0, c1] = [(await call(provider, pool, 'coins', [0n]))[0], (await call(provider, pool, 'coins', [1n]))[0]];
    if (c0 === ethers.ZeroAddress || c1 === ethers.ZeroAddress || c0.toLowerCase() === c1.toLowerCase()) return { ok: false, rows, why: `${f.id} pool ${pool}: coins(0)/coins(1) are not two tokens` };
    const dec = Number((await call(provider, c0, 'decimals'))[0]);
    const dx = 10n ** BigInt(Math.max(0, dec - 3)); // a thousandth of one coin: small enough for any listed pool
    const dy = (await call(provider, pool, 'get_dy', [0n, 1n, dx]))[0];
    if (dy <= 0n) return { ok: false, rows, why: `${f.id} pool ${pool}: get_dy(uint256,…) quoted 0` };
    let stableAnswers = true;
    try { await call(provider, pool, 'get_dy', [0n, 1n, dx], STABLE_GET_DY); } catch (_) { stableAnswers = false; }
    if (stableAnswers) return { ok: false, rows, why: `${f.id} pool ${pool} also answers the int128 (stable) signature: the crypto leg type would not be needed. Fix: report it; do not allowlist crypto pools until this is understood` };
    rows.push(`${f.id}: ${n} pools · pool ${pool.slice(0, 10)}… coins ${c0.slice(0, 8)}…/${c1.slice(0, 8)}… · get_dy(uint256) ${dy} · int128 signature refused`);
  }
  return { ok: true, rows };
}

/**
 * → { ok, skip, detail }: the newest pool initialised on this manager within the last windows×span blocks. Calls:
 * one eth_blockNumber, at most `windows` eth_getLogs and one extsload.
 */
async function v4PoolCheck(provider, manager, { windows = 6, span = 10000 } = {}) {
  if ((await provider.getCode(manager)) === '0x') return { ok: false, detail: `PoolManager ${manager} has no code. Fix: update Chronos` };
  const topic = IF.getEvent('Initialize').topicHash;
  const head = Number(await provider.send('eth_blockNumber', [])); // asked directly: ethers caches getBlockNumber briefly
  let logs = []; let from = head;
  for (let i = 0; i < windows && !logs.length && from > 0; i++) {
    const lo = Math.max(0, from - span + 1);
    logs = await provider.getLogs({ address: manager, topics: [topic], fromBlock: lo, toBlock: from });
    from = lo - 1;
  }
  if (!logs.length) return { skip: true, detail: `no V4 pool was initialised in the last ${windows * span} blocks: not run (try again later)` };
  const hooked = logs.filter((l) => { const k = keyFromLog(l); return k && k.key.hooks !== ethers.ZeroAddress; }).length;
  const k = keyFromLog(logs[logs.length - 1]);
  if (!k || poolIdOf(k.key).toLowerCase() !== String(k.id).toLowerCase()) return { ok: false, detail: `a real pool key does not hash to its PoolId (${k ? k.id : 'no key'}): the contract's pool-existence check would refuse every pool. Fix: do not deploy v3; report it` };
  const s0 = BigInt((await call(provider, manager, 'extsload', [slot0Of(k.id)]))[0]);
  if ((s0 & ((1n << 160n) - 1n)) === 0n) return { ok: false, detail: `extsload(slot0) of real pool ${k.id.slice(0, 12)}… is zero: POOLS_SLOT 6 does not hold for this manager. Fix: do not deploy v3; report it` };
  return { ok: true, detail: `pool ${k.id.slice(0, 12)}… (fee ${k.key.fee}${k.key.fee & 0x800000 ? ' dynamic' : ''}, hook ${k.key.hooks === ethers.ZeroAddress ? 'none' : k.key.hooks.slice(0, 10) + '…'}) hashes to its id and has a price via extsload · ${hooked}/${logs.length} recent pools carry a hook (allowed only by setHook)` };
}

/** → { ok, rows, why }: the real Aave V3 pool, its oracle and SwapRouter02 have what FlashLiquidatorV2 calls */
async function liquidatorCheck(provider, { pool, router, assets }) {
  const rows = [];
  if ((await provider.getCode(pool)) === '0x') return { ok: false, rows, why: `Aave V3 pool ${pool} has no code. Fix: update Chronos` };
  const impl = ethers.getAddress('0x' + (await provider.getStorage(pool, IMPL_SLOT)).slice(-40));
  const code = (await provider.getCode(impl)).toLowerCase();
  for (const s of ['flashLoanSimple(address,address,uint256,bytes,uint16)', 'liquidationCall(address,address,address,uint256,bool)']) {
    if (!code.includes(sel(s))) return { ok: false, rows, why: `the Aave pool implementation ${impl} has no ${s}: the liquidator's lender or liquidation call would revert. Fix: do not build on FlashLiquidatorV2 until this is understood` };
  }
  const premium = BigInt((await call(provider, pool, 'FLASHLOAN_PREMIUM_TOTAL'))[0]);
  if (premium > 100n) return { ok: false, rows, why: `Aave flash premium ${premium} bps is above 1 %: the liquidator's repayment maths assume a small premium. Fix: re-measure before use` };
  rows.push(`Aave pool impl ${impl.slice(0, 10)}… has flashLoanSimple and liquidationCall · premium ${premium} bps`);
  const oracle = (await call(provider, (await call(provider, pool, 'ADDRESSES_PROVIDER'))[0], 'getPriceOracle'))[0];
  const unit = BigInt((await call(provider, oracle, 'BASE_CURRENCY_UNIT'))[0]);
  if (unit !== 100000000n) return { ok: false, rows, why: `the Aave oracle ${oracle} base unit is ${unit}, not 1e8. Fix: re-check FlashLiquidatorV2.oracleFloor before use` };
  for (const a of assets) {
    const price = BigInt((await call(provider, oracle, 'getAssetPrice', [a]))[0]);
    if (price === 0n) return { ok: false, rows, why: `the Aave oracle prices ${a} at 0: the liquidator's oracle bound would refuse it (BadPrice)` };
    rows.push(`oracle ${a.slice(0, 8)}… ${price}`);
  }
  const rcode = (await provider.getCode(router)).toLowerCase();
  for (const s of ['exactInput((bytes,address,uint256,uint256))', 'multicall(uint256,bytes[])']) {
    if (!rcode.includes(sel(s))) return { ok: false, rows, why: `SwapRouter02 ${router} has no ${s}: the liquidator's swap would revert. Fix: update Chronos` };
  }
  rows.push(`SwapRouter02 ${router.slice(0, 10)}… has exactInput and multicall(deadline)`);
  return { ok: true, rows };
}

/**
 * → { ok, rows, why }: every executable Uniswap-V3-style router in venues.json has the 8-field exactInputSingle (with a
 * deadline) that contract v3 sends for Dex 0 and Dex 6 (UniV3RouterLegacy). MockRouterV1 stands in for these.
 */
async function legacyRouterCheck(provider, venues = require('../venues.json').venues) {
  const want = sel('exactInputSingle((address,address,uint24,address,uint256,uint256,uint256,uint160))');
  const routers = venues.filter((v) => v.kind === 'v3' && v.router && v.routerUsable !== false && v.executable !== false);
  if (!routers.length) return { ok: false, rows: [], why: 'venues.json lists no executable V3 router to check' };
  const rows = [];
  for (const v of routers) {
    const code = (await provider.getCode(v.router)).toLowerCase();
    if (!code.includes(want)) return { ok: false, rows, why: `${v.id} router ${v.router} has no 8-field exactInputSingle: a Dex 0 or Dex 6 leg to it would revert. Fix: mark it routerUsable false in venues.json` };
    rows.push(`${v.id} ${v.router.slice(0, 10)}… answers the 8-field call`);
  }
  return { ok: true, rows };
}

module.exports = { legacyRouterCheck, CURVE_CRYPTO_FACTORIES, ARB_USDC, V4_INITIALIZE, POOLS_SLOT, IMPL_SLOT, IF, poolIdOf, slot0Of, keyFromLog, v4Manager, curveCryptoCheck, v4PoolCheck, liquidatorCheck };
