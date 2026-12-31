// PURPOSE: V4 quoter probe module or file in chronos-console.
'use strict';
// Two questions, answered on chain and nothing else:
//  1. which of the published Arbitrum V4 quoters actually answers for a pool this registry lists, and what does
//     StateView (the official read lens) say the pool's liquidity is?
//  2. why did liquidity read zero at keccak256(abi.encode(poolId, 6)) + 3 while the manager's own Swap log said 3.4e19?
// Read-only: eth_call and eth_getLogs on public Arbitrum One, no key, nothing signed.
const { ethers } = require('../../../ingest/chronos-console/node_modules/ethers');

const RPC = process.env.VERIFY_RPC || 'https://arb1.arbitrum.io/rpc';
const provider = new ethers.JsonRpcProvider(RPC, 42161, { staticNetwork: ethers.Network.from(42161) });
const coder = ethers.AbiCoder.defaultAbiCoder();
const PM = '0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32';
// published candidates, from developers.uniswap.org/docs/protocols/v4/deployments (+ the msgSender PR for the last one)
const QUOTERS = {
  'deployments.json Quoter': '0x8928074CA1b241D8Ec02815881c1Af11E8bC5219',
  'docs mirror V4Quoter': '0x3972c00f7ed4885e145823eb7c655375d275a1c5',
  'msgSender V4Quoter (PR 172)': '0x5C834B6CAC4173bfE288c5722A38e04B9E366e30',
};
const STATE_VIEW = '0x76Fd297e2D437cd7f76d50F01AfE6160f86e9990';
const ETH = '0x0000000000000000000000000000000000000000';
const USDC = '0xaf88d065e77c8cC2239327C5EDb3A432268e5831';
const POOL = { id: '0x864abca0a6202dba5b8868772308da953ff125b0f95015adbf89aaf579e903a8', fee: 500, ts: 10 };

const out = (k, v) => console.log(`${k.padEnd(52)} ${v}`);
const code = async (a) => { const c = await provider.getCode(a); return c === '0x' ? 'NO CODE' : `${(c.length - 2) / 2} bytes`; };
async function call(to, sig, args = []) {
  const i = new ethers.Interface([sig]);
  try { const r = await provider.call({ to, data: i.encodeFunctionData(sig.match(/function\s+(\w+)/)[1], args) }); return { ok: true, dec: i.decodeFunctionResult(sig.match(/function\s+(\w+)/)[1], r) }; }
  catch (e) { return { ok: false, err: String(e.shortMessage || e.message).replace(/https?:\S+/g, '').slice(0, 80) }; }
}
const raw = (slot) => provider.getStorage(PM, '0x' + BigInt(slot).toString(16).padStart(64, '0'));
const slotA = (n) => BigInt(ethers.keccak256(coder.encode(['bytes32', 'uint256'], [POOL.id, BigInt(n)]))); // keccak(id, n)
const slot9 = BigInt(ethers.keccak256(coder.encode(['bytes32', 'uint256'], [POOL.id, 6n + 3n])));          // keccak(id, 9)

(async () => {
  const head = await provider.getBlockNumber();
  out('block', head);

  console.log('\n=== 1. the pool, from its own Swap log ===');
  const SWAP = ethers.id('Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)');
  const logs = await provider.getLogs({ address: PM, topics: [SWAP, POOL.id], fromBlock: head - 3000, toBlock: head });
  out('Swap logs for this pool (3,000 blocks)', logs.length);
  let eventLiq = null, eventBlock = null;
  if (logs.length) {
    const l = logs[logs.length - 1];
    const d = coder.decode(['int128', 'int128', 'uint160', 'uint128', 'int24', 'uint24'], l.data);
    eventLiq = d[3]; eventBlock = l.blockNumber;
    out('liquidity reported after that swap', `${eventLiq} (block ${eventBlock}, tick ${d[4]})`);
  }

  console.log('\n=== 2. where does liquidity actually live? ===');
  const atBase3 = await raw(slotA(6) + 3n);   // keccak(id,6) + 3   <- what the console read
  const atSlot9 = await raw(slot9);            // keccak(id, 9)      <- PoolId.liquiditySlot()
  out('keccak(id,6)+3 (raw storage)', `${BigInt(atBase3)}`);
  out('keccak(id,9) (raw storage)', `${BigInt(atSlot9)}`);
  if (eventLiq !== null) {
    out('  matches the Swap log?', `+3 ${BigInt(atBase3) === eventLiq ? 'YES' : 'no'} · keccak(id,9) ${BigInt(atSlot9) === eventLiq ? 'YES' : 'no'}`);
  }

  console.log('\n=== 3. the official lens (StateView) ===');
  out('getCode(StateView)', await code(STATE_VIEW));
  const s0 = await call(STATE_VIEW, 'function getSlot0(bytes32) view returns (uint160,int24,uint24,uint24)', [POOL.id]);
  if (s0.ok) {
    const [sqrtP, tick, proto, lp] = s0.dec;
    out('StateView.getSlot0', `sqrtP=${sqrtP} tick=${tick} protocolFee=${proto} lpFee=${lp}`);
    out('  implied USD/ETH', '$' + ((Number(sqrtP) / 2 ** 96) ** 2 * 1e12).toFixed(2));
  } else out('StateView.getSlot0', 'reverts: ' + s0.err);
  const liq = await call(STATE_VIEW, 'function getLiquidity(bytes32) view returns (uint128)', [POOL.id]);
  out('StateView.getLiquidity', liq.ok ? `${liq.dec[0]}` : 'reverts: ' + liq.err);
  if (liq.ok && eventLiq !== null) out('  agrees with the Swap log?', BigInt(liq.dec[0]) === eventLiq ? 'YES' : `no (${liq.dec[0]} vs ${eventLiq})`);

  console.log('\n=== 4. which quoter answers ===');
  const KEY = [ETH, USDC, POOL.fee, POOL.ts, '0x0000000000000000000000000000000000000000'];
  const QSIG = 'function quoteExactInputSingle((address,address,uint24,int24,address),bool,uint128,uint160) returns (uint256,uint256)';
  for (const [label, addr] of Object.entries(QUOTERS)) {
    out(`${label} ${addr.slice(0, 10)}…`, await code(addr));
    const q = await call(addr, QSIG, [KEY, true, 10n ** 15n, 4295128740n]); // v4 rejects a zero limit: MIN_SQRT_PRICE+1
    out('  0.001 ETH -> USDC', q.ok ? `${q.dec[0]} raw ($${(Number(q.dec[0]) / 1e6).toFixed(4)}) gas=${q.dec[1]}` : 'reverts: ' + q.err);
  }

  console.log('\n=== 5. a price curve, which is the depth ===');
  const q1 = QUOTERS['deployments.json Quoter'];
  for (const eth of ['0.001', '0.01', '0.1', '1', '5', '10']) {
    const amt = ethers.parseEther(eth);
    const q = await call(q1, QSIG, [KEY, true, amt, 4295128740n]);
    if (!q.ok) { out(`${eth} ETH`, 'reverts: ' + q.err); continue; }
    const usdc = Number(q.dec[0]) / 1e6;
    out(`${eth.padStart(6)} ETH -> USDC`, `${usdc.toFixed(4)}  ($${(usdc / Number(eth)).toFixed(2)}/ETH)`);
  }
})().catch((e) => { console.error('FAILED', e.shortMessage || e.message); process.exit(1); });
