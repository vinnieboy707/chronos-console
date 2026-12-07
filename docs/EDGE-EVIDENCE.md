# Edge evidence — what a winning flash-loan arbitrage actually looked like

**Scope.** Read-only study of one day of Arbitrum One. No keys, no signing, no deploy, no funding. Public RPC only.
**Question.** The console screened 460 routes on 2026-12-07 and approved zero. What does a trade that actually worked
look like, so the scanner can look for that instead of scanning harder?
**Answer in one line.** The winners are not where the scanner is looking: divergence between venues does not separate
winning blocks from random ones (49% vs 43%), the winners trade **$1–$1,500**, not $10, and 152 of 253 candidate
arbitrages used a venue the console cannot even execute.

Reproduce: `node tooling/chain-history/edge-evidence/collect.cjs` → `analyse.cjs` → `indicators.cjs` → `oracle-lag.cjs`.
Raw numbers: `tooling/chain-history/edge-evidence/csv/`. Method notes and the code header explain every field.

---

## 1. The window, and how the logs were got

| | |
|---|---|
| Window | blocks **530,719,000 → 531,079,000** (360,000 blocks) |
| Length | 24 h 0 m — measured block time on this window is **0.24 s** (100 blocks = 24 s), so 4.17 blocks/s |
| Anchor | 531,079,000, which was **1,200+ blocks below head** (531,081,820) when the study started, i.e. final |
| Chain | `eth_chainId` = 42161 on every endpoint used |
| Collection | `eth_getLogs` filtered by emitter + topic, chunked at 30,000 blocks (the endpoint's own cap), then each transaction's own receipt for the money |
| Calls | 1,313 JSON-RPC calls, rate-limited to 7/s, **0 rate-limit retries** on the final pass |

Lenders searched: Aave V3 pool `0x794a61358D…814aD` (`FlashLoanSimple`, `FlashLoan`) and Balancer V2 vault
`0xBA122222…2C8` (`FlashLoan`).

**The event layout was verified on chain, not taken from documentation.** Aave's `FlashLoan` log carries three indexed
topics (target, asset, referralCode) and four data words `(initiator, amount, mode, premium)`; the premium word equals
`ceil(amount × 5 / 10000)` in every log read, and `FLASHLOAN_PREMIUM_TOTAL()` on the pool returns **5**. Aave
`FlashLoanSimple` never fired in the window: **0 logs in 24 hours.**

### Cross-check, because free endpoints lie

The warning was that free endpoints return different log counts for the same day. Here is what actually happened: they
did not disagree on the chain, they disagreed on **what they will serve**.

| Endpoint | Behaviour on this study |
|---|---|
| `arb1.arbitrum.io` | 30,000-block `getLogs` cap, `eth_getBlockReceipts` works, throttles (429) above roughly 25 req/s, no `debug_*` |
| `arbitrum.drpc.org` | refuses ranges over **100 blocks** on the free plan; usable for a slice, not for the window |
| `arbitrum-one.public.blastapi.io` | refuses ranges over **10 blocks**; unusable |
| `arbitrum-one.publicnode.com` | "Archive requests require a personal token" — serves only the head |
| `meowrpc` | `eth_getLogs` not supported |
| `1rpc.io/arb`, `llamarpc`, `ankr`, `blockpi`, `onfinality` | forbidden / fetch failed / key required / 429 |

Counts on the slice where three independent sources could answer — blocks **531,078,000–531,079,000**:

| Lender | arb1 (primary) | dRPC (peer) | Etherscan (indexer) | Agree |
|---|---|---|---|---|
| Aave `FlashLoanSimple` | 0 | 0 | — | yes (two RPCs) |
| Aave `FlashLoan` | 14 | 14 | **14** | yes (three sources) |
| Balancer `FlashLoan` | 1 | 1 | — | yes (two RPCs) |

Only the Aave `FlashLoan` count was spot-checked against Etherscan; the other two rows rest on the two RPCs, which is
why they say so instead of carrying a column that was never queried.

So the census below is not published from one provider's word. It is also **not** a claim that a provider never
truncates: a silently truncated page looks exactly like a quiet market, which is why every number here is a filtered
query with a count that a second source reproduced.

---

## 2. What is out there: 568 flash loans, and most are not arbitrage

| | Count |
|---|---|
| Flash-loan **logs** | 694 |
| Flash-loan **transactions** | **568** |
| Distinct executor contracts | 68 |
| Blocks containing a flash loan | 565 of 360,000 (0.16% of blocks) |
| Aave `FlashLoan` / Balancer | 465 / 103 |

Split by what the transaction actually does — this distinction decides whether "profit" means anything:

| Class | Definition | Count |
|---|---|---|
| `multi_venue` | two or more distinct venues swapped inside one transaction — **a candidate arbitrage** | **253** |
| `single_venue` | one venue: a zap, a leverage loop, a collateral swap | 172 |
| `no_swap` | no DEX swap at all: liquidation, repayment, protocol call, plain transfer | 143 |

Priceable: **509 of 568 (89.6%)**. The other 59 carry a token with no honest price available offline
(`aArbUSDCn` 16, `BTCBULL2X` 6, `pfUSDC-6` 4, `pfpPEAS-30` 4, `USDs` 4, `LINK` 3, `wstETH` 3, `AAVE` 2, `GHO` 2, …).
Those are excluded from every USD figure rather than guessed at.

The single largest flash-loan transaction in the window — **+$169,218** on a $1,788,957 loan — is a `no_swap`
transaction: flash-borrow USDC, hand it to one contract, receive principal plus a 9.5% bonus back, repay. It is a real
profit and it is **not arbitrage**; no DEX was touched. Treating "all flash loans" as "arbitrage" is how a study
convinces itself the market is rich.

---

## 3. Netted out: gross against gas and premium

Method, per transaction: the group that can hold the profit is `{tx.from, tx.to, flash-loan recipient, Aave initiator}`.
A token transfer that crosses that boundary is real; one with both ends inside it is the transaction moving its own
money. `gross = group net flow + premium paid out` (the principal nets to zero, so the flow hides exactly the premium);
`net-after-costs = group net flow − gas paid`. Every term is a log or a receipt.

This group matters: the flash-loan *recipient* is usually a shared router, not the bot. Filtering on the recipient
alone sees **2 transfers of a 98-log transaction** — the first version of this study measured that and reported a
median of −$0.05 for everybody. Reading each receipt fixed it.

### Net after costs, USD

| Set | n | p25 | median | p75 | p90 | p99 | max | sum |
|---|---|---|---|---|---|---|---|---|
| All priceable | 509 | −0.089 | −0.053 | −0.039 | +0.016 | +23.69 | +169,218 | +101,499 |
| `multi_venue` (candidate arb) | 229 | −0.083 | −0.052 | −0.043 | −0.003 | +31.31 | +1,629 | −38,970 |
| — dedicated bots only | 147 | −0.054 | −0.047 | −0.039 | +0.019 | +41.39 | +1,629 | **+239.05** |
| — shared routers only | 82 | −0.100 | −0.075 | −0.061 | −0.047 | +2.36 | +12.57 | −39,209 |
| `single_venue` | 140 | −0.057 | −0.043 | −0.023 | +0.534 | +11.79 | +36.64 | −28,108 |
| `no_swap` | 140 | −0.111 | −0.063 | −0.051 | −0.033 | +23.51 | +169,218 | +168,577 |

**22 of 229 priceable candidate arbitrages were profitable after costs (9.6%).** Twenty-one of those belong to
dedicated bots. The whole 24-hour profit of every dedicated arbitrage bot on Arbitrum One, net of gas and premium,
is **+$239** — and **94.2% of that is one transaction**.

### Cost side (exact, from receipts)

| | median | p75 | p90 | p99 |
|---|---|---|---|---|
| Gas paid per transaction | **$0.0501** | $0.075 | $0.112 | $1.03 |
| Gas price | 0.0211 gwei | 0.031 | 0.071 | 0.121 |
| Gas units | 1,496,251 | — | — | — |
| Flash premium | $0.0063 | $0.622 | $2.10 | $14.66 |
| **Edge required to break even** | **6.1 bps** | 37.9 bps | 47.0 bps | 350.6 bps |

The console assumes gas at **$0.0271** (0.02 gwei). The observed median is **$0.0501**, 1.85× higher. That does not
change a zero into a trade, but it does mean every break-even number in the console is optimistic by about half.

### Size, which is the whole story

| Borrow size | Transactions | Profitable after costs | Hit rate |
|---|---|---|---|
| ≤ $10 | 63 | 26 | **41%** |
| $10–100 | 173 | 6 | **3.5%** |
| $100–1k | 123 | 8 | 6.5% |
| $1k–10k | 177 | 11 | 6.2% |
| $10k–100k | 27 | 3 | 11% |
| > $100k | 5 | 2 | 40% |

Median borrow across all 568: **$287**. Median borrow at a *profitable* candidate arbitrage: **$5.19**, and **eleven of
the 22 winners borrowed less than $5.**

The shape is not a straight line and it is the most useful thing in this section. There are two working ends and a dead
middle. **Under $10** the bots are not chasing 4 bps of venue divergence — they are taking 300–900 bps out of a thin,
badly priced pair with a few dollars and paying $0.05 of gas for it; 41% of those attempts paid. **Above $10,000**
notional makes the cost floor irrelevant and 40% of attempts paid. **The $10–100 band — the band a $10-or-$100 bankroll
lands in — is the worst in the data at 3.5%**: too small for the thin-pair mispricings to be worth the gas, too small to
make a major-pair 4 bps divergence worth anything.

### Break-even, computed from the measured gas

`bps needed = 10,000 × gas / notional + 5` (5 bps is Aave's premium; Balancer's is 0)

| Notional | Aave | Balancer |
|---|---|---|
| $10 | **55.1 bps** | 50.1 bps |
| $100 | **10.0 bps** | 5.0 bps |
| $1,000 | 5.5 bps | 0.5 bps |
| $10,000 | 5.1 bps | 0.1 bps |

Read that against §5: the median venue divergence at a winning block is **4.4 bps**. At $10 you need 55 bps of edge
before a single trade is worth placing — twelve times the median divergence that exists. At $1,000 the same market
clears the bar.

---

## 4. What the winners had in common

The 22 winners fall into four shapes.

1. **LSETH/WETH mispricing — the only repeating real edge in the day.** Same route, same bot, three times:
   `WETH → LSETH → USDC → WETH`, 7–8 swaps across an unregistered factory pool and Sushiswap V2.
   $1,037 borrowed → **+$43.77**, **+$38.60**, **+$4.09** (4.2%, 3.7%, 0.4%). Two of the three ran an hour apart, one
   the next morning. This is a stale price on one thin pair, harvested by one bot, and it is worth about $86 a day.
2. **Stable-pair drift at size.** USDC/USDT0 at a 0.0016% fee tier plus a WETH leg, **$20,000 borrowed → +$12.57**
   (**6.3 bps**). Not much per trade; the point is that it is only possible at that size.
3. **A five-venue WBTC loop.** `uniswap_v3 · dromos_v3 · uniswap_v4 · ramses_v3 · algebra_v1`, 12 swaps over
   WBTC/WETH, WBTC/USDC and WBTC/USDT0. **+$1,628.97 on a $1,543.15 loan — more than the principal**, which is not a
   repeatable shape. Read it as a one-off mispricing, not a strategy; it is 94% of the day's profit and it should not
   be used to argue the market is rich.
4. **Micro-trades.** Fifteen winners borrowed **≤ $7.40** and cleared $0.01–$0.73 each. They are bots paying $0.05 of
   gas to capture a few cents. They are proof the mechanism works, not proof it pays.

**Venues that recur** (transactions touching each, out of 568):

| Venue | Txs | Console can execute? |
|---|---|---|
| Uniswap V3 | 318 | yes |
| **Uniswap V4** | **137** | **no — not in the registry at all** |
| Uniswap V2 | 127 | yes |
| Dromos V3 | 58 | yes |
| Sushi V3 | 54 | yes |
| Algebra V1 | 31 | **no — `executable: false`** |
| unknown factory | 29 | no |
| Sushi V2 | 19 | yes |
| Camelot V2 | 16 | yes |
| Curve | 11 | yes (`curve_stable`) |
| Ramses V3 | — | **no — `executable: false`** |

**This is the largest single finding in the study.** Of the 253 candidate arbitrages:

- **111 (44%) used Uniswap V4**, which the console's `venues.json` does not contain;
- **59 (23%) used a venue the console marks non-executable** (Algebra, Ramses) or an unregistered factory;
- only **101 (40%) used only venues the console can actually trade**;
- of the 22 profitable ones, only **11** used only console-executable venues.

**Pairs and fee tiers.** The volume is in the majors: WBTC/USDC at 0.05% (132), WETH/USDC as V2-style pairs with no
fee tier (131), WETH/USDC at 0.05% (102) and 0.01% (55), WBTC/USDT0 at 0.05% (47), WBTC/WETH at 0.05% (45), plus **137
Uniswap V4 pool ids left unresolved** (see §6). The exotic pairs — `PEAS`, `apOHM`, `Boop`, `GRAIL`, `HEGIC` — appear
once each, and they are where the small profitable trades actually live, not the majors.

**Leg counts.** Candidate arbitrages: median **3 swap events** (p25 2, p75 4, p90 7). 149 use exactly two venues, 104
use three or more. The winners are the same shape: 2–12 swaps, median 3.

**Do they cluster?** Almost never. **562 of 565 blocks held exactly one flash loan; the maximum in any block was 2.**
Median gap between flash loans: **93 s** (p25 24 s, p90 386 s). Busiest hours 12:00–14:00 UTC. This is not a bot war
over the same block — it is a sparse, mostly solitary activity.

**Who dominates?** Three executors account for **72.2%** of all flash-loan transactions — and it does not mean what it
looks like:

| Executor | Txs | Share | Net after costs | Profitable txs |
|---|---|---|---|---|
| `0xdeCC46a4…bCf192` | 266 | 46.8% | −$17.91 | **0** |
| `0xF3C3F14d…De12251` | 123 | 21.7% | −$8.19 | **0** |
| `0xEc6Db90d…103D5b` | 21 | 3.7% | −$39,736 | **0** |

The two busiest are **not arbitrage bots at all** — they borrow, swap once, and deposit into a lending market; their
token flow nets to zero and they only ever pay gas. **41 of 68 executors never turned a profit in 24 hours.**

**Do they follow an oracle update?** No. The ETH/USD aggregator behind `0x639Fe6ab…` answered **1,537 times** across the
window and the 5,000 blocks before it (about once every 237 blocks, ~57 s). A winning block came within 25 blocks of an answer **8%** of the time;
control blocks, **11%**. Within 5 blocks: 1% versus 3%. Winners trade *less* often right after a price update than
chance would give. Median lag: 102 blocks at a winner, 116 at a control.

**Do they follow a large swap?** Mostly no, and this surprised me. Across all 568 transactions, 49.8% had *another
transaction's* swap in one of their own pools within the previous 25 blocks (~6 s), but only **2.3% had a prior swap
worth $10,000 or more** and **0.4% one worth $50,000+**. The trigger is not a big print; it is ordinary flow through a
pool that is slightly stale.

---

## 5. Indicators, and whether they discriminate

Each was computed at the same number of winning blocks and control blocks drawn from the same window (blocks with no
flash loan at all). A signal that fires on both is not a signal.

### 5.1 Venue divergence — **measured, and it does not work**

The obvious indicator, and the one the console already implements. `WETH/USDC`, 14 pools with two priced sides,
`slot0` mid-price at block − 1, orientation and decimals normalised, then max pairwise divergence in bps.

| Threshold | Fires at winner blocks | Fires at control blocks | Lift |
|---|---|---|---|
| ≥ 5 bps | 49 of 100 (49%) | 43 of 100 (43%) | **1.14×** |
| ≥ 10 bps | 43 (43%) | 37 (37%) | 1.16× |
| ≥ 25 bps | 30 (30%) | 32 (32%) | **0.94×** |
| ≥ 50 bps | 20 (20%) | 18 (18%) | 1.11× |

Median divergence: **4.44 bps at winners, 1.13 bps at controls.** There is a small real signal at the low end and it
disappears by 25 bps, where control blocks actually fire more often. Divergence at a single fee tier is close to noise
about whether a bot traded, because most of the time it is present and nobody bothers — the trade needs the edge to
clear 6–55 bps of cost, and only a minority of divergences do. **A scanner that ranks routes by divergence will
produce exactly what the console produced: a large list and no approvals.**

### 5.2 Cost gate — **measured, and it is the binding constraint**

`bps_needed = 10,000 × (gas + premium) / notional`, computable per block from `eth_gasPrice`, the route's leg count and
the lender's premium. It fires on **every** winner (by construction: a trade that clears it is a trade worth sending)
and it is the one gate that would have said *no* to all 460 routes the console screened, because at the console's own
assumed sizes the bar is far above the divergence measured on those pairs.

### 5.3 Swap recency in the same pool — **measured, weak**

Any swap in the previous 25 blocks in the pools the transaction later used: **76% at winners, 77% at controls**.
Median blocks since the last swap in those pools: 5 at winners, 6 at controls. No separation. Recency of *any* trade
is not the trigger; that pool is simply always busy.

### 5.4 Prior large swap — **measured, slightly inverse**

A prior swap of $10,000+ in the same pool: **2.3% of all transactions**. Controls, by the same measure on their own
pools, are not distinguishable. Chasing the big print is not what these bots do.

### 5.5 Oracle-update following — **measured, null**

See §4: 8% within 25 blocks versus 11% at controls. Fires *less* than chance.

### 5.6 Depth limit after a large swap — **not measured, and I will not pretend otherwise**

This needs a quoter simulation against pool state per trade size, which is a different job from log archaeology; the
console already has that machinery (`DEPTH_MIN_FILL`, `SLIPPAGE_PROBE_USD`) and it is the one part of its screening
that is pointed at the right thing.

### Ranked shortlist

| # | Indicator | Data required | Computation | Fires on winners | Quiet on the rest | Verdict |
|---|---|---|---|---|---|---|
| 1 | **Cost gate in bps** | receipt gas, lender premium, notional | `10⁴·(gas+premium)/notional` vs pool's sized edge | 22/22 | yes, by construction | **Keep. It is the filter that decides.** |
| 2 | **Executable-venue coverage** | `venues.json` × pools in the route | route contains ≥1 pool whose venue is registered and `executable` | 11/22 profitable, 101/253 | yes | **Keep, but it shrinks the universe instead of ranking it.** |
| 3 | **Pool staleness vs its own 6 s of flow** | swap logs, 25-block run-up | blocks since last swap in this pool, in units of that pool's own median | weak | weak | Test more before trusting |
| 4 | **Venue divergence** | `slot0` per pool, per block | max pairwise mid divergence | 49% @5 bps | **no — 43% of controls** | **Do not rank on this alone.** |
| 5 | **Oracle-update following** | feed `AnswerUpdated` | blocks since last answer | 8% | 11% of controls fire | Drop |
| 6 | **Prior large swap** | swap logs | max swap USD in same pool, prior 25 blocks | 2.3% | — | Drop as a trigger |

**Strongest pair: (1) cost gate in bps × (2) executable-venue coverage.** Together they do not predict *which* route
wins — nothing in this data does — but they remove the routes that cannot win: a route whose edge cannot clear
`10⁴·(gas+premium)/notional` and that runs through a venue the executor cannot call is not a candidate, however
attractive its divergence.

---

## 6. What could not be priced, and why

- **59 of 568 transactions (10.4%)** carry at least one token with no defensible offline price: `aArbUSDCn`, three
  leveraged index tokens (`BTCBULL2X/3X`, `ETHBULL2X`), Yearn-style `pf*`/`p*` wrappers, `USDs`, `GHO`, `wstETH`,
  `LINK`, `AAVE`, `ARB`, `OHM`, `GRAIL`. They are excluded from USD statistics, not estimated.
- **ETH prices come from Chainlink**, verified by reading `description()` (`ETH / USD`, `BTC / USD`) before use; the
  ETH/USD round used was 1479.84. Stables are taken at $1 by construction. Everything else is unpriced.
- **Native ETH flows are invisible.** Gas is exact (receipt `effectiveGasPrice × gasUsed`), but a bot that pays a
  builder in ETH, or receives an ETH bribe, is not captured — transfers of ETH are not logs. For bundle-paying MEV
  this understates both cost and profit.
- **Uniswap V4 pool ids are not labelled.** 137 transactions swapped through V4; the `Swap` log carries a `bytes32`
  pool id, and resolving it to a pair needs a `PoolManager` state read that this study did not do. Those rows say
  `uniswap_v4` and leave the pair unnamed rather than guessing.
- **No call traces.** Public Arbitrum RPC exposes no `debug_traceTransaction`, so the analysis is built from logs and
  receipts. That is enough for token flows; it is not enough to see internal accounting.
- **Fee-on-transfer and rebasing** were not adjusted for. None showed up in the priced flows (WETH wrap/unwrap *is*
  handled: `Deposit`/`Withdrawal` are folded into the WETH leg), but a rebasing token would be mispriced.
- **Router/internal transactions.** For a shared router the group nets ≈ 0 by design; those 314 transactions are
  reported as their own class instead of being averaged into the bots.

---

## 7. The blunt verdict: data problem or market problem?

Both, and they are separable.

**It is not a market problem in the sense of "there is no money".** In 24 hours, 253 transactions attempted a
multi-venue arbitrage and 22 cleared their costs. Real bots do make money on Arbitrum at 0.02 gwei. The market is thin,
not absent: **+$239 net across every dedicated arb bot in a day**, with one $1,629 one-off carrying 94% of it.

**It is a market problem for $10–100, and that part is arithmetic, not luck.** At $10 the trade needs 55 bps of edge
and at $100 it needs 10 bps; the median divergence at a winning block is 4.4 bps. The bands that work in this data are
the two ends — **under $10 at a 41% hit rate, where the edge is a 300–900 bps mispricing on a thin pair rather than a
few bps of divergence, and above $10,000 at 40%, where the cost floor stops mattering.** The $10–100 band sits between
them at **3.5%**: too big for the cents-on-a-broken-pair game, too small to make a major-pair divergence worth the
gas. That is the band a $10-or-$100 bankroll lands in, and it is the worst band in the market.

**It is a data problem for the console, in three specific ways.**

1. **Its signal cannot separate winners from noise.** Divergence fires at 49% of winning blocks and 43% of control
   blocks. Screening 460 routes with it produces a ranked list of non-events; zero survivors is the correct output of
   that screen, not a bug in it.
2. **It cannot execute most of what actually wins.** 152 of 253 candidate arbs (60%) touched Uniswap V4, Algebra,
   Ramses or an unregistered factory. The console's registry marks Algebra and Ramses `executable: false` and does not
   list V4 at all. Even a perfect signal could not have traded 60% of the day's opportunities.
3. **Its cost assumption is half the real one** ($0.0271 assumed vs $0.0501 measured median), which at $10–100
   notional is the difference between a 5 bps and a 55 bps bar.

**On the standard to beat — 460 routes, 0 survivors.** If the goal is "find a trade", the honest reading of this data
is that the console is asking the wrong question. A scanner cannot find a $10 trade that clears 55 bps of cost by
looking harder at 4 bps of divergence. Either the size goes up by two orders of magnitude, or the target changes from
"majors divergence" to "one stale pair on one thin venue, harvested repeatedly" — which is what the only repeatable
winner in this day actually was: LSETH, three times, ~$86.

---

## 8. Three lines

- Every dedicated flash-loan arbitrage bot on Arbitrum One, for 24 hours, netted **+$239** — 94% of it from one
  non-repeatable trade, at a 9.6% hit rate on 229 attempts.
- The signal the console ranks on (venue divergence) does not separate winning blocks from random ones (49% vs 43%,
  and *worse* than random above 25 bps), and 60% of real attempts used a venue the console cannot execute.
- At $10 the bar is **55 bps** against a median divergence of **4.4 bps**, and the $10–100 band is the worst in the
data at a **3.5%** hit rate — the two bands that pay are under $10 (41%) and above $10,000 (40%).

**Strongest indicator pair:** cost gate in bps × executable-venue coverage.
**Fund:** nothing at $10–100. If anything, fund a **stale-thin-pair detector** (a pool whose price has drifted from its
peers and stayed there — LSETH paid three times) rather than a divergence ranker, and a venue registry that includes
Uniswap V4.
**Stop funding:** divergence-only screening, oracle-following and large-print chasing — the data rejects all three.
