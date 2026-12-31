// PURPOSE: Verify venues module or file in chronos-console.
'use strict';
// Read-only venue verification against public Arbitrum One. No key, no signing, no funding: eth_call and eth_getCode only.
// Prints each call and what came back, so the registry entry can quote a call that actually answered.
const { ethers } = require('../../../ingest/chronos-console/node_modules/ethers');

const RPC = process.env.VERIFY_RPC || 'https://arb1.arbitrum.io/rpc';
const provider = new ethers.JsonRpcProvider(RPC, 42161, { staticNetwork: ethers.Network.from(42161) });
const coder = ethers.AbiCoder.defaultAbiCoder();

const PM = '0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32';          // candidate Uniswap V4 PoolManager
const ALG_FACTORY = '0x1a3c9B1d2F0529D97f2afC5136Cc23e58f1FD35B'; // registry algebra_v1
const ALG_POOL = '0xB1026b8e7276e7AC75410F1fcbbe21796e8f7526';
const RAM_FACTORY = '0xd0019e86edB35E1fedaaB03aED5c3c60f115d28b'; // registry ramses_v3
const RAM_QUOTER = '0x00d4FeA3Dd90C4480992f9c7Ea13b8a6A8F7E124';
const RAM_POOLS = { 10: '0xaF4CD193243908589E4E586629d24c7DF1964146', 50: '0x3111cb840f7354885d9152971BC795c762E87038', 100: '0xA9e604D04b959b973E306103DD4C5312BF2c7f9E' };
const WETH = '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1';
const USDC = '0xaf88d065e77c8cC2239327C5EDb3A432268e5831';

const out = (k, v) => console.log(`${k.padEnd(46)} ${v}`);
const code = async (a) => { const c = await provider.getCode(a); return c === '0x' ? '0x (NO CODE)' : `${(c.length - 2) / 2} bytes`; };
const call = async (to, sig, args = [], abi = [sig]) => {
  const i = new ethers.Interface(abi);
  const name = sig.match(/function\s+(\w+)/)[1];
  const data = i.encodeFunctionData(name, args);
  try {
    const r = await provider.call({ to, data });
    return { ok: true, raw: r, dec: i.decodeFunctionResult(name, r) };
  } catch (e) { return { ok: false, err: String(e.shortMessage || e.message).slice(0, 90) }; }
};

// ---- Uniswap V4: pool id = keccak256(abi.encode(currency0, currency1, fee, tickSpacing, hooks)) ----
// currencies sorted by address (native ETH is address(0), so it is always currency0 against a token)
const POOLS_SLOT = 6n; // StateLibrary.POOLS_SLOT: mapping(PoolId => Pool.State) pools lives at slot 6
function v4PoolId({ currency0, currency1, fee, tickSpacing, hooks = ethers.ZeroAddress }) {
  const [a, b] = currency0.toLowerCase() < currency1.toLowerCase() ? [currency0, currency1] : [currency1, currency0];
  return ethers.keccak256(coder.encode(['address', 'address', 'uint24', 'int24', 'address'], [a, b, fee, tickSpacing, hooks]));
}
const v4Slot = (poolId, offset = 0n) => ethers.keccak256(coder.encode(['bytes32', 'uint256'], [poolId, POOLS_SLOT + offset]));
function decodeSlot0(word) {
  const w = BigInt(word);
  const sqrtPriceX96 = w & ((1n << 160n) - 1n);
  let tick = Number((w >> 160n) & 0xffffffn); if (tick >= 0x800000) tick -= 0x1000000;
  return { sqrtPriceX96, tick, protocolFee: Number((w >> 184n) & 0xffffffn), lpFee: Number((w >> 208n) & 0xffffffn) };
}

