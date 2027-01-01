# VOCABULARY — the normative words of Chronos

This file is **normative**. Where it and a comment, a label, an alert or a doc disagree, this file wins and the other is
a bug. Where this file and the *code* disagree, one of the two is wrong and the disagreement is a release blocker — the
gate (§ Enforcement) is what decides.

Two rules govern every entry:

1. **One word, one meaning.** A second meaning for a defined word is a defect, even when it is convenient.
2. **A number carries its scope.** `net` alone is meaningless; `net (per route, at block N)` is a fact. Any UI string,
   log line or alert that prints a quantity must name the unit and the scope, or it is not allowed to print it.

**On-chain** here means: the definition is only satisfied by state that a node will confirm — a block, a receipt, a
`eth_call` at a stated height, an emitted event — not by a local calculation that has not been checked against the chain.
Every entry below states its anchor. An entry whose anchor cannot be produced is *unknown*, and unknown is said out loud
(`CHRONOS_TRUTH_STRICT=on`), never filled in.

---

## Index

| # | Word | Scope | Produced by | Anchor |
|---|---|---|---|---|
| 1 | gap | per route, per block | `lib/scan.cjs`, `lib/costbreak.cjs` | quotes at one block |
| 2 | ready | per subject (qualified only) | `lib/scan.cjs`, `tui/app.cjs`, `MASTER-FILES.md` | the subject's own proof |
| 3 | executable | per venue | `lib/scan.cjs:49` | contract adapter exists |
| 4 | approved | per candidate | `lib/scan.cjs:262` | every gate passed |
| 5 | net | per route (expected) / per tx (realized) | `lib/moneypolicy.cjs:26`, `lib/executor.cjs:134` | receipt for realized |
| 6 | floor | per route, per scan | `MIN_NET_PROFIT_USD` | none — a policy |
| 7 | legs | per route | `lib/config.cjs`, `lib/catalog.cjs:254` | contract's leg limit |
| 8 | venue / market / pool | per object | `venues.json`, `lib/scan.cjs` | the pool address |
| 9 | scan / cycle / episode | per pass / per route / per run | `lib/scan.cjs:262`, `lib/mode.cjs` | block height |
| 10 | candidate / opportunity | per route | `lib/scan.cjs:226` | simulation |
| 11 | mode (SHADOW / LIVE / held) | per engine, per moment | `lib/mode.cjs:49-71` | sends or no sends |
| 12 | blocker | per candidate | `lib/scan.cjs:287` | none — a label |
| 13 | problem / alert / incident | per condition | `lib/health.cjs`, `lib/resolver.cjs` | none — operational |
| 14 | seal | per release | `lib/integrity` / `chronos seal` | hashes |
| 15 | publish vs deploy | per artifact | `bin/chronos.cjs`, release service | tx hash vs receipt |
| 16 | build / archive / install | per artifact | `lib/build.cjs` | seal match on extract |
| 17 | probe / counterpart / real check | per verification | `contract/`, gate, `verify-real` | source↔bytecode↔deployed |
| 18 | strict / truth | per statement | `lib/foresight.cjs:16` | unknown stated, not guessed |
| 19 | owner / operator / executor | per address | contract, `.env` | `owner()`, `operators()` |
| 20 | stage vs step | per ladder | `lib/profit.cjs:4`, `lib/milestones.cjs:2` | none — progress only |
| 21 | settled | per transaction | `lib/realized.cjs` | receipt status + block |
| 22 | reconciled | per realized figure | `lib/realized.cjs`, `lib/vpaudit.cjs` | receipt event + gas |
| 23 | drawdown | per UTC day, realized only | `lib/mode.cjs`, `lib/policies.cjs:49` | realized losses |
| 24 | failLoud | per money path | `lib/config.cjs`, `bin/chronos.cjs:90` | refusal + exit code |
| 25 | unresolved | per condition | `lib/resolver.cjs`, `OPEN-WORK.json` | none — a state |
| 26 | shipReady | per release | `lib/shipready.cjs`, gate step `ship-ready` | four proofs, re-run |
| 27 | strict mode | per file, per module, per tree, at one commit | `lib/strict.cjs`, `chronos strict` | the audit's own output at that commit |
| 28 | slippage | per leg, per quote | `lib/executor.cjs`, `MAX_SLIPPAGE_BPS` | quoted price vs realised fill |
| 29 | price impact | per leg | `MAX_SLIPPAGE_BPS`, `lib/policies.cjs:47` | the quote's own depth |
| 30 | gas ceiling | per moment | `GAS_CEILING_GWEI`, `lib/policies.cjs:42` | the gas price read at that block |
| 31 | priority fee | per send, per round | `lib/executor.cjs:91`, `LIQ_PRIORITY_MULT_BPS` | the bid the round ordered by |
| 32 | health factor | per account, per block | `LIQ_WATCH_HF`, `lib/liqpolicy.cjs:21` | `getUserAccountData` |
| 33 | close factor | per account, per call | `LIQ_CLOSE_FACTOR_BPS` | the protocol's own cap |
| 34 | liquidation bonus | per reserve | `lib/liqpolicy.cjs:14` | the reserve configuration |
| 35 | collateral | per account, per reserve | `lib/liqpolicy.cjs:87` | `getUserReserveData` |
| 36 | kill switch | per engine, per moment | `lib/indicators.cjs:102` | the operator's own stop input |
| 37 | fail closed | per money path | `lib/daemon.cjs:43` | the refusal and its exit code |
| 38 | bid share | per send | `EXEC_TIP_SHARE_BPS`, `lib/executor.cjs` | the receipt's effective gas price |
| 39 | size bound / in-cap size | per route, per scan | `lib/scan.cjs` (`sizeBound`, `inCap`) | quotes at one block |
| 40 | race telemetry | per send | `lib/racetel.cjs`, `data/race.jsonl` | the receipt's block and position |
| 41 | day cap | per host, per UTC day | `lib/daycap.cjs` | the call counter on this device |
| 42 | escaped / ambiguous planted bug | per planted bug | `test/mutate.cjs` | the file on disk |
| 43 | legacy key agent | per device | `lib/keyagent.cjs` (`legacyStatus`) | its socket answering `status` |
| 44 | complete | per project, component or item, at one commit | `test/vocabulary.test.cjs`, `scripts/conformance-check.mjs` | the full check's exit 0 result at that commit |

