# Wave 2026-11-28 — profit push (items 1–12)

Direction: mainnet profit push. 7 cells briefed in one `dispatch-all`; one
sealed change-set, one test cycle, one seal. No sends; quote-only flags untouched.

## Done in this wave

- #1 Dromos flip: re-read allowlist at block 528153183 — still false/false.
  Signing sheet now carries all THREE calls (router, factory fee 0, lookup 1)
  with verified calldata + read-backs, TO set to 0x31837899…. Blocked on signing.
- #4 Pool-direct CL routing (new capability): dromos/ramses markets carry
  tickSpacing; `legMode` returns pool iff factory allowed + fee 0 + lookup 1;
  legs pack the spacing; `deploy --v2` plans factories + lookups; `v3Lookup`
  read in contractinfo. No contract change needed (V2 already supports it).
- #5 Ramses hunt: SwapRouter 0x4730e03E… verified code 8052; rival doc
  addresses dead. V3-style router — incompatible with the contract's V2 router
  path, so Ramses goes pool-direct only; router recorded for reference.
- #6 Test isolation: foresight, engine-service e2e, realcheck hermetically
  scrub live provider keys (same env, green either way now).
- #7 `chronos watch-allow`: read-only allowlist diff for the flip (+ `--loop N`
  poll mode); exit 0 iff every executable venue allowlisted.
- #8 `tooling/lib/settings-drift.mjs`: diff phone vs cloud env on money keys.
- #9 Census: +3 Dromos pools (WETH/ARB, PENDLE/WETH, wstETH/WETH ts100/100/1),
  each verified live (factory round-trip, back-pointer, liquidity, slot0).
- Bin-suite gap fixes (release gate #9 was red): GEMINI/BYKARANTELI into catalog
  SECRETS + example, JITTER/GAP_MULT into envkeys, 6 mocks + 2 fakes into
  counterparts.json. These pre-dated this wave; the npm subset never ran them.
- #2 Release: gate re-running with the fixes (result below).

## Still owner-side

- #1 signatures (2... now 3 txs) → flip YES → rescan.
- #3 executor: phone `chronos executor unlock` or cloud KMS path.
- #10 Base liquidations: paid Etherscan tier decision or out-of-scope; phone
  key-agent reboot persistence.
- #11 Blockscout 403 witness fallback (open).
- #12 phone boot/battery settings (5 min on device).
- #2 packaging: only after gate 9/9 + version bump + CHANGELOG entry + publish.

## Bottleneck

Owner signatures on the 3 allowlist txs. Everything else is staged behind them.
