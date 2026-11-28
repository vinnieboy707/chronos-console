# Cell K: chronos study mutants (lib/study.cjs)

Entries in test/mutate.cjs format, ready to paste into its M array (test/mutate.cjs itself was not edited).
Each was verified by hand on 2026-11-28 with wip/cellK-files/tools/check-mutants.cjs (its list: wip/cellK-files/tools/study-mutants.json) against a copy of the scanner tree with cell K's files: applied, test/study.test.cjs run, reverted, md5 of lib/study.cjs checked identical afterwards. Result: 11/11 KILLED.

```js
 ['lib/study.cjs','let v = BigInt(p.points[at][1]);','let v = BigInt(p.points[0][1]);','a row priced with the oldest feed round, not the one in force at its block',['test/study.test.cjs']],
 ['lib/study.cjs','const reach = r.pools.every((p, i) => ours(reg, p, r.factories[i]));','const reach = r.pools.some((p, i) => ours(reg, p, r.factories[i]));','an arbitrage counted reachable when only one of its pools is ours',['test/study.test.cjs']],
 ['lib/study.cjs','reach.perDay >= GATE.reachablePerDay && Number.isFinite(m) && m >= GATE.medianNetUsd','reach.perDay > GATE.reachablePerDay && Number.isFinite(m) && m >= GATE.medianNetUsd','the verdict needs more than 50 a day instead of at least 50',['test/study.test.cjs']],
 ['lib/study.cjs','if (u >= this.limit) throw new Stop(\'budget\'','if (u > this.limit) throw new Stop(\'budget\'','one call over the daily budget',['test/study.test.cjs']],
 ['lib/study.cjs','if (d.windows.some((x) => x.i === w.i && x.done)) continue;','','--resume reads finished windows again',['test/study.test.cjs']],
 ['lib/study.cjs','if (!e.queryTimeout || from >= to || depth > 24) throw e;','throw e;','a query timeout stops the day instead of splitting the range',['test/study.test.cjs']],
 ['lib/study.cjs','if (attempt >= 1) throw e instanceof Stop','if (attempt >= 5) throw e instanceof Stop','a rate limit retried five times instead of stopping after one retry',['test/study.test.cjs']],
 ['lib/study.cjs','  if (/Free API access is not supported/i.test(t)) return new Stop(\'plan\', \'Etherscan: Free API access is not supported for this chain\');\n','','the free-plan refusal not recognised (no plan fix shown)',['test/study.test.cjs']],
 ['lib/study.cjs','const cands = [...byTx].filter(([, x]) => x.pools.size >= 2);','const cands = [...byTx].filter(([, x]) => x.pools.size >= 1);','every one-pool swap read as a candidate (budget wasted on receipts)',['test/study.test.cjs']],
 ['lib/study.cjs','const seedFor = (day, windows, windowBlocks) => hash32(`chronos-study:${day}:${windows}:${windowBlocks}`);','const seedFor = (day, windows, windowBlocks) => hash32(`chronos-study:${windows}:${windowBlocks}`);','every day draws the same windows',['test/study.test.cjs']],
 ['lib/study.cjs','const perDay = (n) => (sampledAll && nDays ? (n / sampledAll) * (blocksAll / nDays) : 0);','const perDay = (n) => n;','counts a day not scaled from the blocks sampled',['test/study.test.cjs']],
```

| # | Mutant | Killed by |
|---|---|---|
| 1 | a row priced with the oldest feed round, not the one in force at its block (lib/study.cjs) | test/study.test.cjs |
| 2 | an arbitrage counted reachable when only one of its pools is ours (lib/study.cjs) | test/study.test.cjs |
| 3 | the verdict needs more than 50 a day instead of at least 50 (lib/study.cjs) | test/study.test.cjs |
| 4 | one call over the daily budget (lib/study.cjs) | test/study.test.cjs |
| 5 | --resume reads finished windows again (lib/study.cjs) | test/study.test.cjs |
| 6 | a query timeout stops the day instead of splitting the range (lib/study.cjs) | test/study.test.cjs |
| 7 | a rate limit retried five times instead of stopping after one retry (lib/study.cjs) | test/study.test.cjs |
| 8 | the free-plan refusal not recognised (no plan fix shown) (lib/study.cjs) | test/study.test.cjs |
| 9 | every one-pool swap read as a candidate (budget wasted on receipts) (lib/study.cjs) | test/study.test.cjs |
| 10 | every day draws the same windows (lib/study.cjs) | test/study.test.cjs |
| 11 | counts a day not scaled from the blocks sampled (lib/study.cjs) | test/study.test.cjs |
