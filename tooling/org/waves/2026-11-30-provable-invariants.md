# Wave 2026-11-30 — invariants made provable, laws made countable

INPUT: `contract/ChronosFlashArbV2.sol` (the deployed source the bytecode is built from), `docs/reference/POWER-48.md`,
`POLICIES.md`, `test/v2engine.test.cjs`, `test/strict.test.cjs`, `lib/catalog.cjs`, `lib/chain.cjs`,
`tooling/lib/policy-consistency.mjs`.
OUTPUT: one contract-proof test, one 48-law binding guard, `POLICIES.md` §12 (48 rows), five code-level assertions in
the policy checker, regenerated test counts. No contract or engine code changed.
OWNER: auditor. REVIEWER: router.

## What changed

1. **The contract claim is now a test, not prose.** `test/v2engine.test.cjs` reads
   `contract/ChronosFlashArbV2.sol` and asserts: `uint256 required = startBal + fee + minProfit;`,
   `if (endBal < required) revert Unprofitable(endBal, required);`, the `Unprofitable` error shape, the loan callback's
   `msg.sender != address(POOL)` guard, the swap callback's `msg.sender != _activePool` guard, and the CL factory rule
   `!allowedFactories[f] || v2FeeBps[f] != 0 → PoolNotAllowed`.
2. **The laws are countable and bound.** `test/strict.test.cjs` asserts `POWER-48.md` carries laws 1..48 exactly once
   in order, that `POLICIES.md` §12 binds the same 1..48 exactly once, and that every binding names a real policy row
   (`N1–N8`, `G1`, `T1`, `INT`, `S0`, `GAS`, `PROFIT`, `SLIP`, `DD`, `LIVE`, `F1`, `F6`, `F7`, `RATE`, `PROV`, `BENCH`,
   `TEST`, `BROWSER`, `LOG`, `WAIT`, `API`, `ENV`, `HOOK`) or is an explicit `refused`.
3. **`POLICIES.md` §12** maps all 48 laws to the row and knob they govern: 45 bind to a rule/knob group, 3 are
   refused (law 21, 27, 39 — the ones that would need the owner or a user to be made to feel small, to believe
   something false, or to be provoked).
4. **The checker reads code, not only the policy file.** `policy-consistency.mjs` §15 now fails if the `.sol` floor,
   the floor revert, the active-pool callback guard, `getAddress()` in the catalog, the fee-0 upper bound in
   `chain.cjs`, or the 48-law/§12 ordering disappears.

## Proof, not assertion

| Claim | Old proof | New proof |
|---|---|---|
| `endBalance >= startBalance + fee + minProfit` | a phrase in `POLICIES.md` | the actual Solidity lines, asserted by a test **and** by the policy gate |
| callbacks pool-only | a phrase | `msg.sender != address(POOL)` and `!= _activePool` in the source |
| CL factories at fee 0 | a phrase | the `allowedFactories[f] || v2FeeBps[f] != 0` revert |
| EIP-55 on config addresses | a phrase | `ethers.getAddress(v)` in `lib/catalog.cjs`, asserted by the gate |
| fee 0 as an upper bound | a phrase | the `fee 0 (an upper bound` comment + code path in `lib/chain.cjs` |
| 48 laws, all bound | a document | two tests + a gate check (1..48, once each, in order) |

## Completeness delta

| Check | Before | After |
|---|---|---|
| Restored invariants proven from code | 0 of 20 | 5 proven mechanically (contract ×3, catalog, chain) |
| Laws verified | none (document only) | 48, ordered and bound (test + gate) |
| `test/strict.test.cjs` | 11 tests | 12 |
| `test/v2engine.test.cjs` | 11 tests | 12 |
| `chronos docs --check` | green | green (counts regenerated) |
| Policy checker | green | green (5 new code assertions) |
| Suite | 382 passed | **384 passed** |
| `release-check` | 10/10 | **10/10** |
| Seal | 162 files + 326 libraries | unchanged `04:19:16.426Z` — tests and docs are not sealed, and no sealed file changed |

## Not done

- The contract was not modified: the guard was already correct, and the test locks it in.
- The other restored invariants (F6 vocabulary, quota numbers, same-turn errors) stay policy-level; the ones that can
  be proven from code are the five above.
- Owner actions and push authorization untouched. Nothing pushed.
