# File ↔ Agent Feedback Policy (always on)

Every file the honeycomb touches carries an I/O contract. Every output is reviewed.
Errors are resolved in the same turn they appear. This is how multi-file changes
stay fast without breaking the seal.

## 1. File I/O contracts

Any file created or edited under a honeycomb task gets (or keeps) a header stating:

- **INPUT:** what it reads (files, env keys by NAME only, chain data, commands).
- **OUTPUT:** what it writes/emits (files, reports, alerts, transactions).
- **OWNER:** the single role cell responsible (scout / router / auditor / hunter / ops / risk / stealth).
- **REVIEWER:** the cell that checks the output (never the same as OWNER).

Config and venue files additionally record their verification proof inline
(see `venues.json` `source` fields). A file without a contract is unfinished.

## 2. Review routing (every output, no exceptions)

| Output type | Owner | Reviewer | Review means |
|---|---|---|---|
| Scan/quote/indicator numbers | scout | auditor | re-run the command, compare figures |
| Route/venue wiring, code edits | router/ops | auditor + risk | tests green, `verify` clean, policy limits respected |
| Profit/risk claims | hunter | risk | receipts or it didn't happen |
| Docs, reports, handoffs | any | auditor | `docs --check` clean, no secrets in text |
| Transactions (deploy, allowlist, payout) | ops | risk + owner YES | simulation first, caps checked, explicit approval |

A reviewer that cannot verify blocks the change: the output goes back to OWNER
with the failing command output attached. No silent fixes, no skipped checks.

## 3. Instant error resolution

1. An error is pasted with the exact command + full output — never paraphrased.
2. Fix at the cause: wrong address/ABI/param first, code second, config last.
3. Re-run the SAME command that failed; only its green counts as resolved.
4. If the fix touches sealed code: unlock → fix → `npm test` → `docs --check` →
   `seal --yes` → `verify` → commit. One cycle per change-set, never per file.

## 4. Multi-file speed rules (the honeycomb flip pattern)

- Batch all independent reads/edits in one tool block; never one file per round trip.
- One unlock covers the whole change-set; one test run; one seal.
- Generated docs (`docs`, `README`, `CHANGELOG` entry) are part of the change-set,
  not a follow-up.
- The change-set commits once, with the proof (tests, verify, live quotes) in
  the message — never "wire-up later".

## 5. Standing parameters (enforced 100% of the time)

- Secrets are NAMES in files, values only in Settings → Secrets. A value in
  chat, code, docs, or a report is a breach: rotate it.
- `executable: false` until the contract allowlists the venue AND the owner
  says YES on that venue. Quote-only venues are priced, never approved.
- Fee 0 marginals for dynamic-fee pools (upper bound — never prunes a real route).
- Zero-liquidity pools are dropped by discovery, not by hand-editing the venue.
- Canonical EIP-55 checksums on every address entering config (`getAddress()`).
- No new quoter ABI reuse across families: new venue kind, new branch, new test.