**Words 28–37 are shared with the keeper.** They arrived with the liquidation bid (`lib/liqpolicy.cjs`) and the executor, and their definitions here are the same meaning as `docs/VOCABULARY.md` in the aave-keeper-base repository. A change to one is a change to both in one commit series.

---

## 1. gap

**Definition.** A **gap** is a measured price discrepancy on one closed route, expressed in basis points, from quotes
taken **at a single block height**, after every leg's swap fee and price impact, and **before** the flash-loan premium,
gas and tax reserve. A route has a gap only if every leg has a quote at that height; a route with one missing quote has
**no gap**, not a zero gap.

**Scope.** One route, one block. Not a property of a pool pair in general, and never a daily figure.

**Anchor.** Two or more `eth_call` quotes on the same block against the same pool state.

**Banned for this meaning.**
- *coverage gap* → say **blind spot**: a pool or market the scanner never quotes (`lib/moneypolicy.cjs:27`).
- *balance gap* → say **audit mismatch**: Blockscout and your node disagreeing about a balance (`lib/vpaudit.cjs:56`).
- *real gap* (as used in `lib/tempo.cjs:4,27`) → say **sub-floor positive route**: `net > 0` but `net < floor`. It is a
  route, not a kind of gap.
- `gap` as a spacing parameter (`tui/widgets.cjs:36`) → say **gutter**.

**Drift to fix.** `lib/tempo.cjs` prints "a real gap"; three unrelated meanings share the word across `vpaudit`, `tempo`
and `moneypolicy`.

---

## 2. ready

**Definition.** **`ready` is not a state of the engine and may never appear alone.** It is a predicate about a named
subject, and the canonical form always names the subject:

| Canonical form | Means exactly | Proof required |
|---|---|---|
| `routeReady` | this route is quotable at the current block | a quote at that block |
| `executorReady` | the executor address is set on-chain as an operator **and** holds gas above `GAS_CEILING_GWEI`'s cost | `operators(addr)` + balance |
| `keyPresent` | a credential exists in settings | file read |
| `keyVerified` | that credential was accepted by the real service **now** | a live authenticated call |
| `releaseReady` | the seven-part Definition of ready in `MASTER-FILES.md` | the gate, at the pushed commit |

`keyPresent` is **not** `keyVerified`; the UI already distinguishes them (`tui/setup.cjs:145,156`) and must keep doing so.

**Scope.** Per subject, at a moment. Never global.

**Anchor.** The predicate's own proof: `operators(addr)` and a balance for `executorReady`, a quote at the current block for `routeReady`, and the gate at the pushed commit for `releaseReady`; `test/vocabulary.test.cjs` refuses the bare field.

**Banned.** Bare `ready`, `READY` as a status pill, and `ready for <service>` unless the sentence also says the service is
not run by this console.

**Drift to fix.** Four live meanings today: executor `ready` (`tui/app.cjs:295`), setup `ready for` (`tui/setup.cjs:145`), `bridge.ready` as a promise (`lib/walletbridge.cjs:54`), `d.brain.ready` (`lib/vpagent.cjs:34`). The fifth — the route flag — is fixed: `legs[].ready` in `lib/scan.cjs` is now `routeReady`, and `test/vocabulary.test.cjs` refuses the bare field if it returns.

---

## 3. executable

**Definition.** **Executable** is a property of a **venue** (or a market on it): the deployed contract's router has an
adapter for that venue and kind, so a swap through it can be encoded at all. It says nothing about price, liquidity or
profit.

**Scope.** Per market, per deployed contract. It is a capability bit, set once per contract version.

