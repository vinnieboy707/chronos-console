# Hard-coded prices: audit (cell B2, 2026-11-28)

Scope: `lib/`, `bin/`, `tui/`, `server/` of 2.9.22 + `chronos study`. Line numbers are those of the code **before**
this change (2.9.22 as released into dev). Owner's order: no hard-coded prices; a policy against them; every price
from a live feed.

## Summary

- No literal price (e.g. `ETH = 3000`) existed anywhere in lib/bin/tui/server. Token and ETH prices come from the
  Aave V3 oracle (`getAssetPrice`), gas from `eth_gasPrice` / the block's base fee / each receipt's gas price.
- The real problems were **guesses standing in for a missing or stale price**: the oracle's price age was never
  checked, four fixed oracle prices were treated as live, and in eight places a missing ETH or gas price became 0
  (gas counted as free) or a fixed AI cost was recorded as real.
- The policy scanner (`lib/pricepolicy.cjs`) now reports 273 price-looking literals; every one is a reviewed exception
  in `lib/pricepolicy-allow.json` (118 entries, each with a reason). None is a price.

## On-chain verification (Blockscout, Arbitrum One, 2026-11-28 ~14:10 PT, block time 1795904214)

| Read | Result |
|---|---|
| Pool `0x794a…14aD`.ADDRESSES_PROVIDER() | `0xa97684ead0e402dC232d5A977953DF7ECBaB3CDb` |
| provider.getPriceOracle() | `0xb56c2F0B653B2e0b10C9b928C8580Ac5Df02C7C7` (unchanged) |
| oracle.getSourceOfAsset(WETH) | `0xbD41b1548a5A06544cBcf87c0c54864312842C00` (the ETH/USD source) |
| ETH/USD latestRoundData() | answer 164022137255 ($1,640.22), updatedAt 12 s before the read, answeredInRound = roundId: fresh |
| oracle.getSourceOfAsset(USDC) | `0xB0C9A7122aaB68F75CffD9851E867144DBFF113b` (capped adapter) |
| adapter.ASSET_TO_USD_AGGREGATOR() | `0xDbFF913E9058C1E60446150D23Bb0fFE9144d531` (USDC/USD feed) |
| USDC/USD latestRoundData() | answer 99990647 ($0.99991), 20,579 s (5.7 h) old, complete: fresh under 90,000 s |

This confirms the discovery path the code uses at run time (oracle → getSourceOfAsset → adapter aggregator → Chainlink
round). No feed address is written in the code. The free Blockscout budget (8 calls) did not allow reading the MAI,
LUSD, FRAX and GHO sources; their fixed prices are from the lost audit and are now refused by kind (no round data or a
constant answer) whatever their value. `chronos verify-real price-feeds-live` lists them live from the real oracle.

## Inventory

