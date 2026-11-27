# Skill: Strategy OPSEC

## Job
Reduce what our public footprint reveals about the strategy — without breaking auditability, tax reporting or the law.

## What actually leaks
1. **Calldata**: function selectors, token addresses, pool addresses, amounts, route length.
2. **Contract source**: allowlisted factories, fee assumptions, leg cap, lender set.
3. **Behaviour**: revert rate, cadence, block position, gas bid pattern.
4. **Public artifacts**: dashboards, write-ups, tx hashes in docs, screenshots with addresses.

## Hardening ladder (cheap → structural)
1. Generic selectors and packed route payloads; no descriptive revert strings in new code.
2. No strategy constants in comments, README or docs that ship publicly.
3. Separate deployer, executor and payout addresses. Fresh deployer per contract generation.
4. Keep thresholds and venue priority in `.env`/DB, not in source.
5. Publish *research* code; keep the live signer, sizing ladder and route scoring private.
6. Accept that a **successful** tx always reveals its transfers. The moat is refresh rate and coverage, not secrecy.

## Honest limits
- Obfuscating calldata raises copy cost only. It is not secrecy and not legal protection.
- Never obfuscate to hide funds from the owner, an auditor or a tax authority.
- No sandwiching, no oracle manipulation, no wash trading, no spoofing. Arbitrage only.
- Tax: every payout path keeps the 30% vault split; do not restructure it for opacity.

## Deliverable per release
A one-page leak review: what a competitor learns from one of our winning txs, and which of items 1–5 changed since the last release.
