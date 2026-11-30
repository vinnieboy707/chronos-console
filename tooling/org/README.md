# Chronos Operating Company

You are the **owner**. Buffy is **VP of Operations**. Seven specialist roles do the work.

```
OWNER (you)
└─ VP of Operations (Buffy)
   ├─ Arbitrage Scout     finds cycles, shadow-tests, promotes only net-positive routes
   ├─ Profit Router       picks lender × legs × size, learns gas per route type
   ├─ Risk Guard          holds the limit sheet, forces shadow on breach
   ├─ Competitor Hunter   studies winning contracts, converts gaps into change requests
   ├─ Mainnet Auditor     proves readiness gate by gate
   ├─ Platform Ops        node pool, process, alerts, releases
   └─ Strategy OPSEC      reduces what our public footprint reveals
```

## Commands

```bash
node tooling/org/org.mjs chart                       # org chart
node tooling/org/org.mjs list                        # roles + mandates
node tooling/org/org.mjs who "venues we lack"        # route an area to its owner
node tooling/org/org.mjs dispatch hunter "close the V4 gap"   # write a role brief
node tooling/org/org.mjs dispatch-all "mainnet readiness"  # honeycomb wave: one direction, every cell briefed at once
node tooling/org/org.mjs elite                            # elite bar every cell report must clear
node tooling/org/org.mjs audit                       # cheapest proof per role, as a table
node tooling/lib/check-env.mjs                       # env readiness, names only
node tooling/lib/competitor-intel.mjs                # ranked competitor gaps
```

Long-game doctrine: [`docs/reference/POWER-48.md`](../../ingest/chronos-console/docs/reference/POWER-48.md) — the 48 laws read as a map of how power behaves, for defence and patience; it never outranks a policy and is not a licence to deceive the owner, a user or a counterparty.

Every rule, knob, enforcer and proof lives in one file: [`POLICIES.md`](../../POLICIES.md) at the repo root. The policy matrix, the provider quota budgets and the file/review contract were merged into it on 2026-11-30 so there is no second copy to drift; `tooling/lib/policy-consistency.mjs` checks it against the code and fails if a retired policy file returns. Standing rule: more than one action in a task → honeycomb first (`dispatch-all`); single-action work goes direct.

`dispatch` writes a self-contained brief to `tooling/org/queue/` — mandate, KPI, hard limits, the
role's skill file, and the task. That brief is what gets handed to the role (or to a model); the
role never invents its own authority.

## Rules that are not negotiable

1. A role's claim counts only with the command output that proves it.
2. Exactly one signing authority: the GCP KMS key. No raw key in `.env`, code, logs or chat.
3. `deploy`, `payout` and any funds move need the owner's YES. Roles cannot self-approve.
4. Risk limits are owner-owned. The guard may deny; it may never raise its own ceiling.
5. Copy competitor *mechanics*, never their deployed bytecode.

## Why we might not be finding the winners' trades

Measured, not guessed:

- **CEX–DEX dominates.** Nine of the top ten timeboosted Arbitrum contracts were CEX–DEX bots; three
  entities won 99.74% of express-lane auctions (arXiv 2509.22143v3). A DEX-only scanner cannot see those trades.
- **No public mempool.** Arbitrum hides transactions until sequencing, so backrun-on-pending logic
  cannot work (Arbitrum sequencer docs). We react to materialised state only.
- **Ordering changed.** Since 23 Sep 2026 it is a priority-gas auction in 125 ms rounds with a paid
  Fast Feed; Timeboost is off (Arbitrum PGA/Fast Feed docs). Polling once per second is structurally a block behind.
- **Coverage gap.** 8 of 11 winner families are covered or lender-integrated in our config (counted from `tooling/schema/competitor-gaps.json`, no estimates). Missing as *swap venues*: Uniswap V4
  (we only borrow from it), Camelot V3 (Algebra dynamic fees), Fluid, Balancer pools.
- **Margins are tiny.** Median DEX–DEX winner ≈ $0.02, mean ≈ $0.78 (arXiv 2509.22143v3). Fee/slippage discipline decides,
  not size.
- **Reverts are probes.** One measured pro bot: 1,984 txs / 666 blocks, 8 profitable, net $2.53 (Devils in the Opcodes).
  Cheap atomic reverts are how they price-check.

The ranked fix list lives in `tooling/schema/competitor-gaps.json`.

## Automation: scanner, errors, feedback

```bash
node tooling/lib/scan-run.mjs                        # shadow scan on the public RPC (nothing can be sent)
node tooling/lib/scan-run.mjs --rpc <your-node> --loop 5 --gap 15
node tooling/lib/agent-bridge.mjs status             # every open incident, with its owning role
node tooling/lib/agent-bridge.mjs resolve --apply    # run only allowlisted, verifiable actions
node tooling/lib/agent-bridge.mjs learn              # rank remedies by what actually fixed things
node tooling/org/org.mjs audit                       # per-role proof table
```

`scan-run` is **shadow-only by construction**: it refuses to start if an executor address, KMS key or
contract address is set, because that is live territory and belongs to `chronos mainnet` with the owner present.
Policy values are Chronos's own catalog suggestions, injected into that one process — nothing is written to `.env`
(a non-release file there fails `chronos verify`).

`agent-bridge` does not reimplement remedies. It reads `lib/remedy.cjs` (what the engine does alone vs what only
the owner can do), `lib/resolver.cjs` (the ordered ladder per problem) and `lib/agents.cjs` (which agent may act
alone). It adds one incident view, an executable allowlist, and a feedback log (`agent-feedback.jsonl`) that
reorders future ladders by what worked.

### Guard results on live Arbitrum state
| Block | Cycles checked | Quoted | Approved | Best edge | Verdict |
|---|---|---|---|---|---|
| 527963299 | 69,569 | 460 | 0 | 5651.9 bps | `not-tradable` — route needs camelot_v2 (no adapter) |
| 527963541 | 38,540 | 460 | 0 | 2861 bps | `degenerate-cycle` — USDC→USDC hop (stale reserves) |
| 527964154–527964275 | ~16,700/block | 460 | 0 | none above guard | quiet blocks |

**Zero approved across every block scanned.** The scanner is working; the market at these venues and this floor
simply is not paying. That is the honest result, and the near-miss histogram (1,700–1,850 cycles within 10 bps
of break-even) is the backlog: gas, loan premium and fees eat the spread.
