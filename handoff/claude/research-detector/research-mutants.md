# Cell J: research own-capital detector mutants (lib/research.cjs)

Entries in test/mutate.cjs format, ready to paste into its M array (test/mutate.cjs itself was not edited).
Each was verified by hand on 2026-11-28 with wip/cellJ-files/tools/check.cjs against a clean 2.9.19 tree plus only cell J's files: applied, test/research.test.cjs run, reverted (md5 of the mutated file checked identical afterwards). Result: 8/8 KILLED.

```js
 ['lib/research.cjs','(toA === ZERO || toA === WETH)) { burns.push({ who: fromA, amt }); continue; }','(toA === ZERO || toA === WETH)) { burns.push({ who: fromA, amt }); }','a WETH unwrap counted as tokens leaving (the real winner 0xd3248f dropped)',['test/research.test.cjs']],
 ['lib/research.cjs','if (i >= 0) burns[i].used = true; else unwrapped += w.amt;','unwrapped += w.amt;','a Withdrawal and its burn counted as two unwraps',['test/research.test.cjs']],
 ['lib/research.cjs','if (!v || f === WETH || t === WETH) continue;','if (!v || t === WETH) continue;','the ETH payout of an unwrap counted again as kept',['test/research.test.cjs']],
 ['lib/research.cjs','if (k === WETH && fromA === ZERO && keep.has(toA)) continue; ','','a wrap (WETH mint) counted as tokens arriving',['test/research.test.cjs']],
 ['lib/research.cjs','  [T.v4Swap]: \'v4 (Uniswap PoolManager)\',\n','','Uniswap V4 swaps not read',['test/research.test.cjs']],
 ['lib/research.cjs','const poolOf = (l) => (l.topics[0] === T.v4Swap ? \'v4:\' + String(l.topics[1]).toLowerCase() : String(l.address).toLowerCase());','const poolOf = (l) => String(l.address).toLowerCase();','every V4 pool taken as one pool (the PoolManager)',['test/research.test.cjs']],
 ['lib/research.cjs','Number.isInteger(Number(r.index)) ? Number(r.index) :','Number.isInteger(Number(r.index)) ? Number(r.blockNumber) :','block position read from the wrong field',['test/research.test.cjs']],
 ['lib/research.cjs','BigInt(r.effectiveGasPrice) - BigInt(r.baseFee) : null;','BigInt(r.effectiveGasPrice) : null;','priority tip reported as the whole gas price',['test/research.test.cjs']],
```

| # | Mutant | Killed by |
|---|---|---|
| 1 | a WETH unwrap counted as tokens leaving (the real winner 0xd3248f dropped) (lib/research.cjs) | test/research.test.cjs |
| 2 | a Withdrawal and its burn counted as two unwraps (lib/research.cjs) | test/research.test.cjs |
| 3 | the ETH payout of an unwrap counted again as kept (lib/research.cjs) | test/research.test.cjs |
| 4 | a wrap (WETH mint) counted as tokens arriving (lib/research.cjs) | test/research.test.cjs |
| 5 | Uniswap V4 swaps not read (lib/research.cjs) | test/research.test.cjs |
| 6 | every V4 pool taken as one pool (the PoolManager) (lib/research.cjs) | test/research.test.cjs |
| 7 | block position read from the wrong field (lib/research.cjs) | test/research.test.cjs |
| 8 | priority tip reported as the whole gas price (lib/research.cjs) | test/research.test.cjs |
