# AGENTS.md — the per-prompt contract

<!-- handoff-protocol:start (kit 1.1.0) — keep this block first in AGENTS.md; every agent reads it before anything else -->
## 0. Shared handoff — every agent, every session (Claude sessions, Freebuff, Chenzo)

This repository is worked by more than one agent. These rules stop two agents doing the same task twice. The git
hooks enforce them; `--no-verify` is forbidden and is caught again at push and at release.

**Start of session (once per clone):**
`node .agents/handoff.mjs start --agent <claude|freebuff|chenzo> --device <name>`
installs the hooks and prints the board: which items are claimed, which are free, the last handoff entries, and any
commit made without the hooks. Device is a plain name for the machine (`vdizzle`, `H8S8`, `EJCZ`, `oracle-vm`,
`claude-cloud`, `freebuff-cloud`); on a Chronos device use its pairing code from `chronos device`. Never an IP or a place.

**Before work:** take one item and only one.
`node .agents/handoff.mjs claim <item> --agent <you>` — refused if another agent holds it. Commit and push the claim at
once so the others see it. No item for the work? `node .agents/handoff.mjs add "<title>" --next "<next>" --agent <you>`.
If you also work from another queue (Freebuff's `queue_rows`, a Claude channel task), the claim here is the one that
counts for this repository.

**Every commit:** one handoff entry, written before `git commit`:
`node .agents/handoff.mjs note --agent <you> --item <id|none> --did "<what changed>" --next "<exact next action>" [--docs "<docs updated>"] [--verify "<command → result>"] [--done "<proof>"]`
The hook refuses a commit with no entry, an entry for an item someone else holds, or code under item `none` that is
not a chore. It adds `Agent:`, `Device:`, `Work-Item:` and `Handoff:` trailers to the commit message.

**End of session:** `node .agents/handoff.mjs wrapup --agent <you>` must print `ALL CHECKS PASS`: committed, pushed
(read from the remote), an entry for every claim, docs and CHANGELOG updated for code and feat/fix commits, the strict
audit clean on changed files (no syntax error, conflict marker or silent catch), tests green. If it fails, the
session is not finished: fix it, or write the gap as the `next` of your entry and say so.

**Who pushes where:** Freebuff is the agent that is around the most, so it pushes its work straight to `main` (the
push check refuses files that do not parse or hold conflict markers). Claude sessions work on `claude/<item>` branches
and open pull requests. Both write the same handoff note on every commit.

**Version releases:** follow `RELEASING.md`. Claude makes the final pass first:
`node .agents/handoff.mjs final-pass <version> --agent claude` proves every tool can break, every test can fail and
every file does what it says. `release-check <version>` refuses a version without that passing record, and a version
replaces the current one only if it passes every gate the last release passed. Freebuff can see where a version stands
with `final-pass <version> --agent freebuff --dry`.

**The `final` branch** is shared work: its gaps are ledger items named `final-…`, claimed like any other item.

The full process is in `CONTRIBUTING.md`; the format is in `handoff/README.md`; the target is the `final` branch
(`FINAL.md` there).
<!-- handoff-protocol:end -->


Read this before doing anything else in this repository. It is the machine-level hook for POLICIES.md §18, §19 and
VOCABULARY.md: an agent that skips it has skipped the product's own rules.

## Chenzo safety rules

Four facts for this repo. If one is wrong, stop.

| Fact | Value |
| --- | --- |
| Chain | Arbitrum One, chain id 42161 |
| Live contract | `0x31837899Aa8e17a5EF802A17e86149216545D076` (ChronosFlashArbV2) |
| RPC | `ARB_RPC_URL` or `ARBITRUM_RPC_URL`. Names only; values live in `.env` and the shell |
| Secrets | `ingest/chronos-console/.env`, the shell or Settings → Secrets, and KMS for the executor key. Never printed |

R1 is always on. R2 is on wherever the console records a decision or reads a Honeycomb ledger table.

| If you are about to | Read first |
| --- | --- |
| touch `sign`, `send`, `signer`, `wallet`, `allowance`, `approve`, or read a key | `docs/skills/R1-money-safe-coding.md` |
| touch `chain_trade_intents`, `council_proposals`, `council_votes` or `fee_ledger`, or change a decision record | `docs/skills/R2-honeycomb-ops.md` |
| change a route, a venue, a probe size or a fee line | `docs/skills/R4-measured-edge.md` |
| ingest a document or edit a claim | `docs/skills/R5-doc-to-policy.md` |
| book a profit, a PnL total or a break-even | `docs/skills/R7-profit-and-positions.md` |

Folder contracts: `ingest/chronos-console/AGENTS.md` (the money path), `tooling/AGENTS.md` (the gates).
Every trigger is in `docs/skills/TRIGGERS.md`. Guard: `node scripts/check-agent-rules.mjs`.

Three raw signing keys (`GAS_WALLET_PRIVATE_KEY`, `TAX_RESERVE_WALLET_PRIVATE_KEY`, `PAYOUT_WALLET_PRIVATE_KEY`) make `deploy`, `payout`, `executor` and `owner` exit 78 before the prompt. Do not delete them to get past a refusal. The ADDRESSES are public and stay in `.env`.

## Every prompt, in this order, no exceptions

1. **`node tooling/triggers.mjs run prompt`** — ledger, open-work violations, vocabulary, docs. If it fails, that is the
   work: open items outrank new ones, and the new prompt is *input* to finishing them (POLICIES.md §18).
2. **Read the plan.** `node tooling/plan.mjs list` orders its open work by dependency first, then longest first, with a
   whole-minute estimate on every item. Work in that order; do not start a dependent task early and do not re-do work
   that is already complete (POLICIES.md §21). For each open item decide: does this prompt change it, narrow it, or
   complete it? Fold it in. One new item per prompt at most, and it needs `estimateMin`.
3. **Work.** Sealed code is read-only: `chronos unlock` before the first edit.
4. **`node tooling/triggers.mjs run last-edit`** — syntax, vocabulary, docs.
5. **`node tooling/triggers.mjs run seal`** → `chronos seal --yes` → `node tooling/triggers.mjs run commit` →
   **`node .agents/handoff.mjs note ...`** (section 0) → commit →
   `node tooling/triggers.mjs run push` → push → **`node tooling/lib/verify-remote.mjs`**. A push is not complete when
   `git push` exits 0; it is complete when that command prints `VERIFIED`. Anything else is `NOT VERIFIED`, and the
   push is reported as unfinished with the failing check named.
6. **Close the ledger item** with proof: `node tooling/openwork.mjs done <id> --proof "<command output>"`, or in the
   handoff entry with `--done "<proof>"`. Then **`node .agents/handoff.mjs wrapup --agent <you>`** must pass. End the
   reply with what stays open.

## Words are code

`VOCABULARY.md` is normative. A second meaning for a defined word is a defect, not a style choice. The gate refuses to
package code that violates it (`vocabulary` step), and `test/vocabulary.test.cjs` names each place the word is pinned.
When a definition changes, every call site changes in the same commit — never the definition alone, never the code alone.

Banned outright: bare `ready`, `safe mode`, `hop`, `checksum` as a synonym for seal, `profitable` as a synonym for
approved, bare `net`, `stage N` without `of 7`, `Step N` without `of 8`.

## When the work is too big: split it

`node tooling/triggers.mjs escalate --files <n> --parts <n>` decides. Above `HONEYCOMB_MIN_FILES` (default 6) or with
`HONEYCOMB_MIN_PARTS` (default 2) independent parts, split into one cell per part: **no two cells on the same file**,
each cell returns a report, and the main agent merges, gates and pushes. Up to 6 cells at once. A single-file change is
never split. This is the "honeycomb mind state": the work is divided by dependency, not by topic, and the parts run at
the same time.

## Triggers are the schedule

The ledger check also runs inside `chronos test` (`test/openwork.test.cjs`), so skipping the trigger script does not skip
the rule. In a checkout, a missing `OPEN-WORK.json` or `tooling/openwork.mjs` is a **failure**, not a skip — deleting the
ledger does not delete the unfinished work. Only an installed copy (no repository above the console folder) skips, naming
the path it looked for.

`node tooling/triggers.mjs list` prints every moment and what must pass at it: `prompt`, `first-edit`, `last-edit`,
`seal`, `commit`, `push`, `publish`, `deploy`, `merge`, `update`. There is no moment without a trigger and no trigger
that does not name a real command.

## What must never happen

- A push reported as done before `node tooling/lib/verify-remote.mjs` printed `VERIFIED`.
- A publish or a chain action that did not run its trigger.
- A commit that leaves an open ledger item unmentioned.
- A definition changed on one side only.
- Closing an item without `--proof`.
- A `ready` or `shipReady` claim without its four proofs (VOCABULARY.md §26). `ship-ready` is a gate step and is never
  cached: no error, no pending item and no unresolved item, every time.
- A money path that catches an error and continues (VOCABULARY.md §24): it refuses, names the fix and exits non-zero.

## Cloud resources (free tier)

The workspace, the chain reads, the database and the relay are shared by all six repos.
Each resource, what it is for and its limit, is in `docs/skills/CLOUD-RESOURCES.md`.
Read that limit before you plan work around a service. Never write a token, a key or a
secret URL into a file, a commit or a report; say where it lives.
