// PURPOSE: V4 probe module or file in chronos-console.
'use strict';
// Which Uniswap V4 pools are real on Arbitrum One right now, and what is each one's PoolKey?
// Method: read the PoolManager's own Swap logs (topic1 = poolId), then find the only
// (currency0, currency1, fee, tickSpacing, hooks) whose keccak256 hash equals that id. A hit is proof of the key,
// not a guess from a blog. Then read slot0 and liquidity for each from PoolManager storage. Read-only.
const { ethers } = require('../../../ingest/chronos-console/node_modules/ethers');

const RPC = process.env.VERIFY_RPC || 'https://arb1.arbitrum.io/rpc';
const provider = new ethers.JsonRpcProvider(RPC, 42161, { staticNetwork: ethers.Network.from(42161) });
const coder = ethers.AbiCoder.defaultAbiCoder();
const PM = '0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32';
const POOLS_SLOT = 6n;
const SWAP = ethers.id('Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)');
const AAVE = '0x794a61358D6845594F94dc1DB02A252b5b4814aD';
const NATIVE = '0x0000000000000000000000000000000000000000';

const v4PoolId = ({ currency0, currency1, fee, tickSpacing, hooks = NATIVE }) => {
  const [a, b] = currency0.toLowerCase() < currency1.toLowerCase() ? [currency0, currency1] : [currency1, currency0];
  return ethers.keccak256(coder.encode(['address', 'address', 'uint24', 'int24', 'address'], [a, b, fee, tickSpacing, hooks]));
};
const slotOf = (id, off = 0n) => ethers.keccak256(coder.encode(['bytes32', 'uint256'], [id, POOLS_SLOT + off]));
async function extsload(slot) { const r = await provider.call({ to: PM, data: '0x1e2eaeaf' + slot.slice(2) }); return r === '0x' ? null : BigInt('0x' + r.slice(2 + 64 - 64)); }
function dec(w) {
  return {
    sqrtP: w & ((1n << 160n) - 1n),
    tick: Number((w >> 160n) & 0xffffffn) - (Number((w >> 160n) & 0x800000n) ? 0x1000000 : 0),
    lpFee: Number((w >> 208n) & 0xffffffn),
  };
}

(async () => {
  const head = await provider.getBlockNumber();
  const from = head - 1500;
  const logs = await provider.getLogs({ address: PM, topics: [SWAP], fromBlock: from, toBlock: head });
  const counts = new Map();
  for (const l of logs) counts.set(l.topics[1], (counts.get(l.topics[1]) || 0) + 1);
  console.log(`V4 Swap logs in blocks ${from}..${head}: ${logs.length}, distinct pools ${counts.size}`);

  const list = await new ethers.Contract(AAVE, ['function getReservesList() view returns (address[])'], provider).getReservesList();
  const tokens = [...new Set([NATIVE, ...list.map((x) => x.toLowerCase())])];
  console.log(`token universe: ${tokens.length} (Aave reserves + native ETH)`);
  const fees = [100, 500, 3000, 10000];
  const spacing = [1, 10, 60, 200];
  const keys = new Map();
  for (let i = 0; i < tokens.length; i++) for (let j = i + 1; j < tokens.length; j++) for (const fee of fees) for (const ts of spacing) {
    const id = v4PoolId({ currency0: tokens[i], currency1: tokens[j], fee, tickSpacing: ts });
    if (counts.has(id)) keys.set(id, { currency0: tokens[i], currency1: tokens[j], fee, tickSpacing: ts });
  }
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 14);
  const found = [];
  for (const [id, n] of top) {
    const k = keys.get(id);
    const s0 = dec(await extsload(slotOf(id)));
    const liq = await extsload(slotOf(id, 3n));
    const px = s0.sqrtP > 0n ? (Number(s0.sqrtP) / 2 ** 96) ** 2 : 0;
    found.push({ id, swaps: n, key: k || null, sqrtP: s0.sqrtP.toString(), tick: s0.tick, lpFee: s0.lpFee, liquidity: (liq ?? 0n).toString(), priceRaw: px });
    console.log(`\npool ${id}`);
    console.log(`  swaps in window      ${n}`);
    console.log(`  PoolKey              ${k ? `${k.currency0} / ${k.currency1} fee=${k.fee} ts=${k.tickSpacing} hooks=0x0` : 'NO KEY MATCHED in the universe'}`);
    console.log(`  slot0                tick=${s0.tick} lpFee=${s0.lpFee} liquidity=${(liq ?? 0n).toString()}`);
  }
  const withLiq = found.filter((f) => f.key && BigInt(f.liquidity) > 0n);
  console.log(`\nmatched keys: ${found.filter((f) => f.key).length}/${found.length}; with non-zero liquidity: ${withLiq.length}`);
  console.log(JSON.stringify(withLiq.map((f) => ({ poolId: f.id, ...f.key, swaps: f.swaps, liquidity: f.liquidity })), null, 1));
})().catch((e) => { console.error('FAILED', e.shortMessage || e.message); process.exit(1); });
