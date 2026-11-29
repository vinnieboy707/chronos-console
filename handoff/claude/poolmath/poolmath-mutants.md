# Cell L — planted bugs for lib/poolmath.cjs (test/mutate.cjs format)

Paste these lines into the `M` array of `test/mutate.cjs`. Each one is
`[file, exact text, replacement, what goes wrong, [tests that must catch it]]`.
The VP's run of `node test/mutate.cjs .` must report every one as KILLED. The result of
cell L's own run by hand is in the table below (see "Verified").

```js
 ['lib/poolmath.cjs',"roundUp ? divRoundingUp(mulDivRoundingUp(numerator1, numerator2, b), a) : mulDiv(numerator1, numerator2, b) / a;","roundUp ? mulDiv(numerator1, numerator2, b) / a : mulDiv(numerator1, numerator2, b) / a;",'token0 amount in rounded down instead of up (pool math in your favour)',['test/poolmath.test.cjs']],
 ['lib/poolmath.cjs',"return roundUp ? mulDivRoundingUp(liquidity, b - a, Q96) : mulDiv(liquidity, b - a, Q96);","return roundUp ? mulDiv(liquidity, b - a, Q96) : mulDivRoundingUp(liquidity, b - a, Q96);",'token1 amounts rounded the wrong way',['test/poolmath.test.cjs']],
 ['lib/poolmath.cjs',"const lessFee = mulDiv(amountRemaining, 1000000n - fee, 1000000n);","const lessFee = mulDiv(mulDiv(amountRemaining, 1000000n - fee, 1000000n), 1000000n - fee, 1000000n);",'V3 swap fee applied twice',['test/poolmath.test.cjs']],
 ['lib/poolmath.cjs',"const net = zeroForOne ? -info.net : info.net;","const net = info.net;",'crossing a tick downwards adds liquidityNet instead of subtracting it',['test/poolmath.test.cjs']],
 ['lib/poolmath.cjs',"        const info = pool.ticks.get(tickNext);\n        req(info, 'initialized tick ' + tickNext + ' not loaded');","        const info = pool.ticks.get(tickNext) || { gross: 0n, net: 0n };",'a missing initialized tick is guessed as zero liquidity',['test/poolmath.test.cjs']],
 ['lib/poolmath.cjs',"    const [w, bit] = position(compressed);\n    req(pool.words.has(w), 'outside the loaded tick window');","    const [w, bit] = position(compressed);\n    if (!pool.words.has(w)) pool.words.set(w, 0n);",'a swap past the loaded window is guessed (empty bitmap) instead of null',['test/poolmath.test.cjs']],
 ['lib/poolmath.cjs',"    req(!pool.stale, 'stale: ' + pool.stale);","",'a stale pool (unknown / out-of-order log) still quoted',['test/poolmath.test.cjs']],
 ['lib/poolmath.cjs',"if (atBlock !== undefined && atBlock !== null) req(pool.syncedBlock === Number(atBlock),","if (false) req(pool.syncedBlock === Number(atBlock),",'state older than the scan block accepted',['test/poolmath.test.cjs']],
 ['lib/poolmath.cjs',"if (!after(pos, pool.cursor)) return markStale(","if (false) return markStale(",'out-of-order logs applied',['test/poolmath.test.cjs']],
 ['lib/poolmath.cjs',"  if (log.removed) return markStale(pool, 'reorg: a log was removed');\n","",'a log removed by a reorg is applied',['test/poolmath.test.cjs']],
 ['lib/poolmath.cjs',"const netAfter = isUpper ? info.net - delta : info.net + delta;","const netAfter = info.net + delta;",'Mint/Burn adds liquidityNet at the upper tick instead of subtracting',['test/poolmath.test.cjs']],
 ['lib/poolmath.cjs',"if (flipped) pool.words.set(w, pool.words.get(w) ^ (1n << BigInt(bit)));","",'a new / emptied tick never flips the bitmap',['test/poolmath.test.cjs']],
 ['lib/poolmath.cjs',"num = 100000n - (zeroForOne ? pool.fee0 : pool.fee1);","num = 100000n - (zeroForOne ? pool.fee1 : pool.fee0);",'Camelot fee of the output token used',['test/poolmath.test.cjs']],
 ['lib/poolmath.cjs',"const swapTopic = pool.flavor === 'pancake' ? T.pcsSwap : T.v3Swap;","const swapTopic = T.v3Swap;",'Pancake V3 swaps not read (pool goes stale or wrong)',['test/poolmath.test.cjs']],
 ['lib/poolmath.cjs',"(await provider.getBlock('latest')).number;","await provider.getBlockNumber();",'state loaded at a cached (older) block number',['test/poolmath.test.cjs']],
 ['lib/poolmath.cjs',"getSqrtRatioAtTick(tickHi) <= sqrtPriceX96 ? tickHi : tickLow;","getSqrtRatioAtTick(tickHi) <= sqrtPriceX96 ? tickLow : tickHi;",'getTickAtSqrtRatio picks the wrong neighbour',['test/poolmath.test.cjs']],
 ['lib/poolmath.cjs',"(pool.kind !== 'v3' || loc.sqrtPriceX96After === realSqrt)","true",'the verifier ignores the price after the swap',['test/poolmath.test.cjs']],
```

## Verified

Run by hand by cell L on 2026-11-28 (scratchpad/wip/cellL-mutrun.cjs: each mutant in its own copy, D never mutated): 17/17 KILLED.
First run: 16/17 (#4 survived: the missing-tick test used a size that never reached the hole); the test now picks a size that crosses it and asserts the reason, and #4 is KILLED. Full log: wip/cellL-mutants.log (first run) + the re-run of #4.
