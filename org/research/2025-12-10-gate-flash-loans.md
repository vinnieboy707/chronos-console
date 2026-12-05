# Ingested source — Mastering Flash Loans: A Comprehensive Guide for DeFi Enthusiasts

**Publisher:** Gate.com Crypto Wiki · **published:** 2025-12-10 · **read:** 2026-12-05 · **kind:** explainer (Aave tutorial, no measurements)

**Source:** <https://web3.gate.com/en/crypto-wiki/article/mastering-flash-loans-a-comprehensive-guide-for-defi-enthusiasts-20251210>

**Use:** summary and citation only: no paragraph is reproduced and no quotation runs past 25 words.

## What the source says

- A flash loan is uncollateralised and repaid in the same transaction block.
- If repayment fails the whole transaction reverts, so nothing is left half done.
- Aave is presented as the originator of the instrument.
- Arbitrage across markets is the use the source names.
- The fee is given as a fixed 0.09% of the borrowed amount.
- A test borrower must supply pool liquidity and hold funds for gas.
- The source calls the instrument "double-edged" because it can also be used to attack a protocol.

## Claim audit

Every claim below is this repository's restatement, not the source's prose. Statuses: confirmed, differs, silent, unverified.

| Claim | Source | Status | Repository anchor | Finding |
| --- | --- | --- | --- | --- |
| `atomic-revert` | gate-2025-12-10 | **confirmed** | `contracts/v3/ChronosFlashArbV3.sol (Unprofitable)` | The V3 contract reverts with its own errors (Unprofitable, ZeroMinProfit) rather than leaving a half-finished trade, and the shadow path depends on that same revert to refuse a route. |
| `fee-not-constant` | gate-2025-12-10 | **differs** | `lib/chain.cjs (FLASHLOAN_PREMIUM_TOTAL)` | This console stores no fee at all: it reads FLASHLOAN_PREMIUM_TOTAL from the pool at the block it quotes, so a change on chain cannot make it price a loan at a stale rate. 0.09% is one observation of that read, not a constant. |
| `arbitrage-use` | gate-2025-12-10 | **confirmed** | `lib/scan.cjs (candidate)` | The scanner enumerates cycles, optimises size and marks a route a candidate before any send; the whole console is that loop. |
| `liquidation-competition-silent` | gate-2025-12-10 | **silent** | `lib/liquidations.cjs (top3SharePct)` | This repository measures exactly that: winner count, the top three share of events, and a gate requiring at least ten distinct winners before liquidations are worth building for. |
| `close-factor-silent` | gate-2025-12-10 | **silent** | `lib/liquidations.cjs (debtToCover)` | The measurement reads debtToCover from each LiquidationCall event and never computes it, so a path that sends a liquidation would still need Aave close-factor arithmetic per reserve. |
| `gas-bidding-silent` | gate-2025-12-10 | **silent** | `lib/execpolicy.cjs (EXEC_TIP_SHARE_BPS)` | The execution policy already models a priority-fee bid each 125 ms Arbitrum round and bounds the tip at 9000 bps of the surplus above the floor bid. |
| `auction-silent` | gate-2025-12-10 | **silent** | `lib/liquidations.cjs (ATLAS)` | Aave on Arbitrum and Base routes flow through Chainlink SVR Atlas, and the measurement flags which events went through it. The winning bid is not in the event, so kept-profit there is an upper bound. |
| `supply-liquidity-differs` | gate-2025-12-10 | **differs** | `lib/live.cjs (flashEnabled)` | No deposit is required here: the contract borrows from reserves that already hold the asset and repays inside the same call. The only capital needed is gas in the executor wallet. |
| `gas-required` | gate-2025-12-10 | **confirmed** | `lib/execpolicy.cjs (EXEC_MIN_GAS_ETH)` | The executor balance is the gas budget, and below EXEC_MIN_GAS_ETH the engine returns to SHADOW instead of attempting a send it cannot pay for. |
| `profitable-claim` | gate-2025-12-10 | **unverified** | `lib/liquidations.cjs (medianKeptUsd)` | The sentence carries no data. This repository decides with its own gates: median kept above one dollar per liquidation, ten distinct winners, five events a day, all from measured events. |
| `exploitation-risk` | gate-2025-12-10 | **confirmed** | `lib/execpolicy.cjs (MAX_DAILY_GAS_USD)` | The console carries the same concern as a bound: a daily gas budget and a consecutive-revert limit, either of which returns the engine to SHADOW. |

**Totals:** 4 confirmed, 2 differ, 4 silent, 1 unverified, of 11 claims.

## What changed in this repository because of it

- No setting, bound or contract path was added: every claim either matched code that already exists or named a gap this repository does not build.
- The liquidation verdict keeps its measured gates (median kept, distinct winners, events per day); no parameter was imported from the source.
- The one durable change is this note and the registry behind it, so the next reader sees what was read and what it did not settle.

## What the source does not say

- The source does not discuss competing for liquidations, who wins them, or how concentrated the winners are. This repository answers it in `lib/liquidations.cjs (top3SharePct)`.
- The source does not mention the close factor, the share of a borrower debt a liquidation may repay. This repository answers it in `lib/liquidations.cjs (debtToCover)`.
- The source does not discuss gas bidding or how a transaction wins an ordering race. This repository answers it in `lib/execpolicy.cjs (EXEC_TIP_SHARE_BPS)`.
- The source does not mention an auction for liquidation flow. This repository answers it in `lib/liquidations.cjs (ATLAS)`.

Silence is a finding, not a failure: the source simply does not cover these, and each row names the code that does.

## Gaps this source leaves open

- `fee-not-constant` (differs): The number is deliberately absent from the settings; only the live read is trusted.
- `liquidation-competition-silent` (silent): No parameter imported; the measurement and its gate stand unchanged.
- `close-factor-silent` (silent): Recorded as a gap for any future liquidation leg; nothing here signs, so nothing was added.
- `gas-bidding-silent` (silent): The bound is unchanged; the source adds nothing to it.
- `auction-silent` (silent): The verdict already prefers non-auction events and says so in its note.
- `supply-liquidity-differs` (differs): Nothing to change; the source describes a test setup, not the mechanism.

Generated by `lib/sources.cjs` from the registry: editing this file by hand is drift, and `chronos sources --check` fails on it.
