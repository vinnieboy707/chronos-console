# Prices

Chronos never hard codes or guesses a price. Every number it acts on in dollars comes from a live source, and a
value that cannot be read live is unknown (null), never zero.

| What | Live source | When it is not live |
|---|---|---|
| Token and ETH prices | Aave V3 oracle `getAssetPrice`, checked against the Chainlink feed behind it (`lib/pricefeed.cjs`) | the asset is refused: `price8` 0n, never borrowed, never valued in USD (it may still be a middle leg of a route) |
| Gas price | `eth_gasPrice` / the block's base fee; a receipt's own `gasPrice` / `effectiveGasPrice` | gas is unknown: never profitable, never settled, payout refuses |
| AI cost (paid models only; free models cost nothing) | the paid model's price in OpenRouter's live model list (`GET /api/v1/models` `pricing`; Anthropic's model priced from its `anthropic/…` entry); what a call cost: OpenRouter's own report (`usage.cost`, else `GET /api/v1/generation?id=`), else the tokens used × the live price | the paid call is refused (fail closed): no reservation or cost is ever a fixed amount |

## Price feed check

At startup (`readAave`) and at every scan's block (`snapshot`), for every Aave reserve:

1. `getSourceOfAsset(asset)` on the oracle (the oracle itself is read from the pool's addresses provider). No address
   is written in the code.
2. The source is classified:
   - **chainlink**: it answers `latestRoundData()` (a Chainlink proxy, e.g. ETH/USD).
   - **capped**: a capped stable adapter (USDC, USDT, DAI): followed to its `ASSET_TO_USD_AGGREGATOR()` feed.
   - **ratio**: an LST ratio adapter (wstETH, rETH, weETH, ezETH, rsETH): checked through its
     `BASE_TO_USD_AGGREGATOR()` feed (ETH/USD).
   - **fixed**: no Chainlink round data at all, or a constant answer (round 0). Always refused. On Arbitrum One in
     2026-11 the oracle returned fixed prices for MAI (0.953), LUSD, FRAX and GHO (1.00).
3. The feed is fresh when `answer > 0`, `answeredInRound >= roundId` and `updatedAt` is at most
   `CHRONOS_PRICE_MAX_AGE_S` old at the block being priced (default 90000 s: Chainlink's 24 h heartbeat plus 1 h;
   USDC/USD and DAI/USD were 6.7 h and 9.6 h old when last read).

A source Aave governance replaces is resolved again on the next scan. If WETH is refused the scan stops (gas cannot
be valued). The engine refuses any route whose gas or net is unpriced (`PRICE_UNKNOWN`); the executor sends nothing
without live asset and ETH prices.

`chronos verify-real` runs `price-feeds-live` against the real oracle: it fails unless ETH/USD and USDC/USD are fresh,
and lists every refused asset with the reason.

## Where an unknown stays unknown

- Research (`lib/research.cjs`): no live ETH price → `gasUsd` null, never profitable (`gasUnpriced` counts them).
- Realized profit (`lib/realized.cjs`): a receipt without a gas price, or an asset without a live price → null and
  counted in `unpriced`; `profiting` stays false while anything is unpriced.
- Payout (`lib/payout.cjs`): a receipt without a gas price, or no live ETH price → refuses to compute.
- Executor (`lib/executor.cjs`): a receipt without a gas price is valued at the transaction's own `maxFeePerGas`
  (the worst case); a pending trade whose gas cannot be priced stays pending.
- Company report: the 24 h net is unknown when an execution is unpriced; the tax reserve reads `POLICY_T1_TAX_BPS`.

## The policy

`lib/pricepolicy.cjs` scans `lib/`, `bin/`, `tui/` and `server/` for numeric literals next to a price-like name
(price, usd, gwei, eth) and classifies each as a unit (arith), a bound (compare), a fallback or a value. Each must be
a reviewed exception in `lib/pricepolicy-allow.json` with its reason: policy thresholds (gas ceilings, the staleness
limit), "not priced yet" zeros, unit constants, owner settings' defaults and ranges, display formatting.
`test/pricepolicy.test.cjs` fails on any finding not covered, on an entry that covers nothing and on an entry without
a reason; the release gate's `prices` step runs it. Never allowlist a real price: read it from a live feed.
