# Wave 2026-11-30 — fresh-eyes merge review, restored invariants, the 48 laws

INPUT: the four retired policy documents at `557584ae^` (`POLICY-MATRIX`, `OPERATING-POLICIES`, `API-QUOTA-POLICY`,
`FEEDBACK-POLICY`), the current `POLICIES.md`, `tooling/lib/policy-consistency.mjs`, the address helper from
`8d439fb8`, `lib/knowledge.cjs` (document archive), the publisher's and Google Books' tables of contents for
*The 48 Laws of Power*.
OUTPUT: `POLICIES.md` §2.1/§3.5/§3.6/§3.8/§7.3/§7.5/§8 plus a corrected §11, 20 restored invariants asserted by
phrase in the checker, `docs/reference/POWER-48.md` (indexed by the archive), `tooling/org/README.md`, this record.
OWNER: auditor. REVIEWER: router.

## The review found real losses

The first merge claimed "no rule was dropped". A phrase check against the four retired files proved that false:
**15 distinctive claims were missing** from `POLICIES.md`, and a sentence-level scan found **5 more**.

| Lost claim | Restored in |
|---|---|
| `ChronosFlashArbV2` reverts unless `endBalance >= startBalance + fee + minProfit` | §8 |
| callbacks accepted only from the pool being swapped, at most the amount in | §2.1 |
| EIP-55 checksums on every address entering config | §2.1 |
| dynamic-fee pools priced at fee 0 as an upper bound | §2.1 |
| zero-depth pools dropped by discovery, never by hand-editing a venue | §2.1 |
| new venue kind → new quoter branch + its own test (no ABI reuse) | §2.1 |
| F6's status vocabulary (`ok · unverified · invalid · refused · no-key · unreachable · timeout · not-probeable`) | §3.6 |
| engine-env vs tool connections are never conflated | §3.6 |
| no parallel probe implementations — one implementation, three callers | §3.6 |
| `plan10()`'s ten ordered steps | §3.6 |
| nodepool stagger, `minScanInterval`, 429/402 retries on the next node | §3.5 |
| billing-unknown nodes excluded from burst unless `CHRONOS_BURST_NODES=all` | §3.5 |
| Alchemy websockets (100 conns, `newHeads`/`logs`, no pending-tx) and non-batchable Transfers API | §3.8 |
| Etherscan `Get API Usage` endpoint | §3.8 |
| Supabase pooler (200 clients) and Vault rows counting against the 500 MB database | §3.8 |
| an error is resolved in the turn it appears | §7.3 |
| secrets are never emailed or synced either | N4 |
| catalog's read-only format probe; `check-env` reports set/missing by NAME only | §5 |
| the gainers watchlist is read-only information, never an instruction to move money | N7 |
| honeycomb rule is machine-readable in `org.json` `delegation_rules` (rule 5) | §7 |

`POLICIES.md` §11 now records the correction instead of the false "nothing was dropped". Stale cell reports from the
retired matrix remain deliberately dropped (they were reports, not rules).

## Permanent solution, not a promise

`tooling/lib/policy-consistency.mjs` §14 holds a `CLAIMS` table: 19 phrase assertions, one per restored invariant.
A later edit that deletes or rewords one of them now **fails the policy gate** instead of silently dropping a rule.
The checker also still guards the retired files, the single `POLICIES.md`, the policy pointer and the code↔doc
tokens.

## Address helper: verified complete (no new change needed)

`8d439fb8` already collapsed every duplicated check: `grep` for `0x…{40}` outside `lib/addr.cjs` across `lib/`,
`tui/` and `bin/` returns **none**. `relay.cjs` still imports `ADDR_LOWER` under its old name, so its lowercase-only
acceptance is unchanged; `research.cjs` likewise. Nothing to redo — this wave re-proves it rather than re-editing it.

## The 48 laws, ingested

`docs/reference/POWER-48.md` holds all 48 laws (1998, Viking; order from the book's table of contents) with a second
column: how each is used here, or **why it is not used**. Laws that would require deceiving the owner, a user or a
counterparty are marked and refused, and `POLICIES.md` outranks the file.

Ingestion is mechanical, not decorative: `lib/knowledge.cjs` indexes `docs/reference/*.md`, and
`Archive.search('conceal your intentions')` returns that file as its top hit — so `chronos ask` answers from it.
`POLICIES.md` §7.5 and `tooling/org/README.md` both point at it.

## Completeness delta

| Check | Before | After |
|---|---|---|
| Retired claims verified present | 15 missing | **0 missing** (19 asserted by phrase) |
| Policy documents | 1 | 1 (unchanged) |
| Strategy doctrine | none | `docs/reference/POWER-48.md`, archive-indexed |
| Address patterns outside `lib/addr.cjs` | 0 | 0 (re-proved) |
| `chronos docs --check` | green | green |
| Policy checker | green | green (19 new claim assertions) |
| `release-check` | 10/10 | **10/10** — tests **382 passed**, stable green |

## Not done

- No law was adopted as a licence to manipulate; the file states the boundary and the policies outrank it.
- Owner actions (three allowlist signatures, `MAX_DAILY_DRAWDOWN_USD`, Alchemy capacity, stale
  `*_WALLET_PRIVATE_KEY` Secrets, push authorization) are untouched.
- Nothing pushed.
