# Cell G: Alchemy plan mutants (ALCHEMY_PLAN)

Entries in test/mutate.cjs format, ready to paste into its M array (test/mutate.cjs itself was not edited).
Each was verified by hand on 2026-11-28 with wip/cellG-files/check_mutants.cjs: applied, its tests run, reverted (md5 of every
mutated file checked identical afterwards). Result: 12/12 KILLED.

```js
 ['lib/fan.cjs','case \'alchemy\': return f.plan === null ? null : f.plan !== \'free\';','case \'alchemy\': return f.plan === null ? null : false;','Alchemy pay-as-you-go joins burst mode and bills per CU',['test/fan.test.cjs']],
 ['lib/fan.cjs','case \'alchemy\': return f.plan === null ? null : f.plan !== \'free\';','case \'alchemy\': return f.plan !== \'free\' && f.plan !== null;','Alchemy with ALCHEMY_PLAN unset joins burst mode',['test/fan.test.cjs']],
 ['lib/fan.cjs',' + \' \' + String((e && e.info && e.info.responseBody) || \'\').slice(0, 200);',';','Alchemy\'s spent-month 403 not seen as a limit in burst mode (hammered every few seconds)',['test/fan.test.cjs']],
 ['lib/nodepool.cjs','if (PR.isLimitError(msg + \' \' + body)) {','if (PR.isLimitError(msg)) {','Alchemy\'s spent-month 403 not seen as a limit by the node pool',['test/providers.test.cjs']],
 ['lib/providers.cjs','return p.noDefaultPlan ? null : (p.freePlan || \'free\');','return p.freePlan || \'free\';','ALCHEMY_PLAN unset assumed free (an unknown, maybe billing key joins burst mode)',['test/providers.test.cjs','test/fan.test.cjs']],
 ['lib/providers.cjs','cost: { eth_call: 26, eth_blockNumber: 10,','cost: { eth_call: 2, eth_blockNumber: 10,','Alchemy eth_call priced at 2 CU (scans paced 13× too fast for the free plan)',['test/providers.test.cjs']],
 ['lib/providers.cjs','free: { perMonth: 30e6, perSec: 300,','free: { perMonth: 300e6, perSec: 300,','Alchemy free allowance taken as 300M CU a month',['test/providers.test.cjs']],
 ['lib/providers.cjs','|capacity limit exceeded|compute units per second capacity/i','/i','Alchemy\'s documented limit answers not recognised',['test/providers.test.cjs']],
 ['lib/providers.cjs','    if (f.plan === \'free\') return { use: false, logs: false, why: `Alchemy free:','    if (false) return { use: false, logs: false, why: `Alchemy free:','Alchemy free websocket feed spends the month\'s CU in about 2 days',['test/providers.test.cjs']],
 ['lib/providers.cjs','const owner = used.get(v); if (owner && owner !== key) out.push','const owner = used.get(v); if (false) out.push','a node key repeating another key\'s url goes unreported',['test/providers.test.cjs']],
 ['lib/chain.cjs','if (id === \'alchemy\') { const ac = PR.P.alchemy.cost;','if (false) { const ac = PR.P.alchemy.cost;','Alchemy compute units not metered (pacing falls back to estimates)',['test/providers.test.cjs']],
 ['lib/fan.cjs','if (billsOverage(e.url, get) !== null || !p || !p.planKey) continue;','if (!p || !p.planKey) continue;','verify-real tells you to set a plan you already set',['test/fan.test.cjs']],
```

| # | Mutant | Killed by |
|---|---|---|
| 1 | Alchemy pay-as-you-go joins burst mode and bills per CU (lib/fan.cjs) | test/fan.test.cjs |
| 2 | Alchemy with ALCHEMY_PLAN unset joins burst mode (lib/fan.cjs) | test/fan.test.cjs |
| 3 | Alchemy's spent-month 403 not seen as a limit in burst mode (hammered every few seconds) (lib/fan.cjs) | test/fan.test.cjs |
| 4 | Alchemy's spent-month 403 not seen as a limit by the node pool (lib/nodepool.cjs) | test/providers.test.cjs |
| 5 | ALCHEMY_PLAN unset assumed free (an unknown, maybe billing key joins burst mode) (lib/providers.cjs) | test/providers.test.cjs, test/fan.test.cjs |
| 6 | Alchemy eth_call priced at 2 CU (scans paced 13× too fast for the free plan) (lib/providers.cjs) | test/providers.test.cjs |
| 7 | Alchemy free allowance taken as 300M CU a month (lib/providers.cjs) | test/providers.test.cjs |
| 8 | Alchemy's documented limit answers not recognised (lib/providers.cjs) | test/providers.test.cjs |
| 9 | Alchemy free websocket feed spends the month's CU in about 2 days (lib/providers.cjs) | test/providers.test.cjs |
| 10 | a node key repeating another key's url goes unreported (lib/providers.cjs) | test/providers.test.cjs |
| 11 | Alchemy compute units not metered (pacing falls back to estimates) (lib/chain.cjs) | test/providers.test.cjs |
| 12 | verify-real tells you to set a plan you already set (lib/fan.cjs) | test/fan.test.cjs |
