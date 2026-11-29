# Cell B2: no hard-coded prices — planted bugs

Entries in test/mutate.cjs format, ready to paste into its M array (test/mutate.cjs itself was not edited).
Each was verified by hand on 2026-11-28 with wip/b2-checkmut.cjs (list: wip/b2-mutants.json) against a copy of dev with cell B2's files (wip/b2-mut): applied, the named test run, reverted, md5 of the file checked identical afterwards. Result: 17/17 KILLED, md5 identical after every revert.

```js
 ["lib/pricefeed.cjs","if (!(Number.isFinite(maxAge) && maxAge > 0) || ageS > maxAge) return","if (false) return","the staleness check removed: a feed of any age is live",["test/pricefeed.test.cjs"]],
 ["lib/pricefeed.cjs","if (answeredInRound < roundId) return","if (false) return","an incomplete Chainlink round accepted",["test/pricefeed.test.cjs"]],
 ["lib/pricefeed.cjs","if (roundId === 0n || updatedAt === 0) return","if (false) return","a constant answer (round 0) dressed as a feed accepted",["test/pricefeed.test.cjs"]],
 ["lib/pricefeed.cjs","if (!r.feed) { out.set(addr, { ok: false, why: 'no Chainlink round data (fixed-price source)'","if (!r.feed) { out.set(addr, { ok: true, why: 'no Chainlink round data (fixed-price source)'","a fixed-price source (MAI, LUSD, FRAX, GHO) accepted as live",["test/pricefeed.test.cjs"]],
 ["lib/pricefeed.cjs","if (!v.ok) { a.price8 = 0n;","if (!v.ok) { a.price8 = a.price8;","a refused price is kept (borrowed and valued anyway)",["test/pricefeed.test.cjs"]],
 ["lib/pricefeed.cjs","  if (cap && cap[0] !== ethers.ZeroAddress) return { kind: 'capped', feed: String(cap[0]).toLowerCase() };\n","","capped adapters not followed to their Chainlink feed",["test/pricefeed.test.cjs"]],
 ["lib/research.cjs","const gasUsd = ethOk && r.effectiveGasPrice","const gasUsd = (ethPrice8 = ethPrice8 || 0n, true) && r.effectiveGasPrice","no live ETH price lets gas count as $0 in research",["test/pricefeed.test.cjs"]],
 ["lib/realized.cjs","out.profiting = out.executions.length > 0 && out.unpriced === 0 && out.totalNetUsd > 0;","out.profiting = out.executions.length > 0 && out.totalNetUsd > 0;","realized profit shown while some executions are unpriced",["test/pricefeed.test.cjs"]],
 ["lib/realized.cjs","const gasPriceOf = (r) => { const g = r.gasPrice ?? r.effectiveGasPrice; return g === null || g === undefined ? null : BigInt(g); };","const gasPriceOf = (r) => BigInt(r.gasPrice || r.effectiveGasPrice || 0n);","a receipt without a gas price counted as free gas",["test/pricefeed.test.cjs"]],
 ["lib/payout.cjs","if (typeof ethPrice8 !== 'bigint' || ethPrice8 <= 0n) throw","if (false) throw","payout split computed without a live ETH price",["test/pricefeed.test.cjs"]],
 ["lib/executor.cjs","if (!px || px.live !== true ||","if (!px ||","executor sends without Chainlink-checked prices",["test/execution.test.cjs"]],
 ["lib/executor.cjs","(paid === null || paid === undefined ? tx.maxFeePerGas : BigInt(paid))","BigInt(paid || 0n)","receipt without a gas price valued at $0 instead of the max fee",["test/execution.test.cjs"]],
 ["lib/engine.cjs","  if (!Number.isFinite(cand.netUsd) || !(Number.isFinite(cand.gasUsd) && cand.gasUsd >= 0)) reasons.push('PRICE_UNKNOWN: gas or net could not be priced from live feeds');\n","","a route with unknown gas or net approved",["test/pricefeed.test.cjs"]],
 ["lib/llm.cjs","const usd = real ? costUsd : this.callUsd;","const usd = this.callUsd;","AI calls recorded at the fixed $0.02 instead of OpenRouter's reported cost",["test/pricefeed.test.cjs"]],
 ["lib/company.cjs","Math.ceil((x.realized.totalNetUsd * taxBpsOf(x.env)) / 100) / 100","Math.ceil(x.realized.totalNetUsd * 30) / 100","the tax reserve fixed at 30% instead of POLICY_T1_TAX_BPS",["test/pricefeed.test.cjs"]],
 ["lib/live.cjs","    assets: st.assets, pricesRefused: refused, ethUsd: Number(weth.price8) / 1e8,","    assets: st.assets, pricesRefused: refused, ethUsd: 3000,","a constant ETH price ($3000) re-introduced in the scan",["test/pricepolicy.test.cjs"]],
 ["lib/pricepolicy.cjs","  if (!named) continue;\n","  if (!named || true) continue;\n","the policy scanner stops reporting price literals",["test/pricepolicy.test.cjs"]],
```

| # | Mutant | Killed by | Result |
|---|---|---|---|
| 1 | the staleness check removed: a feed of any age is live (lib/pricefeed.cjs) | test/pricefeed.test.cjs | KILLED |
| 2 | an incomplete Chainlink round accepted (lib/pricefeed.cjs) | test/pricefeed.test.cjs | KILLED |
| 3 | a constant answer (round 0) dressed as a feed accepted (lib/pricefeed.cjs) | test/pricefeed.test.cjs | KILLED |
| 4 | a fixed-price source (MAI, LUSD, FRAX, GHO) accepted as live (lib/pricefeed.cjs) | test/pricefeed.test.cjs | KILLED |
| 5 | a refused price is kept (borrowed and valued anyway) (lib/pricefeed.cjs) | test/pricefeed.test.cjs | KILLED |
| 6 | capped adapters not followed to their Chainlink feed (lib/pricefeed.cjs) | test/pricefeed.test.cjs | KILLED |
| 7 | no live ETH price lets gas count as $0 in research (lib/research.cjs) | test/pricefeed.test.cjs | KILLED |
| 8 | realized profit shown while some executions are unpriced (lib/realized.cjs) | test/pricefeed.test.cjs | KILLED |
| 9 | a receipt without a gas price counted as free gas (lib/realized.cjs) | test/pricefeed.test.cjs | KILLED |
| 10 | payout split computed without a live ETH price (lib/payout.cjs) | test/pricefeed.test.cjs | KILLED |
| 11 | executor sends without Chainlink-checked prices (lib/executor.cjs) | test/execution.test.cjs | KILLED |
| 12 | receipt without a gas price valued at $0 instead of the max fee (lib/executor.cjs) | test/execution.test.cjs | KILLED |
| 13 | a route with unknown gas or net approved (lib/engine.cjs) | test/pricefeed.test.cjs | KILLED |
| 14 | AI calls recorded at the fixed $0.02 instead of OpenRouter's reported cost (lib/llm.cjs) | test/pricefeed.test.cjs | KILLED |
| 15 | the tax reserve fixed at 30% instead of POLICY_T1_TAX_BPS (lib/company.cjs) | test/pricefeed.test.cjs | KILLED |
| 16 | a constant ETH price ($3000) re-introduced in the scan (lib/live.cjs) | test/pricepolicy.test.cjs | KILLED |
| 17 | the policy scanner stops reporting price literals (lib/pricepolicy.cjs) | test/pricepolicy.test.cjs | KILLED |