(async () => {
  const t0 = Date.now();
  const block = await provider.getBlockNumber();
  out('block', block);

  console.log('\n=== 1. Uniswap V4 PoolManager ===');
  out('getCode(PoolManager)', await code(PM));
  for (const [name, sig] of [['owner()', 'function owner() view returns (address)'], ['protocolFeeController()', 'function protocolFeeController() view returns (address)']]) {
    const r = await call(PM, sig);
    out(name, r.ok ? r.dec[0] : 'reverts (' + r.err + ')');
  }
  // the proof that matters: slot0 of a real WETH/USDC pool must answer with a price that matches ETH's
  const ethUsd = 1900; // rough; only used to show the decoded price is in the right place, never as data
  for (const [fee, ts, label] of [[100, 1, '0.01%'], [500, 10, '0.05%'], [3000, 60, '0.30%'], [10000, 200, '1%']]) {
    const id = v4PoolId({ currency0: ethers.ZeroAddress, currency1: USDC, fee, tickSpacing: ts });
    const r = await call(PM, 'function extsload(bytes32 slot) view returns (bytes32)', [v4Slot(id)]);
    if (!r.ok) { out(`pool ${label} (ETH/USDC) slot0`, 'extsload failed: ' + r.err); continue; }
    const s = decodeSlot0(r.dec[0]);
    const price = s.sqrtPriceX96 > 0n ? (Number(s.sqrtPriceX96) / 2 ** 96) ** 2 * 1e12 : 0; // USDC(6dp)/ETH(18dp) -> USD per ETH
    const liqR = await call(PM, 'function extsload(bytes32 slot) view returns (bytes32)', [v4Slot(id, 3n)]);
    const liq = liqR.ok ? BigInt(liqR.dec[0]) : 0n;
    out(`pool ${label} id`, id);
    out(`  slot0`, `sqrtP=${s.sqrtPriceX96} tick=${s.tick} protocolFee=${s.protocolFee} lpFee=${s.lpFee}`);
    out(`  implied USD/ETH`, price ? `$${price.toFixed(2)} (oracle ~$${ethUsd})` : 'no price stored');
    out(`  liquidity (slot+3)`, liq.toString());
  }

  console.log('\n=== 2. Algebra (algebra_v1) ===');
  out('getCode(factory)', await code(ALG_FACTORY));
  out('getCode(pool)', await code(ALG_POOL));
  const pb = await call(ALG_FACTORY, 'function poolByPair(address,address) view returns (address)', [WETH, USDC]);
  out('factory.poolByPair(WETH,USDC)', pb.ok ? pb.dec[0] : 'reverts: ' + pb.err);
  const gs = await call(ALG_POOL, 'function globalState() view returns (uint160,int24,uint16,uint16,uint16,uint8,uint8,bool)', []);
  out('pool.globalState()', gs.ok ? `sqrtP=${gs.dec[0]} tick=${gs.dec[1]} fee=${gs.dec[2]} communityFee=${gs.dec[5]}/${gs.dec[6]}` : 'reverts: ' + gs.err);
  if (gs.ok && BigInt(gs.dec[0]) > 0n) out('  implied USD/ETH', '$' + ((Number(BigInt(gs.dec[0])) / 2 ** 96) ** 2).toFixed(2));
  const al = await call(ALG_POOL, 'function liquidity() view returns (uint128)', []);
  out('pool.liquidity()', al.ok ? al.dec[0].toString() : 'reverts: ' + al.err);
  const at0 = await call(ALG_POOL, 'function token0() view returns (address)', []);
  out('pool.token0()', at0.ok ? at0.dec[0] : 'reverts (expected on this Algebra version): ' + at0.err);

  console.log('\n=== 3. Ramses V3 ===');
  out('getCode(factory)', await code(RAM_FACTORY));
  out('getCode(quoter)', await code(RAM_QUOTER));
  for (const ts of [10, 50, 100]) {
    const g = await call(RAM_FACTORY, 'function getPool(address,address,int24) view returns (address)', [WETH, USDC, ts]);
    out(`factory.getPool(ts=${ts})`, g.ok ? g.dec[0] : 'reverts: ' + g.err);
    const l = await call(RAM_POOLS[ts], 'function liquidity() view returns (uint128)', []);
    out(`  pool liquidity`, l.ok ? l.dec[0].toString() : 'reverts: ' + l.err);
    // a $10 WETH -> USDC quote through the official quoter
    const q = await call(RAM_QUOTER, 'function quoteExactInputSingle((address,address,uint256,int24,uint160)) returns (uint256,uint160,uint32,uint256)', [[WETH, USDC, 10n ** 16n, ts, 0]]);
    out(`  quoter($10 WETH -> USDC)`, q.ok ? `${q.dec[0].toString()} (${(Number(q.dec[0]) / 1e6).toFixed(4)} USDC)` : 'reverts: ' + q.err);
  }
  out('elapsed', Date.now() - t0 + ' ms');
})().catch((e) => { console.error('FAILED', e.shortMessage || e.message); process.exit(1); });
