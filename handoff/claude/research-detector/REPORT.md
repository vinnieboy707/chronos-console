# Research detector fix (accepted by VP 2026-11-28)
Patch against 2.9.19 (research-detector.patch). Includes the real-chain fixture of tx 0xd3248f… (block 528,356,999).
- Root cause: Arbitrum WETH unwraps burn with a Transfer to 0x0. The old code counted that burn as tokens leaving,
  so the winner netted 0 and was dropped. The burn now counts as profit kept as ETH; a Withdrawal matching its burn
  counts once; a wrap (a mint from 0x0, or a Deposit) is no longer counted as arriving.
- Uniswap V4 PoolManager Swap read (signature from v4-core IPoolManager.sol); each poolId is treated as its own pool.
- New fields: txIndex, tipGwei, baseFeeGwei, unwrappedWei, keptRaw, plus medians in the summary and per contract.
- Tests: research 8/8; the old code fails all 4 new tests. 8 planted bugs, all caught.
- Follow-ups: tui/research.cjs does not print the new fields yet; run `chronos docs` at release.
