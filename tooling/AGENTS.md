# AGENTS.md — the gates and the research tools

**Trigger: you are about to run, edit or add anything under `tooling/`.** The names are concrete: `tooling/triggers.mjs`, `tooling/plan.mjs`, `tooling/openwork.mjs`, `tooling/integrity.mjs`, `tooling/lib/*.mjs`, `tooling/test/`, `tooling/chain-history/`, `tooling/lib/profit-paths.mjs`, and any report under `org/reports/`.

The chain facts and where secrets live are in `AGENTS.md` at the repository root.

This folder holds two rule sets in full. Read them here first, then the long form in `docs/skills/`.

## R4 — measured-edge

`net = gap - fees`. Fees are measured per leg. A round trip is two legs. Add the network fee.

- Every number carries n (how many samples), window (over what time), source (where it came from) and bound (its limit). No four, no number.
- Never invent a fee, bonus or limit. An empty result is a real result and must be said plainly.
- One quote at one moment is a snapshot, not an edge. Test more than one size and repeat over minutes.
- Replay a winning route only while it still clears the floor. Stop on the floor, on the cap, or after two reverts.
- Never a profit number from a quote. Only a fill counts. Never a fee table copied from memory; read it from the code or the venue.
- Never "looks profitable". Give the four fields or say the measurement is missing.

## R7 — profit-and-positions

- On-chain numbers, wallet holdings, the swap out and the cash: every step must agree.
- Never book profit from a quote. Only a fill counts. Never mix paper and real runs.
- Break-even includes the token swap cost, not only gas.
- Report every 100 sent trades plus a lifetime summary. State what is still open.
- Never a profit figure with no fill behind it, a break-even that counts gas only, or a summary that hides an open position. Name it.

## The gate you must not bypass

`node tooling/triggers.mjs run last-edit` checks syntax, vocabulary and docs. A push is done only when `node tooling/lib/verify-remote.mjs` prints `VERIFIED`. A guard that fails is the work, not an obstacle. Never weaken a check, skip one, or append a pass flag.

Ledger rows, votes and fee rows belong to R2: read `docs/skills/R2-honeycomb-ops.md` before you touch them.
