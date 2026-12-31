# Honeycomb wave — bounded test waits, 2026-11-30

**Direction:** after the walletbridge account-switch assertion was bounded (`d3512497`), sweep the rest of the suite
for waits that can only settle on a long bridge timer or on node's per-test timeout, bound them the same way, guard
against new ones, and make the rule a policy rather than a habit. Every number below comes from a command run in this
session.

## Instrument check

| Check | Command | Result |
| --- | --- | --- |
| The bound really races | plant `await bridge.ready` in a test file, run the guard | fails at `narrate.test.cjs:77`; green once removed |
| The tightened rule bites | four probes (see below) | all four fail with the intended message |
| The policy really runs | delete the `WAIT` row from `POLICY-MATRIX.md` | `✗ POLICY-MATRIX.md: no WAIT policy row (bounded test waits)` |
| Nothing was left mutated | `git diff test/narrate.test.cjs` after the probes | clean |

## What was found

A wait that can only settle on a long production timer is a false negative with a delay fuse. It reads as a timeout
kill, not as a failed assertion, and it stalls every later check — exactly what the walletbridge mutant did before
`d3512497`. Six more waits were in that state:

| Wait | Where | Why it could hang |
| --- | --- | --- |
| `bridge.ready` ×3 | `test/walletbridge.test.cjs` | the bridge's 15-minute connect timer |
| the step-hash promise | `test/walletbridge.test.cjs` | the bridge's 15-minute per-step timer |
| the MetaMask rejection promise | `test/walletbridge.test.cjs` | same 15-minute timer |
| `bridge.listening` ×3 | `test/walletbridge.test.cjs` | settles only on the listen callback; a bind failure waits out the per-test timer |
| narrator `await p` / `p2` | `test/narrate.test.cjs` | settles only on a keypress |
| engine-service stop | `test/engine-service.test.cjs` | resolves only on process exit; an ignored SIGTERM waits out the per-test timer |

Already sound and left alone: `watchdog`'s `exitOf` (own timer + SIGKILL), the devchain/line readers (90 s timers),
`until(..., 120000)` (explicit bound), `server.listen` (immediate), Playwright `waitFor*` (its own timeouts).

## Changes

| File | INPUT | OUTPUT | OWNER | REVIEWER |
| --- | --- | --- | --- | --- |
| `test/bounded.cjs` | the promise, a bound in ms, a name | `bounded()` — race + unref'd timer, cleared in `finally` | harness | auditor |
| `test/waits.test.cjs` | every `*.test.cjs` on disk | fails on an unbounded bridge await, an exit promise without a timer, a bound > 20 s, a ≥ 5-minute raw wait | harness | auditor |
| `test/walletbridge.test.cjs` | bridge promises | every await is `await bounded(<expr>, 5000, what)` | bridge | risk |
| `test/narrate.test.cjs` | narrator run promises | `await bounded(p, 5000, 'the narrator to quit')` | tui | risk |
| `test/engine-service.test.cjs` | engine stop | SIGTERM, then SIGKILL at 15 s with a named failure | engine | risk |
| `test/manifest.cjs` | the guard file | one run list includes it | harness | auditor |
| `POLICIES.md`, `tooling/org/POLICY-MATRIX.md` | the rule | `WAIT` row: awaited expression inside `bounded(...)`, ≤ 20 s, numbers 5000/15000 | policy | auditor |
| `tooling/lib/policy-consistency.mjs` | docs + code | fails when the helper, guard, manifest entry, either row or a documented bound goes missing | policy | auditor |

The guard is tightened twice over: the awaited expression itself must be the `bounded()` call (a bound elsewhere on
the line no longer counts), and an exit-resolved promise is found by brace-matching its `new Promise(...)` block, so a
wait split across lines is covered. It also rejects a non-numeric or > 20 s bound, and skips its own file.

## Proofs

| Probe (planted in `test/narrate.test.cjs`) | Result |
| --- | --- |
| `const t = bounded(bridge.ready, 5000,'x'); await bridge.ready;` | fail — "awaited bridge expression must be the bounded() call itself, found 'await bridge.ready'" |
| multi-line `new Promise` resolved by `p.on('exit', res)`, no timer | fail — "a promise resolved on 'exit' has no timer in its block" |
| `setTimeout(() => {}, 600000)` | fail — "a 600000 ms wait belongs to the per-test timer" |
| `bounded(bridge.ready, 900000, 'x')` | fail — "bound '900000' must be a number between 1 and 20000 ms" |
| the same multi-line exit wait **with** its timer | pass |

## Verification

| Check | Command | Result |
| --- | --- | --- |
| Guard + the files it covers | `node --test test/waits.test.cjs test/walletbridge.test.cjs test/narrate.test.cjs` | 9 tests, 7 pass, 2 skipped (Playwright absent), 0 fail, 3.1 s |
| Engine stop in a real run | `node --test test/engine-service.test.cjs` | 45.9 s, 3 pass, 1 skipped, 0 fail |
| Policy consistency | `node tooling/lib/policy-consistency.mjs` | green (`bounded` checks included) |
| Docs | `chronos docs --check` | matches the code |
| Seal | `chronos seal --yes` | unchanged — tests and tooling only, no production code |
| Release gate | `chronos release-check` | 10/10, full suite passes |

## Handover

Nothing pushed. Open on the owner's side, unchanged by this wave: the three allowlist signatures, unset
`MAX_DAILY_DRAWDOWN_USD`, Alchemy capacity, three stale wallet-key Secrets, and explicit authorization for a push.
