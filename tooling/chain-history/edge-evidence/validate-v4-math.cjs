// PURPOSE: Validate v4 math module or file in chronos-console.
'use strict';
// Is the quote math right? Take consecutive Swap events from one V4 pool on Arbitrum One: the first gives the state
// before the second (price and liquidity after swap i are the state swap i+1 starts from, as long as no liquidity
// event sits between them). Quote swap i+1's input from that state and compare with what the chain actually paid.
// Read-only: eth_getLogs + eth_call, no key.
const path = require('path');
const { ethers } = require('../../../ingest/chronos-console/node_modules/ethers');
const V4 = require(path.join(__dirname, '../../../ingest/chronos-console/lib/v4.cjs'));

const RPC = process.env.VERIFY_RPC || 'https://arb1.arbitrum.io/rpc';
const provider = new ethers.JsonRpcProvider(RPC, 42161, { staticNetwork: ethers.Network.from(42161) });
const coder = ethers.AbiCoder.defaultAbiCoder();
const PM = '0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32';
const STATE_VIEW = '0x76Fd297e2D437cd7f76d50F01AfE6160f86e9990';
const SWAP = ethers.id('Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)');
const POOLS = {
  'ETH/USDC 0.05%': '0x864abca0a6202dba5b8868772308da953ff125b0f95015adbf89aaf579e903a8',
  'WETH/USDC 0.05%': '0xfc7b3ad139daaf1e9c3637ed921c154d1b04286f8a82b805a6c352da57028653',
  'ETH/USDT0 0.05%': '0xe88bba0ec2fc9091d68344b32b504abcc59f0aa9e1ae2ef048b69bc7ec3f4df8',
};

(async () => {
  const head = await provider.getBlockNumber();
  console.log(`block ${head}\n`);
  for (const [name, id] of Object.entries(POOLS)) {
    const logs = await provider.getLogs({ address: PM, topics: [SWAP, id], fromBlock: head - 6000, toBlock: head });
    const swaps = logs.map((l) => {
      const [a0, a1, sqrtP, liq, tick, fee] = coder.decode(['int128', 'int128', 'uint160', 'uint128', 'int24', 'uint24'], l.data);
      return { block: l.blockNumber, a0, a1, sqrtP, liq, tick, fee };
    });
    console.log(`${name}: ${swaps.length} swaps in 6,000 blocks`);
    let checked = 0, exact = 0, worst = 0;
    for (let i = 0; i + 1 < swaps.length; i++) {
      const pre = swaps[i], now = swaps[i + 1];
      if (pre.liq !== now.liq) continue;                    // liquidity changed between them: not one range
      if (now.a0 === 0n || now.a1 === 0n) continue;         // exact-output swaps have both sides set
      const zeroForOne = now.a0 > 0n;                       // the pool received token0
      const amountIn = zeroForOne ? now.a0 : now.a1;
      const paid = zeroForOne ? -now.a1 : -now.a0;
      const q = V4.quoteExactIn({ amountIn, sqrtPriceX96: pre.sqrtP, liquidity: now.liq, lpFeePips: now.fee, zeroForOne });
      if (!q) continue;
      checked++;
      const err = Number(q.amountOut - paid) / Number(paid);
      if (err === 0) exact++; else worst = Math.max(worst, Math.abs(err));
    }
    console.log(`  quoted ${checked} consecutive swaps · exact ${exact} · worst relative error ${(worst * 100).toFixed(6)}%`);
  }

  console.log('\nliquidity slot, three ways:');
  for (const [name, id] of Object.entries(POOLS)) {
    const [r0, rl] = await Promise.all([
      provider.call({ to: PM, data: V4.EXTSLOAD + V4.slotOf(id).slice(2) }),
      provider.call({ to: PM, data: V4.EXTSLOAD + V4.slotOf(id, V4.LIQUIDITY_OFFSET).slice(2) }),
    ]);
    const s0 = V4.decodeSlot0(r0); const mine = V4.decodeLiquidity(rl);
    const i = new ethers.Interface(['function getLiquidity(bytes32) view returns (uint128)', 'function getSlot0(bytes32) view returns (uint160,int24,uint24,uint24)']);
    const sv = await provider.call({ to: STATE_VIEW, data: i.encodeFunctionData('getLiquidity', [id]) });
    const svL = BigInt('0x' + sv.slice(2));
    const sv0 = await provider.call({ to: STATE_VIEW, data: i.encodeFunctionData('getSlot0', [id]) });
    const svS = i.decodeFunctionResult('getSlot0', sv0);
    const wrong = BigInt(ethers.keccak256(coder.encode(['bytes32', 'uint256'], [id, 9])));
    const wrongWord = await provider.getStorage(PM, '0x' + wrong.toString(16).padStart(64, '0'));
    console.log(`  ${name.padEnd(18)} mine ${mine} · StateView ${svL} · ${mine === svL ? 'AGREE' : 'DISAGREE'} · keccak(id,9) ${BigInt(wrongWord)} · sqrtP ${s0.sqrtPriceX96 === BigInt(svS[0]) ? 'agrees' : 'differs'} · lpFee ${s0.lpFee}/${svS[3]}`);
  }
})().catch((e) => { console.error('FAILED', e.shortMessage || e.message); process.exit(1); });
