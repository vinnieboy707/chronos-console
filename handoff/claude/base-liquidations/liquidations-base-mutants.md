# Planted bugs for chronos liquidations on Base (cell H)

Seventeen entries in the shape of `const M=[...]` in `test/mutate.cjs` (`[file, anchor, replacement, what breaks, [tests]]`).
Verified by hand on 2026-11-28 against scratchpad/dev (2.9.22 + chronos study, with cell H's edits): every anchor occurs
exactly once in its file; each entry was applied, test/liquidations.test.cjs was run and FAILED (the bug was caught), and
the file was restored (md5 of lib/liquidations.cjs and lib/realcheck.cjs matched before and after). Result: 17/17 killed.
The three existing liquidations entries in test/mutate.cjs still apply unchanged and are still killed (3/3).
Paste the lines below into `M` in `test/mutate.cjs`.

```js
 ['lib/liquidations.cjs','    if (PLAN_REFUSED.test(said)) throw new EtherscanPlanError(this.chainId, said);','    if (false) throw new EtherscanPlanError(this.chainId, said);',"Etherscan's free-plan refusal of Base is reported as a generic failure",['test/liquidations.test.cjs']],
 ['lib/liquidations.cjs','      if (isPlanRefusal(e)) { refused = true;','      if (false) { refused = true;','a plan refusal is not told apart (no "free plan does not cover Base", wrong fix)',['test/liquidations.test.cjs']],
 ['lib/liquidations.cjs','        if (!refused || this.range <= this.minRange) throw e;','        throw e;','a Base node that refuses a wide log range stops the measurement instead of halving it',['test/liquidations.test.cjs']],
 ['lib/liquidations.cjs','      const end = Math.min(to, cur + this.range - 1);','      const end = to;','Base logs asked for in one request over the whole window (past the 2,000-block range)',['test/liquidations.test.cjs']],
 ['lib/liquidations.cjs','        out.push(...page); cur = end + 1;','        out.push(...page); cur = end + 2;','a block is skipped between Base log ranges (liquidations lost)',['test/liquidations.test.cjs']],
 ['lib/liquidations.cjs',"        const refused = e.code === 'TIMEOUT' || (",'        const refused = (','a Base log range that times out is not shrunk',['test/liquidations.test.cjs']],
 ['lib/liquidations.cjs','    if (r.status === 429 || RATE_LIMITED.test(msg)) {','    if (false) {','a rate-limited Base node is not waited out',['test/liquidations.test.cjs']],
 ['lib/liquidations.cjs'," + BigInt(l.l1FeeWei || '0x0');",';',"Base's L1 data fee left out of the liquidator's gas",['test/liquidations.test.cjs']],
 ['lib/liquidations.cjs','if (id !== this.chainId) throw','if (false) throw','a BASE_RPC_URL for another chain is measured as Base',['test/liquidations.test.cjs']],
 ['lib/liquidations.cjs','  if (chain.provider && prov.toLowerCase() !== chain.provider.toLowerCase()) {','  if (false) {',"a wrong pool address (not Aave's provider) is measured anyway",['test/liquidations.test.cjs']],
 ['lib/liquidations.cjs',"    else parts.push({ chain: ch.name, status: 'not run',","    else parts.push({ chain: ch.name, status: 'pass',",'verify-real counts an unreachable Base as a pass',['test/liquidations.test.cjs']],
 ['lib/liquidations.cjs','    else if (r.wrongPool || !ch.optional) parts.push(','    else if (true) parts.push(','an unreachable Base fails the whole liquidation check (Arbitrum is what decides)',['test/liquidations.test.cjs']],
 ['lib/realcheck.cjs',"      const status = parts.some((p) => p.status === 'fail') ? FAIL :",'      const status = false ? FAIL :','Arbitrum One not reached through Etherscan still passes the liquidation check',['test/liquidations.test.cjs']],
 ['lib/liquidations.cjs','if (auction && (rc.logs || []).some(','if (false && (rc.logs || []).some(','Base liquidations through the SVR auction not seen in their receipts',['test/liquidations.test.cjs']],
 ['lib/liquidations.cjs','        l.timeStamp = blocks.get(b);',"        l.timeStamp = '0x1';",'Base liquidation times not taken from their blocks',['test/liquidations.test.cjs']],
 ['lib/liquidations.cjs','const own = ch.rpcKey && rpcUrls[c];','const own = null;','your BASE_RPC_URL is ignored',['test/liquidations.test.cjs']],
 ['lib/liquidations.cjs','if (!key && chains.some((c) => CHAINS[c] && !CHAINS[c].publicRpc && !(CHAINS[c].rpcKey && rpcUrls[c])))','if (!key)','Base refused without an Etherscan key though it needs none',['test/liquidations.test.cjs']],
```
