# Camelot v2 + Dromos CL allowlist — owner signing sheet

Contract **0x31837899Aa8e17a5EF802A17e86149216545D076** (Arbitrum One, owner `0xbdf5cC5F73e81E5BE2d495f04BAc1A864372407a`).
Read 2026-11-29, block 528,618,581. Nothing here has been sent.

`chronos watch-allow` says exactly three items are missing:

```
✗ 3 allowlist item(s) missing
  · factory:camelot_v2 0x6EcCab422D763aC031210895C81787E87B43A652 (have: false)
  · factory:dromos_v3  0x88a60ee77392577c355C0acb2A8d476D5a4EC03a (have: false)
  · lookup:dromos_v3   0x88a60ee77392577c355C0acb2A8d476D5a4EC03a (have: 0)
```

Both Curve pools the scanner routes through are **already allowed** (`allowedCurvePools` true for
`0x49b720F1…2A8F` USDC/USDT0 NG and `0x7f90122B…F353` 2pool USDC.e/USDT0), so Curve needs no call.

## Why these are correct (verified on chain 2026-11-29)

| venue | adapter | evidence |
|---|---|---|
| Camelot v2 | V2 pair, pool-direct (`Dex.V2Pair`) | `factory.getPair(WETH, USDC)` = `0x54B26fAf…732c`; pair `factory()` = the factory; router `factory()` = the factory; pair `getAmountOut` = the contract's 30 bps formula exactly (0.001 and 0.1 WETH). Fee measured **30 bps**, so 31 is set (never understates). Its router takes a `referrer` argument the contract does not send → no router leg, no `setRouter`. |
| Dromos CL | CL pool, pool-direct (`Dex.V3Pool`, tick spacing in the leg's `fee`) | pool `0x30c83a…` is a 45-byte EIP-1167 proxy to `0x1642634C8CB1C9f1B84c9a1a08534F8c3F4E89f8` (24,315 B); that code has `uniswapV3SwapCallback(int256,int256,bytes)`, `slot0`, `liquidity`, `factory`, `tickSpacing`, `swap`. The contract implements the same callback. Its V3-style router cannot be called by the UniV2 router leg → no `setRouter`. |

## The three calls

Send from the owner wallet (phone keystore or MetaMask). `eth_call` from the owner returns **ok** for all three
and the gas figures are live estimates at 0.040 gwei.

### 1. `setFactory(0x6EcCab…A652, true, 31)` — Camelot v2

```
to       0x31837899Aa8e17a5EF802A17e86149216545D076
gas      72188   (≈ 0.00000292 ETH)
calldata 0xc691e87f0000000000000000000000006eccab422d763ac031210895c81787e87b43a652
         0000000000000000000000000000000000000000000000000000000000000001
         000000000000000000000000000000000000000000000000000000000000001f
```

`0x1f` = 31 bps. The contract computes pair outputs with this fee; setting it too low makes swaps revert,
too high keeps a little less — 31 is the measured 30 rounded up.

### 2. `setFactory(0x88a60e…C03a, true, 0)` — Dromos CL factory

```
to       0x31837899Aa8e17a5EF802A17e86149216545D076
gas      52197   (≈ 0.00000211 ETH)
calldata 0xc691e87f00000000000000000000000088a60ee77392577c355c0acb2a8d476d5a4ec03a
         0000000000000000000000000000000000000000000000000000000000000001
         0000000000000000000000000000000000000000000000000000000000000000
```

Fee `0`: CL pools carry their fee inside the pool, exactly like Uniswap V3 factories.

### 3. `setV3Lookup(0x88a60e…C03a, 1)` — resolve Dromos pools by tick spacing

```
to       0x31837899Aa8e17a5EF802A17e86149216545D076
gas      48987   (≈ 0.00000198 ETH)
calldata 0xdee53ecf00000000000000000000000088a60ee77392577c355c0acb2a8d476d5a4ec03a
         0000000000000000000000000000000000000000000000000000000000000001
```

## After signing

```
chronos watch-allow     # expect: 0 missing (exit 0)
chronos scan            # Camelot and Dromos legs stop saying AWAITING_ALLOWLIST
```

Until these land, every Camelot and Dromos route is reported as
`AWAITING_ALLOWLIST: <venue> (setFactory(…) [+ setV3Lookup(…, 1)])` — a different, honest reason than
"contract has no adapter", which now only appears for venues with no call path at all (Algebra, Ramses with
its empty pools).

## Still outstanding (not in this sheet)

- `setOperator(<executor>)` — needs the executor address from `chronos executor import` on the phone.
- The three Dromos CL owner calls already prepared in `dromos-live-signing-sheet.md`.
- Curve: nothing; both pools are allowed.