**Anchor.** The adapter is present in the deployed bytecode (`legMode(contract, market) !== 'none'`, `lib/scan.cjs:49`).

**Banned.** `live`, `ready` or `can send` for executable — those are `sendable` or §2 predicates, and executable says nothing about price or timing.

**Not this word.** "Can be sent right now" is **`sendable`**: executable *and* within the leg limit *and* approved *and*
gas present. `NOT_EXECUTABLE` and the blocker "venue not executable" refer to this venue bit only.

**Drift to fix.** `lib/scan.cjs:210` writes `legs[].executable` from a per-leg `ready` computation — that field is
`sendable` and must be renamed before the next release that touches it.

---

## 4. approved

**Definition.** **Approved** describes a **candidate** that has passed every gate, in order: price impact ≤
`MAX_SLIPPAGE_BPS` per leg, gas ≤ `GAS_CEILING_GWEI`, flash liquidity available on the chosen lender, both venues
executable, and `net ≥ floor`. Approved means *eligible to be simulated, and in LIVE, sent* — nothing more.

**Scope.** Per candidate, per scan. `approved` is always ≤ `optimised` in the same scan (`lib/scan.cjs:262`).

**Anchor.** Approved candidates are simulated against the real contract before any send; a candidate that fails that
fresh simulation is no longer approved.

**Banned.** `approved` as a synonym for profitable (`tui/app.cjs:57` aliases `profitable` to `filter(c => c.approved)`).
Profit is `net`, and profit that exists is `netRealized`.

**Human consent is a different word:** **confirmed** — a person typed YES at a prompt (`tui/deploy.cjs`, `tui/payout.cjs`).
No automated path may set `confirmed`.

**Drift to fix.** The `profitable` alias at `tui/app.cjs:57`.

---

## 5. net

**Definition.** Two numbers, never one word:

- **`netExpected`** — the value of `net = size × gap − flash premium − gas − slippage` (the strategy's own formula in
  `lib/moneypolicy.cjs:26-42`), in USD at the quote block's ETH price, **before** the tax reserve.
- **`netRealized`** — for a confirmed transaction, `profitUsd − gasUsd` (`lib/executor.cjs:134`). It exists only when a
  receipt exists.

**Scope.** `netExpected`: per route, per block. `netRealized`: per transaction, permanent.

**Anchor.** `netExpected` is a calculation and must be labelled as one. `netRealized` requires `status === 'success'` and
the `Arbitrage` event's profit.

**Banned.** Bare `net` in UI, logs, alerts and docs. A reverted transaction has `netRealized = −gas`, and calling that
"a loss on the trade" is wrong: the trade never happened, only gas was spent (`lib/executor.cjs:138`).

**Drift to fix.** Panels print `net` and `net after every cost` (`tui/app.cjs:462`) without saying expected or realized.

---

## 6. floor

**Definition.** The **floor** is `MIN_NET_PROFIT_USD`: the smallest `netExpected` a single route may have and still be
approved. It is a per-route policy, not a target and not an average.

**Scope.** Per route, per scan. There is **no daily floor**. A daily ambition is `dailyGoal` and must never be called a
floor.

**Anchor.** None — it is a setting, so it must never be presented as a market fact. "Your floor is $0.35, $0.68 to go"
means one route is $0.68 short of the setting.

**Banned.** `floor` for anything else, including `Math.floor` in prose and "profit floor" as a blocker name (the blocker
is `below floor`).

---

## 7. legs

**Definition.** **Legs** is the number of swaps in one route: one leg = one edge = one swap on one market. Valid range is
**2 to 5**, the lower and upper bound enforced by `SCAN_MAX_LEGS` (`lib/catalog.cjs:254`) and the upper bound finally
capped by what the deployed contract accepts (5 on v2, 4 on older).

**Scope.** Per route.

**Anchor.** The contract reverts a route with more legs than its loop accepts; the cap is a property of deployed bytecode.

**Banned.** `hop` (say leg), and `legs` for the *structure* — the ordered list is `edges`. `legs: 3` is a count;
`edges` is the array.

---

## 8. venue / market / pool

**Definition.** Three objects, in a strict containment:

- **venue** — a protocol or exchange this console can trade on (Uniswap v3, Sushi, Camelot…), identified by `venueId`.
  A venue has adapters, fees and a kind.
- **market** — one tradable pair on one venue (`m.id`), with a kind (v2, v3, curve, …). A market belongs to exactly one
  venue.
- **pool** — the on-chain contract holding the liquidity behind an AMM market, identified by address. A CEX venue has no
  pool; an aggregator market has many.

**Scope.** Per object, stable across scans.

**Anchor.** The pool address, and the venue's router/adapter in the deployed bytecode.

**Banned.** `pool` for a market, `market` for a venue, and `pair` as a noun for either.

---

## 9. scan / cycle / episode

**Definition.** Three time scales, nested:

- **scan** — one complete pass: enumerate markets, quote, screen, optimise, approve, record. A scan has a start time and a
  block height. One scan may take seconds; a stale scan is an incident.
