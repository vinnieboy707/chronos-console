# Money policy, profitability models and untapped money

Written to be audited, not admired. Each rule names the code that enforces it. Each model states its arithmetic, the
edge it needs, and whether it is live. Each untapped lead carries the route out and the one thing it needs from the
owner. Nothing in this document signs, lends, borrows or sends: the engine does that only through its own simulated,
capped, owner-approved paths, and a dollar counts only when a receipt proves it.

## 1. Real money handling — the rules

| # | Rule | Why | Enforced by |
| --- | --- | --- | --- |
| 1 | Keys never leave the device or the cloud HSM; no private key, seed or keystore passphrase reaches a repo, a log or an email | a leaked key is a total loss | `lib/keystore.cjs`, `lib/keyagent.cjs`, `lib/safety.cjs` |
| 2 | The executor holds gas only; profit is swept to the owner | an exploited executor should cost gas, not the balance | `lib/executor.cjs`, `lib/payout.cjs` |
| 3 | A dollar is "made" only from a mined receipt; quotes and simulations are labelled | a quote dressed as profit is how traders lie to themselves | `lib/realized.cjs`, `lib/genie.cjs` |
| 4 | Every send is re-simulated in the same block before signing; a revert or a net under the floor cancels it | the gap you saw may be gone | `lib/executor.cjs`, `lib/engine.cjs` |
| 5 | Per-trade and per-day caps: the contract refuses a loan above `maxLoan[asset]`, and today's spending cap stops costs no profit pays back | the fastest way to zero is one very confident trade | `contract/ChronosFlashArbV2.sol` (`maxLoan`), `lib/spend.cjs` |
| 6 | 30% of realised profit is reserved before a payout is planned; the reserve is not trading capital | tax is a liability | `lib/payout.cjs` |
| 7 | Nothing that spends real money happens without a YES in that run | assumed consent is not consent | `tui/deploy.cjs`, `tui/payout.cjs` |
| 8 | A new route, venue or model runs in shadow until its measured net is positive | measure before you risk | `lib/mode.cjs`, `lib/shadow.cjs` |
| 9 | One ledger: every movement against a transaction hash, reconciled to the chain daily | two books is no books | `lib/realized.cjs`, `server/schema.sql` |
| 10 | Three infrastructure failures pause sends and keep shadow scanning; a crash loop goes to safe mode | a broken pipe should not be fed money | `lib/watchdog.cjs`, `lib/daemon.cjs` |
| 11 | The contract calls only allowlisted factories, routers and tokens; a new venue is an owner action | an arbitrary call target is an arbitrary loss | `contracts/v2`, `lib/allowwatch.cjs` |
| 12 | Borrowing exists only inside a flash loan that repays in the same transaction | the only safe debt cannot outlive the block | `contracts/v2` |
| 13 | Conversations, decisions, releases and errors are append-only and hash-linked; a gap is reported | unwritten history did not happen | `lib/geniehistory.cjs`, `lib/company.cjs` |
| 14 | Revenue, gas and fees are kept per trade for at least seven years; off-ramping uses a documented, KYC-compliant route | profit you cannot explain is a problem | Supabase `revenue_entries`, `reports` |

## 2. Profitability models

| Model | Arithmetic | Edge needed | Live |
| --- | --- | --- | --- |
| Flash-loan DEX arbitrage | `net = size × gap − premium − gas − slippage` | a same-chain gap larger than fees and gas | yes |
| Multi-leg cycles (2–5) | `net = size × (Π rate − 1) − fees − gas` | a cycle whose product of rates exceeds 1 | yes |
| Stablecoin peg dislocations | `net = size × \|1 − price\| − fees − gas` | a stable away from $1 across two venues | yes |
| Competitor-flow research | not a trade: which route shapes keep profit after gas | knowing what actually wins here | yes |
| CEX–DEX basis | `net = size × (cex − dex) − 2 taker fees − transfer − gas` | a basis larger than both fees plus the transfer | no — needs a read-only exchange key |
| Perpetual funding basis | `net = size × funding × periods − carry cost − fees` | persistently positive funding, hedgeable without margin calls | no — needs perp read access |
| Liquidation keeping | `bonus = repaid × bonus − gas − slippage` | a position under its health factor, seen before the bots | no — needs mempool access |
| JIT liquidity (Uni V3) | `fees in the block − gas − intra-block IL` | a large swap you can see before it lands | no — same mempool dependency |
| Idle-capital yield | `idle stable × supply APY × days / 365` | none: it is the risk-free alternative | no — needs an owner decision |

Each model's machine-readable form (formula, needs, untapped note, next command, ask) is `lib/moneypolicy.cjs`; the
genie renders it with `chronos genie money`, and the hive's money-models cell reads the same table, so the answer to
"what else could make money here?" is the same in the terminal and in the hive. The TUI and the daily email report the
engine's own briefing (`lib/genie.cjs` sections), not this table.

## 3. Untapped money, honestly

A lead is either **measured** (a number from the state) or **unmeasured** (and it says which read would measure it).
There are no invented dollar amounts.

Measured examples: stablecoins idle in the wallet while the same dollar could be supplied to Aave; ETH above the gas
reserve doing no work; no AI key (cheap reasoning left on the table); no allowlisted venue (the contract cannot trade at
all). Unmeasured examples: CEX–DEX basis, perpetual funding. The full set with the route out and the ask is
`chronos genie money`.

## 4. What the owner must decide

1. One read-only exchange key, to measure CEX–DEX basis for a week.
2. Perp read access, to measure funding for 14 days.
3. Whether any idle stable may be supplied, and how much stays liquid.
4. A mempool endpoint, if liquidation keeping is worth the gas ceiling it implies.
5. A reviewer other than Genie, for the independent audit that 10/10 requires.
