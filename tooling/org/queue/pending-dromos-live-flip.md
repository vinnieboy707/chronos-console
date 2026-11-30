# Delegation: Dromos live flip (STAGED — runs when keys land)

**Mandate.** Take `dromos_v3` from quote-only to executable, with proof at every
step. Read-only until the owner says YES on-chain.

**KPI.** first executable Dromos quote clears `decide`; nothing approved before allowlisting.

**Hard limits.** no transaction without owner YES; never paste keys; `executable`
stays false until `setFactory`/`setRouter` are verified on-chain.

**INPUT:** `venues.json` (dromos_v3), `tooling/chain-history/VENUE-WIRING-CHECKLIST.md`
steps 9–11, Secrets (ALCHEMY_API_KEY + ETHERSCAN_API_KEY at minimum).

**OUTPUT:** allowlisted factory+router, `executable: true`, live rescan showing
Dromos quotes clearing decide or evidence why not, reseal + commit.

**OWNER:** ops. **REVIEWER:** auditor (re-runs verify + rescan) + risk (caps).

## Procedure (in order, stop at the first red)

1. Keys present? `chronos doctor` shows engine-env RPC + Etherscan ok. If not: STOP, report which key.
2. Owner YES → `setFactory(0x88a60e…c03a, true, 0)` +
   `setRouter(0x9Ee35B…D418, true)` + `setV3Lookup(0x88a60e…c03a, 1)` on
   ChronosFlashArbV2 0x31837899Aa8e17a5EF802A17e86149216545D076; verify all three
   read back on-chain (`chronos watch-allow`). Pool-direct legs need the lookup.
3. Flip `dromos_v3` `executable: true`; unlock → edit → test → seal → verify → commit.
4. Keyed rescan; confirm fee-free lenders active (Morpho/UniV4 defaults, not off);
   confirm a Dromos quote clears decide or file the evidence.
5. Report to owner: flip result, first executable quote numbers, next venue in line.

## Follow-ups queued behind this flip

- Ramses executable flip (needs SwapRouter discovery + liquidity return + owner YES).
- Long-tail Dromos pool census via `PoolCreated` events (3/66 major pairs so far).
- Balancer V2 flash-loan borrower path only if Morpho/UniV4 fee-free quotes ever fail.