- **cycle** — one candidate route evaluated *within* a scan. "113,680 cycles checked last scan" counts routes, not passes.
- **episode** — a contiguous run of scans in one mode, from entering a mode to leaving it. Mode changes end an episode.

**Scope.** scan = per pass; cycle = per route; episode = per mode-run.

**Anchor.** A scan's block height. A cycle has no anchor of its own — it inherits the scan's.

**Banned.** `loop`, `tick`, `iteration` for any of the three; `cycle` for a scan (the UI says "cycles checked" and must
keep meaning routes).

---

## 10. candidate / opportunity

**Definition.**

- **candidate** — a route that survived enumeration and screening and was optimised for size (`lib/scan.cjs:226`). Every
  candidate has a `netExpected`.
- **opportunity** — a candidate that is **approved**. If it is not approved it is a candidate and nothing more.

**Scope.** Per route, per scan.

**Anchor.** Simulation against the deployed contract.

**Banned.** `signal`, `setup`, `play`, `trade idea`. A candidate that fails a gate is described by its **blocker**, never
as "a weak opportunity".

---

## 11. mode (SHADOW / LIVE / held / starting)

**Definition.** The engine is in exactly one of four states, and **"safe mode" is not a fifth**:

- **starting** — first scan not finished; nothing is sent.
- **SHADOW** — every approved candidate is simulated against the real contract; nothing is sent.
- **LIVE** — approved candidates whose fresh simulation clears the floor are sent; everything else keeps simulating.
- **held** — a LIVE engine suspended with a stated `heldWhy` until `heldUntil`; behaviour is SHADOW's.

**Safe mode is SHADOW with a reason** (`heldWhy`, `lib/mode.cjs:52-53`). It must never be reported as a separate mode, and
"safe" must never be used as a status.

**Scope.** Per engine, per moment. Transitions are recorded with time and reason.

**Anchor.** Whether a transaction was broadcast. SHADOW's anchor is the absence of sends with simulation present.

**Banned.** "safe mode" as a mode or a status (say **held**, with its `heldWhy`); `paused` for held — paused is the contract's own switch; `off`.

---

## 12. blocker

**Definition.** The **single highest-priority reason** a candidate was not approved, drawn from a **closed set of seven**:
`profit floor`, `price impact cap`, `venue not executable`, `gas ceiling`, `flash liquidity`, `too many legs`, `other`
(`lib/scan.cjs:287`).

**Scope.** Per candidate. The **top blocker** of a scan is the bucket that blocked the most candidates.

**Anchor.** None — a label. It must never be presented as a measurement.

**Rule.** Adding an eighth blocker requires a changelog entry and a gate check, because every dashboard and alert
aggregates on these seven strings.

**Banned.** Free-text reasons in the position of a blocker; `blocked by` for anything that is not one of the seven.

---

## 13. problem / alert / incident

**Definition.** Three levels of the same condition, never interchangeable:

- **problem** — a health check that is currently failing, with a stable id (`lib/health.cjs`), e.g. `profit-stage:2`.
- **alert** — one notification emitted about a problem (or about an event that is not a problem, like "engine back").
  Alerts are countable and timestamped.
- **incident** — a problem that is open, has outlived its retry ladder and has been escalated for a human
  (`lib/resolver.cjs`). **"Needs you"** is the subset of incidents whose remedy is an owner action.

**Scope.** problem = per check; alert = per emission; incident = per unresolved escalation.

**Anchor.** `lib/health.cjs` for a failing check and its stable id, the alert record for one emission, `lib/resolver.cjs` for an escalated incident.

**Banned.** `issue`, `warning`, `error` for any of the three, and `incident` for a condition that resolved itself.

**Drift to fix.** The daily report prints "Problems", "IMPORTANT (critical alerts)" and "Needs Vincent" for overlapping
sets without stating the relation.

---

## 14. seal

**Definition.** A **seal** is the recorded set of SHA-256 digests of every sealed code file plus the seven vendored
libraries, with a timestamp and a version. **Verifying** recomputes them. A mismatch is a hard failure, not a warning.

**Scope.** Per build/release. `187 code files + 7 libraries match the seal from <timestamp>` is the canonical report.

**Anchor.** Content hashes. Nothing about a seal is on-chain, and a seal must never be described as proving safety —
only integrity against the recorded state.

**Banned.** `checksum`, `hash check`, `signature` for a seal (no key signs it), and `verified` for a file that changed
after sealing.

---

## 15. publish vs deploy

**Definition.**

- **deploy** — put code where it acts: a contract on chain, the site, the worker. **A contract deploy is an on-chain
  transaction with a hash**; the site and worker deploys are hosting operations.
- **publish** — hand a built archive to the release service so that devices can install it. Publishing touches no chain.

**Scope.** deploy = per artifact; publish = per version.

**Anchor.** deploy→tx hash and receipt. publish→release-service receipt and version.