| # | File:line (before) | Value | Use | Verdict / replacement |
|---|---|---|---|---|
| 1 | lib/chain.cjs:119 (readAave) | oracle `getAssetPrice`, age never checked | every reserve price at startup | **Fixed.** Each price is checked against the Chainlink feed behind its source (lib/pricefeed.cjs); stale (> CHRONOS_PRICE_MAX_AGE_S, default 90000 s), incomplete (answeredInRound < roundId), non-positive or fixed sources are refused: price8 0n, `priceRefused` says why |
| 2 | lib/live.cjs:130 (snapshot) | same, every scan | prices pinned to the scan's block | **Fixed.** Re-checked at the scan's own block and timestamp; a replaced source is resolved again; WETH not live stops the scan |
| 3 | Aave oracle sources for MAI, LUSD, FRAX, GHO | 0.953, 1.00, 1.00, 1.00 (fixed) | were used as live prices | **Fixed.** A source with no Chainlink round data, or a constant answer (round 0), is refused as `fixed`; the token stays a possible middle leg (lib/live.cjs `middle`) but is never borrowed or valued |
| 4 | lib/daemon.cjs:463 (research run) | `ethPrice8: weth ? weth.price8 : 0n` | competitor research gas | **Fixed.** null when WETH is not live; lib/research.cjs:123 leaves `gasUsd` null and never counts it as profitable (`gasUnpriced` count) |
| 5 | lib/realized.cjs:61, 76 | `gasPrice \|\| … \|\| 0n` | realized gas | **Fixed.** null gas price → gasUsd null, `unpriced` counted, `profiting` false while unpriced > 0; refused (not live) prices treated as missing |
| 6 | lib/payout.cjs:31 (gasSince) | `gasPrice \|\| 0n` | gas since last payout | **Fixed.** A receipt without a gas price refuses the payout |
| 7 | lib/payout.cjs:53 (split) | no price check | T1 split | **Fixed.** Refuses without a positive live ETH price (and unknown gas); tui/payout.cjs:46 also requires `priceLive` |
| 8 | lib/executor.cjs:66 (execute) | no price check | live send | **Fixed.** Refuses unless px.live === true and both prices are positive; daemon `pxFor` sets live only when both assets passed their feed check this scan |
| 9 | lib/executor.cjs:128 | `rc.gasPrice \|\| … \|\| 0n` | receipt gas | **Fixed.** Falls back to the transaction's own maxFeePerGas (worst case) |
| 10 | lib/executor.cjs:37 (settle) | `Number.isFinite(gasUsd) ? gasUsd : 0` | late receipts | **Fixed.** An unpriced trade stays pending (never settled at $0) |
| 11 | lib/llm.cjs:17, 38 | fixed $0.02 per AI call recorded | spending ledger | **Fixed.** Requests `usage: {include: true}`; records OpenRouter's `usage.cost`, else `GET /api/v1/generation?id=`; CHRONOS_AI_CALL_USD stays the reservation before a call and the cost for Anthropic (reports none) |
| 12 | lib/study.cjs:171, 202, 337 | `effectiveGasPrice \|\| gasPrice \|\| 0`, `ethPrice8: 0n` | study gas | **Fixed.** Missing gas price → gasWei null → gasUsd null (unpriced), classification passes null |
| 13 | lib/engine.cjs:120 (decide) | `cand.netUsd < floor` with NaN/null passes | approval | **Fixed.** PRICE_UNKNOWN refuses any route whose gas or net is not a finite number |
| 14 | lib/company.cjs:100 | `Number(e.netUsd) \|\| 0` | 24 h net in the report | **Fixed.** An unpriced execution makes the day's net unknown (—) |
| 15 | lib/company.cjs:103, 78, 455 | tax reserve fixed at 30% | treasury KPI and report | **Fixed.** Reads POLICY_T1_TAX_BPS (default 3000) via `taxBpsOf` |
| 16 | lib/daemon.cjs:153, lib/spend.cjs:13 | `CHRONOS_AI_CALL_USD ?? 0.02` | AI reservation | Allowed: owner setting default (a reservation, not a recorded cost) |
| 17 | lib/catalog.cjs, lib/execpolicy.cjs, lib/deploy.cjs, lib/config.cjs | MIN_NET_PROFIT_USD, GAS_CEILING_GWEI, MAX_DAILY_GAS_USD, EXEC_MIN_GAS_ETH, EXEC_GAS_TOPUP_ETH, DEPTH_MIN_USD … ranges and defaults | owner settings | Allowed: settings you approved; values in force come from .env |
| 18 | lib/engine.cjs:104 (floorUsd) | `: 0` | gas term of the floor | Allowed: no gas measured adds nothing; decide() refuses unpriced gas separately |
| 19 | lib/scan.cjs:22 | `GAS_UNITS_ASSUMED * n / 2` | gas units (not a price) | Allowed: calibrated or measured units used when known; priced at live gas and live ETH |
| 20 | lib/milestones.cjs:156–163 | $1 … $100,000 ladder | goals | Allowed: targets, not prices |
| 21 | lib/liquidations.cjs (other cell) | GATES, report sums | research report that never trades | Left as instructed; allowlisted |
| 22 | everywhere | 1e8, 1e18, 10n ** 18n, 10000, 100 … | unit and scale constants | Allowed (global entry, arithmetic only) |
| 23 | everywhere | `> 0n`, `=== 0` | guards | Allowed (global entry, comparisons only) |
| 24 | counters, sums, display | `{ gasUsd: 0 }`, `reduce(…, 0)`, `(x \|\| 0).toFixed(2)` in messages | "nothing yet" zeros and display | Allowed, each per file with its reason |

Full per-literal list: run `node -e "console.log(require('./lib/pricepolicy.cjs').scan())"`.

## Policy

- `lib/pricepolicy.cjs`: lexes lib/bin/tui/server (comments, prose strings and regexes blanked; a quoted number is
  still a number), reports each numeric literal whose nearest name is price-like (price, usd, gwei, eth) and labels
  its role: arith, compare, fallback, value.
- `lib/pricepolicy-allow.json`: reviewed exceptions, each with file, role, name, value and a reason.
- `test/pricepolicy.test.cjs`: fails on any unallowed finding, on a stale entry, on an entry without a reason; also
  proves the scanner catches a planted constant price, price fallback and gas fallback.
- Release gate: new step `prices` (between planted-bugs and tests).
- verify-real: `price-feeds-live` fails unless ETH/USD and USDC/USD are fresh, and lists every refused asset.
