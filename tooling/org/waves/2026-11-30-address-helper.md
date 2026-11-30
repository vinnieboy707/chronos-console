# Wave 2026-11-30 — one address pattern, two named behaviours

INPUT: every `lib/`, `tui/` and `bin/` module that carried a `0x[0-9a-fA-F]{40}` literal (24 files, 33 checks),
`test/strict.test.cjs`, `test/mutate.cjs` (anchor safety), `lib/docs.cjs` (module table).
OUTPUT: `lib/addr.cjs` (the only address pattern), 24 modules switched to it, one guard test, regenerated docs,
SEAL.json. No acceptance rule changed: the mixed-case checks stay mixed-case and the two lowercase-only checks stay
lowercase-only.
OWNER: router. REVIEWER: auditor.

## What changed

1. **`lib/addr.cjs`** exports `ADDR` (any case, 20 bytes), `ADDR_LOWER` (the deliberate lowercase-only variant),
   `ADDR_OR_OFF` (the catalog's `off|<address>` format) and `isAddress(v)`.
2. **24 modules** now import it instead of carrying a copy: `policies`, `milestones`, `vpaudit`, `realized`,
   `tokens`, `assist`, `realcheck`, `handoff`, `chain`, `config`, `record`, `live`, `autopilot`, `allowwatch`,
   `success`, `daemon`, `audit`, `relay`, `sync`, `research`, `catalog`, `vpagent`, `tui/payout`, `tui/deploy`,
   `tui/executorkey`, `tui/mainnet`.
3. **The two lowercase-only checks are preserved, not "fixed":** `relay.cjs` imports `ADDR_LOWER` under its old
   `ADDR` name, and `research.cjs` uses `ADDR_LOWER` on the pool map it lowercases first. Behaviour is byte-for-byte
   what it was.
4. **Two compound checks split instead of silently widened:** `vpagent`'s `address OR 32-byte hash` is now
   `ADDR.test(v) && !TX_HASH.test(v)` with `TX_HASH` local to that module (a hash is not an address); catalog's
   `off|address` format is `ADDR_OR_OFF`, still built from the same source.
5. **Guard:** `test/strict.test.cjs` fails if any module outside `lib/addr.cjs` writes a `0x…{40}` pattern, and
   asserts the two casing behaviours directly (mixed case is an address, mixed case is never `ADDR_LOWER`).
6. **Docs regenerated** (`README.md`, `docs/ARCHITECTURE.md`, `docs/TESTING.md` counts: 368 tests in 71 files,
   `strict.test.cjs` 11); the hand-written Playwright section is untouched.

## Capability unlocked

- One place decides what an address is. A future change (say, accepting EIP-55 checksums strictly, or a different
  prefix) is one edit, and the guard makes a stray copy fail the suite instead of drifting.
- The mixed-case/lowercase split is now explicit and tested, so "merge the duplicates" can never quietly change
  what `relay` or `research` accepts.

## Measured / discovered

- 33 duplicated checks in 24 files, now **0** outside `lib/addr.cjs`.
- One naive rewrite path was caught before it shipped: replacing `^0x…$/.test(` by text leaves the regex's opening
  slash behind (`/isAddress(`). `node --check` on every modified file caught all 14; fixed, then re-checked.
- `realcheck.cjs` keeps its local `isAddr` name via `const { isAddress: isAddr }`, so no call site changed.
- The `test/mutate.cjs` anchors that touch these files (`milestones` uses `ADDR.test`, `realized` uses the
  `CHRONOS_FLASH_ARB_ADDRESS` loop) still match: `planted-bugs` reports every anchor present.

## Completeness delta

| Check | Before | After |
|---|---|---|
| Address literals outside the helper | 33 in 24 files | **0** |
| Modules that can change address acceptance | 24 | **1** (`lib/addr.cjs`) |
| Guard against a new copy | none | `test/strict.test.cjs` (scans `lib`, `tui`, `bin`) |
| Seal | 161 files + 326 libraries | **162 files** + 326 libraries, `2026-11-30T04:06:49.933Z` |
| `release-check` | 10/10 | **10/10** (tests: **382 passed**) |
| `chronos docs --check` | green | green |

## Not done / unchanged

- No address rule was widened or narrowed: the same 33 checks accept and reject exactly what they did.
- The three owner allowlist signatures, `MAX_DAILY_DRAWDOWN_USD`, Alchemy capacity, the stale
  `*_WALLET_PRIVATE_KEY` Secrets and push authorization are untouched.
- Nothing pushed.