**Banned.** "deploy the app" for publishing; "publish the contract" for deploying; `release` as a verb for either (the
noun `release` means a version that has been built, sealed and published).

---

## 16. build / archive / install

**Definition.**

- **build** — produce a `.tgz` from the sealed tree, excluding every `.env` variant except `*.example`
  (`lib/build.cjs`).
- **archive** — that `.tgz` file itself.
- **install** — what a device does with an archive: extract, verify the seal, keep the device's settings and data.

**Scope.** per version.

**Anchor.** The seal match after extraction. An archive that installs without matching its seal is not installable.

**Banned.** `package` (npm already means something else), `bundle` for an archive, `update` for install.

---

## 17. probe / counterpart / real check

**Definition.** Three independent verifications:

- **probe** — run the contract source against a local EVM and compare the resulting behaviour and bytecode with the
  recorded build (`contract/`, `contracts/v3/`, `test/contractv3.test.cjs`).
- **counterpart** — a test stand-in that must correspond to something real; the gate fails if a stand-in has no real
  counterpart.
- **real check** — a `verify-real` call to the live service (RPC, Aave, Blockscout, KMS, portal, webhooks), producing pass,
  fail, or **not run**.

**Scope.** probe = per contract build; counterpart = per stand-in; real check = per service, per run.

**Anchor.** `test/contractv3.test.cjs` for a probe, `chronos provenance` for the artifact-versus-source comparison, `counterparts.json` and the `counterparts` gate step for a stand-in, `chronos verify-real` with its not-run state for a real check.

**Banned.** `mock` (say stand-in), `test` for a real check, and **"passed" for a check that was not run** — not-run is
reported as not run.

---

## 18. strict / truth

**Definition.** `CHRONOS_TRUTH_STRICT=on` is an **invariant, not a mode**: every statement the system makes about the
world is either anchored (a block, a receipt, a call, a file that exists) or explicitly labelled unknown. A guessed
number, a filled-in default presented as a measurement, and a stale value presented as current are all violations.

**Scope.** Every output — UI, logs, alerts, docs, reports.

**Anchor.** The statement's own evidence, cited.

**Banned.** "assumed", "probably", "should be" in any status line; `off` may only be used for diagnosis and must be
recorded as a violation while it is off.

---

## 19. owner / operator / executor

**Definition.** Three different addresses with three different powers:

- **owner** — the address that can change the contract (set operators, change payout, tax). Cold; not used to trade.
- **operator** — an address the contract permits to start a trade: `operators(addr) === true`.
- **executor** — the wallet that signs and pays gas, and therefore **must be an operator**. Its ETH balance is the gas
  budget.

**Scope.** Per address, permanent until changed on-chain (`owner()`, `operators()`).

**Anchor.** `owner()` and `operators(addr)` read at a block.

**Banned.** `admin` (say owner), `signer` (say executor for this wallet; `signer` only where the code truly abstracts
key custody), and `wallet` when the role is what matters.

---

## 20. stage vs step

**Definition.** Two ladders that must never be confused:

- **stage** — one of **exactly 7**, from `lib/profit.cjs:4-11`, measuring whether this console can make money: settings
  and keys → live scanner → net-positive routes → GO verdict → shadow test → live execution → verified on-chain profit.
  Printed only as `stage N of 7`. Stage 7 is the only thing that means "profiting".
- **step** — one of **exactly 8**, from `lib/milestones.cjs:2`, the road to cash: each is a deployment milestone the VP
  verifies and re-verifies, printed as `Step N of 8`. A step that was verified and stops holding raises
  `✗ Step N no longer holds` (`lib/milestones.cjs:116`).

**Scope.** stage = readiness of the console; step = progress of the launch. They advance independently.

**Anchor.** `lib/profit.cjs` for the 7 stages, `lib/milestones.cjs` for the 8 steps, and the `of 7` / `of 8` strings that `test/vocabulary.test.cjs` refuses to let drop.

**Banned.** Bare `stage` or `step` without `of 7` / `of 8`; `phase` or `milestone` for a stage; `stage` for a deployment step.

**Rules.**
1. The word carries the number: `of 7` for stage, `of 8` for step. A bare "step 2" or "stage" in an alert is a defect.
2. No third word — not `phase`, not `level`, not `milestone` for a stage.
3. Alerts must name the ladder they come from, because the two contradict each other legitimately: today a step can stop
   holding while its stage is still met.

**Drift to fix (blocking).** The UI renders both ladders (`PATH TO PROFIT`, `Road to cash`) and the alert stream mixes
`✗ Step N no longer holds` with `NOT PROFITING · stage N of 7` (`lib/health.cjs:29`) with no ladder name on the milestone
alert.

---

## 21. settled

**Definition.** A transaction is **settled** only when all three hold: a receipt exists, `receipt.status` is `success`, and
the receipt's block is known. Before the receipt it is **broadcast**; a receipt whose status is not `success` is
**reverted**, and a reverted transaction is never settled — only gas was spent.

