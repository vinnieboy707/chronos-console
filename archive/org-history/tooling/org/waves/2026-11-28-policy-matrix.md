# Wave 2026-11-28 — policy × parameter matrix + honeycomb standing rule

Direction: mainnet profit readiness — integrate all policies and parameters into
one enforced matrix. 7 cells briefed in one `dispatch-all`; single change-set,
no sealed-code edits (tooling/org is outside the seal).

## What shipped

- `tooling/org/POLICY-MATRIX.md` (new): 16 enforced policies × enforcer × proof
  command; money/exec/spend/pacer/foresight parameters with defaults + bounds.
- `tooling/org/org.json`: delegation rule 5 — more than one action → honeycomb
  first (`dispatch-all`); single-action work goes direct.
- `tooling/org/README.md`: matrix pointer + standing rule.

## Proof (elite bar)

- `ORG_JSON_OK` (parse check); `org.mjs elite` prints 4-line bar.
- `org.mjs audit`: lib syntax ok (100 files) · no live-path mocks (0) ·
  venues addressable ok (11) · no raw key material (KMS only) ·
  no limits in public README (ok) · env names: 14 missing (all T2–T4 optional;
  Tier-0 alchemy/etherscan/supabase set, doctor green).

## Bottleneck of this wave

Policy knowledge was scattered across 6 docs with no single enforcer index —
closed by the matrix. Next bottleneck unchanged: owner YES for Dromos
setFactory/setRouter (executable flip), then Ramses router hunt.