**Scope.** Per transaction, permanent once the receipt exists.

**Anchor.** The receipt (`lib/realized.cjs`): status, block, `gasUsed × effectiveGasPrice`.

**Banned.** `confirmed` for on-chain settlement (confirmed is a person's YES, §4); `done`, `final`, or `complete` for a
broadcast transaction; `settled` for a simulation or a quote.

## 22. reconciled

**Definition.** A realized figure is **reconciled** when it is recomputed from the receipt alone — the profit from the
receipt's `Arbitrage` event, the gas from the receipt's own `gasUsed × effectiveGasPrice` — and both components are
finite. A figure that needs a number the receipt does not carry is **not reconciled** and must not be printed as
realized. When a chain balance and a reconciled figure disagree, the disagreement is an **audit mismatch**
(`lib/vpaudit.cjs`), never a rounding note.

**Scope.** Per realized figure, per transaction.

**Anchor.** The receipt and its event, at the receipt's block.

**Banned.** `verified` for reconciled (verified belongs to real checks, §17); `synced`; `estimated` for a reconciled
figure.

## 23. drawdown

**Definition.** **Drawdown** is the realized loss inside one UTC day: the day's gas losses plus any realized negative
net, and `0` when nothing was lost. It is measured from receipts, never from expected values. `MAX_DAILY_DRAWDOWN_USD`
bounds it, and a breach returns LIVE to SHADOW (`lib/mode.cjs`).

**Scope.** Per UTC day, per engine, realized only.

**Anchor.** The day's receipts.

**Banned.** drawdown for an expected or simulated loss; `stop loss` for it; drawdown for a single trade's loss.

## 24. failLoud

**Definition.** A money path **fails loudly** when it refuses the action, names the exact fix and exits non-zero instead
of substituting a value. A money path is any code that prices, approves, signs, sends, settles or pays. `failLoud` is the
only permitted failure mode there: a caught error that returns `0`, `null` or a default is a defect, not resilience.

**Scope.** Per money path, per call.

**Anchor.** The refusal and its exit code — `lib/config.cjs` (a missing or non-numeric money setting refuses to start),
`bin/chronos.cjs:90` (a raw signing key exits **78** before any prompt), `lib/strict.cjs` (`mustParseJson` throws).

**Banned.** `safe default`, `best effort`, `fall back to 0`, and `graceful` for a money path; a caught money error with
no output.

## 25. unresolved

**Definition.** A condition is **unresolved** while it is open with no remedy applied: an incident before escalation
resolves it, an open ledger item, or a check that could not run. **Not run** is unresolved, never passed (§17).
`shipReady` requires zero.

**Scope.** Per condition, until a remedy is recorded.

**Anchor.** `lib/resolver.cjs` (incident state), `OPEN-WORK.json` (item state), `lib/realcheck.cjs` (`not run`).

**Banned.** `pending` for unresolved work — pending is a transaction without a receipt (§21); `known issue`; `later`.

## 26. shipReady

**Definition.** **shipReady** is a claim about a release, true only when all four hold, each re-run at the commit being
shipped:

1. every shipped file parses;
2. the audit is fresh — `vocabulary`, `openwork`, `install`, `counterparts` and the full suite ran in this gate, never an
   inherited pass;
3. zero unresolved items and zero open blocking ledger items;
4. the seal names the version `package.json` ships.

One failing condition makes the claim false. There is no "shipReady except": a release is shipReady or it is not, and
the gate step `ship-ready` is what decides (`lib/shipready.cjs`).

**Scope.** Per release, per commit.

**Anchor.** The gate's own output at that commit.

**Banned.** `ready to ship`, `ship-ready` and `good to go` as opinions; `ready` alone (§2).

---

## 27. strict mode

**Definition.** **strict mode** is the standard a file, a module or the whole tree is scrutinised against, and it is the
strictest standard this repository can state: no errors, no syntax errors, nothing unresolved, everything prepared to
the most rigorous requirements it can name. A tree is in strict mode only when all four hold, each measured at the
commit being judged:

1. **the directive first** — every CommonJS file opens with `'use strict'` as its first statement, the directive the
   language honours; a directive after code is a comment that does nothing.
2. **no syntax errors** — every file parses, or it is not in strict mode; a file that cannot be loaded ships nothing.
3. **exact resolution** — every relative require names exactly one existing file, with its extension, inside the
   console: no probing, no guess, no path out of the tree.
4. **no silent failure** — no empty catch, no empty `.catch`, no empty `'error'` listener, and no generated code
   (`eval`, `new Function`) that no audit has read.

`chronos strict` decides it (`lib/strict.cjs`): one finding per file and line, each printing how it is resolved, and a
non-zero exit as soon as any finding exists. A stated reason (`catch (e) { /* gone */ }`), a counted failure
(`noteSuppressed`) or a written waiver (`// strict-allow: <rule> — <why>`, printed with the report) is a decision; a
blank comment is not, and a waiver whose rule no longer fires is itself a finding. A finding is **never waived** by
silence and never downgraded to a warning. **Strict mode is a measurement, never a claim**: nobody declares it, the audit
reports it, and `test/strict.test.cjs` proves the audit catches every rule it enforces. It is not §18's truth invariant
(that is about anchored statements) and it is not the whole release gate — it is the gate's own first standard, and
`shipReady` (§26) still requires the gate to run at that commit.

**Scope.** Per file, per module, per tree, at one commit.

**Anchor.** `lib/strict.cjs` (`audit`, `resolve`), `chronos strict`, the gate's `syntax` step, `test/strict.test.cjs`.

**Banned.** `strict-ish`, `mostly strict`, `strict but`; `lint clean`, `no warnings` and `looks fine` as claims of
strict mode; any unqualified `strict` as a status word (say **strict mode**, so it is never confused with §18's
`CHRONOS_TRUTH_STRICT`).

---

## 28. slippage

**Definition.** **Slippage** is the difference between the price a leg was quoted at and the price it actually filled at, in basis points, for one leg of one route. It is a cost of the fill, not a property of the market.

**Scope.** Per leg, per quote, at the block the fill happened.

**Anchor.** The quote at that block and the fill in the receipt for the same leg.

**Banned.** Slippage for price impact alone (§29); `slippage` as a tolerance setting name — the setting is `MAX_SLIPPAGE_BPS`, a cap.

## 29. price impact

**Definition.** **Price impact** is the part of slippage the trade causes itself by moving the pool, in basis points, read from the quote's own depth. `MAX_SLIPPAGE_BPS` caps it per leg: a leg above the cap is a blocker (`price impact cap`), never an approved trade.

**Scope.** Per leg, per quote.

**Anchor.** The quote's reserves at that block.

**Banned.** Price impact for the whole route's cost, and `impact` as a synonym for `net`.

## 30. gas ceiling

**Definition.** **Gas ceiling** is the setting `GAS_CEILING_GWEI`: the highest gas price at which a candidate may be sent. Above it the engine stands by and says so (`STANDBY_GAS_WAIT`); it does not send cheaper or wait silently.

**Scope.** Per moment, against the gas price read for that moment.

**Anchor.** `lib/policies.cjs:42` and the gas price read that decided it.

**Banned.** `max gas`; `gas limit` for this (the limit is compute, the ceiling is price).

## 31. priority fee

**Definition.** **Priority fee** is the part of the fee that orders a transaction inside one round — on Arbitrum each 125 ms round is ordered by it — and it is the only part that is a bid. The base fee is a protocol tax and is not a bid.

**Scope.** Per send, per round.

**Anchor.** The bid in `lib/executor.cjs:91` and the receipt's effective gas price.

**Banned.** `tip` alone; `gas price` for the priority fee (say which part).

## 32. health factor

**Definition.** **Health factor** is the protocol's own ratio for one account, in 18 decimals: collateral value at the liquidation thresholds over debt value. Below `1e18` a liquidation is permitted; `LIQ_WATCH_HF` is the point an account enters the watch list. It is the protocol's number, never one this console recomputes.

**Scope.** Per account, per block.

**Anchor.** `getUserAccountData` at that block.

**Banned.** `safety`, `risk score`, and `ready` for a health factor above 1.

## 33. close factor

**Definition.** **Close factor** is the largest share of one borrower's debt that one liquidation call may repay, in basis points: 5000 (50%) above health factor 0.95, 10000 below it. `LIQ_CLOSE_FACTOR_BPS` is the setting; the protocol's own cap wins when they differ.

**Scope.** Per account, per call.

**Anchor.** The protocol's cap, read with the account's health factor.

**Banned.** `max repay` as the word; close factor as a percentage of collateral.

## 34. liquidation bonus

**Definition.** **Liquidation bonus** is the premium, in basis points over the debt repaid, that the liquidator receives as collateral. It is read per reserve (5% to 10% on the reserves this console meets) and is never a constant.

**Scope.** Per reserve, at the block read.

**Anchor.** The reserve configuration at that block.

**Banned.** `reward`, `discount` (it is a premium over debt), and a hardcoded 5%.

## 35. collateral

**Definition.** **Collateral** is the asset an account supplied to the protocol that secures its debt, per reserve. The bid's `grossBonusUsd` is the collateral seized minus the debt repaid, before gas.

**Scope.** Per account, per reserve.

**Anchor.** `getUserReserveData` for the account and that reserve, at the block.

**Banned.** `balance` for collateral (a balance is not pledged), and collateral for this console's own funds.

## 36. kill switch

**Definition.** **The kill switch** is the operator's own stop: a value the person sets that no automation may clear, reported as indicator F38. It is not the engine's `held` state (§11), which automation may set, and clearing it is always a person's act.

**Scope.** Per engine, per moment, until the operator clears it.

**Anchor.** The operator's input, as recorded for indicator F38 (`lib/indicators.cjs:102`).

**Banned.** `pause` for the kill switch; `safe mode`; any automatic path that sets or clears it.

## 37. fail closed

**Definition.** **Fail closed** is the rule that a money path refuses the action when a precondition cannot be checked: no send, no substitution, a named fix and a non-zero exit. It is the same rule as `failLoud` (§24) seen from the control's side. `lib/daemon.cjs:43` is the canonical example: a raw signing key in the environment stops the process before any signing work.

**Scope.** Per money path, per call.

**Anchor.** The refusal and its exit code.

**Banned.** `best effort`, `graceful`, `safe default`, and a caught error that continues with a default value.

## 38. bid share

**Definition.** **Bid share** (`EXEC_TIP_SHARE_BPS`) is the share of a trade's **gross** profit offered as priority fee (§31), at least `EXEC_TIP_MIN_GWEI` per gas, never more than the surplus above the floor (§6) and never more than today's gas-loss room. Since 2.11.1; before, the same setting was a share of the surplus above the floor (default 5000). A value set under the old meaning is kept and named once by `chronos upgrade-notes` after an install.

**Scope.** Per send.

**Anchor.** The bid in `lib/executor.cjs` and the receipt's effective gas price.

**Banned.** `tip share` for the surplus meaning; `share of profit` without saying gross.

## 39. size bound / in-cap size

**Definition.** **Size bound** is the limit the chosen size of an optimised route sat on: `ladder-top`, `ladder-bottom`, `contract-cap`, `lender-liquidity`, or none inside the ladder. **In-cap size** is the largest size a route refused only by the price impact cap could take inside that cap, measured, never sent.

**Scope.** Per route, per scan.

**Anchor.** The quotes of that scan, at its block.

**Banned.** `max size` without naming which bound.

## 40. race telemetry

**Definition.** **Race telemetry** is one line per sent trade in `data/race.jsonl`: time from the pool swap seen to the send, the block it was sent at, the block and position it landed in, its bid and its outcome.

**Scope.** Per send.

**Anchor.** The receipt (block, index) and the send time on this device.

**Banned.** `latency` without its two ends.

## 41. day cap

**Definition.** **Day cap** is the number of calls a UTC day this device makes to one data API host (Etherscan, Blockscout) before every further call is refused until 00:00 UTC. `chronos study` takes from the same cap as every other Etherscan caller.

**Scope.** Per host, per UTC day, per device.

**Anchor.** The call counter file on this device.

**Banned.** `rate limit` for the day cap (a rate limit is per second).

## 42. escaped / ambiguous planted bug

**Definition.** An **escaped** planted bug is one whose anchor is gone from its file while its bug text is there: the code holds the bug. An **ambiguous** anchor occurs more than once in its file. Both fail `MUTANT_CHECK=1 node test/mutate.cjs` and the release gate's `planted-bugs` step. A planted bug whose tests fail on the unmutated code, or that does not parse, is an **ERROR**, never a kill.

**Scope.** Per planted bug.

**Anchor.** The file on disk.

**Banned.** `caught` for an ERROR.

## 43. legacy key agent

**Definition.** A **legacy key agent** is a key agent started by 2.10.x, still running on the phone at its old socket (`~/.chronos/agent/a-….sock`). This version never signs through it (the engine holds trading until `chronos executor unlock`); unlock and lock stop it; status names it.

**Scope.** Per device.

**Anchor.** Its socket answering `status`.

**Banned.** `unlocked` for a legacy key agent.

## 44. complete

**Definition.** A project, component or item is **complete** only when its full check was run on the current code, exited 0, and showed every test passed, strict lint clean, strict TypeScript clean and strict Python clean (each where the project uses that language or tool). A check that was not run, was skipped, or did not exit 0 means **not complete**. A code change after the check makes the claim out of date until the check is run again. Complete never means merged, pushed, written, green in CI, or that one test passed.

**Scope.** Per project, component or item, at one commit and one recorded run.

**Anchor.** The recorded output of the full check for that commit: its command, its date and exit code 0. `node tooling/verify.mjs verify` is this repository's full check; its result is recorded in `README.md`.

**Banned.** `complete` for a scan or a result (§9; §21 kills it for a broadcast transaction); `complete` for a change that was merged or pushed without a run; `complete` when a test was skipped and reported as passed, or when strict lint, strict TypeScript or strict Python failed or did not run.

## Enforcement

This file is checked, not trusted:

- `test/vocabulary.test.cjs` — fails when a banned synonym is reintroduced in code, UI strings, alerts or docs, and fails
  when a defined word gains a second meaning at a new call site. For §44 it fails when the definition of `complete`
  loses a required clause, or when a status file marks the project complete without a full-check exit 0 result.
- `chronos docs --check` — the docs must not describe these words differently from this file.
- `chronos release-check --fresh` — a vocabulary failure blocks packaging like any other gate check.

## Changing a definition

A definition is changed the way code is changed: one commit, stating the old meaning, the new meaning, and every call
site migrated in the same commit. A definition that changes without its call sites changing is the defect this file
exists to prevent.
