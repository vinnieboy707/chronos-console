# Top Arbitrum arbitrage bots: how they find trades, where Chronos falls behind, and the fix list

Researched by helper cell I on 2026-11-28 and accepted by the VP. Read-only: nothing was sent on-chain.
Labels: [M] measured in this session, [S] from a cited source, [E] estimate.

## Summary
- Atomic (cyclic) arbitrage on Arbitrum is pennies: the median trade earns $0.03, the mean $1.67, and all bots
  together share about $19K a day [S1]. Most of the money is in CEX-DEX trading (Wintermute, Selini), which needs
  exchange inventory.
- Arbitrum switched from Timeboost to priority-fee ordering (PGA, 125 ms rounds) on 2026-09-23 [S2][S3]. There is
  no express lane to buy any more. Our executor already bids a priority fee (executor.cjs:96–114).
- Our main bottleneck: we scan about 27 times a day, 0.008% of about 345,600 blocks [M]. Every quote is a live
  eth_call, about 295 requests per scan. Winners recompute every block from pool state they keep locally [E].
- A winner seen live: contract 0x8a1b…6180 [M]. Its tx 0xd3248f… was a 2-pool WBTC/WETH cycle worth about $60:
  gross $0.0156, gas $0.0110, net about $0.0045. It used its own capital, empty calldata, and a 0.0024 gwei tip.
- Our research.cjs misses that winner: it drops a transaction that unwraps WETH profit to ETH in the same tx [M].
- Expected value of all the DEX-DEX fixes: about $0–5 a day [E]. Liquidations through Aave's SVR auction remain
  the better use of hours.

## Top contracts
| Contract | Who / type | Evidence | Pattern |
|---|---|---|---|
| 0x27920e8039d2b6e93e36f5d5f53b998e2e631a70 | Wintermute/Kairos CEX-DEX | 26.1M express-lane txs, 36% reverted [S1] | top of block (until 09-23) |
| 0xee2e7bbb67676292af2e31dffd1fea2276d6c7ba | Selini CEX-DEX | 10.0M txs [S1] | same |
| 0xcb43d843f6cadf4f4844f3f57032468aadd9b95c | Wintermute CEX-DEX | 7.0M txs [S1] | same |
| 0x00000000112b9395150ca682820869b2260b66a4 | Selini DEX-DEX atomic | 1.16M txs, 38% reverted [S1] | median $0.02–0.03 |
| 0x00000000280b79b3aa82ec2a795582d1be1fc159 | Selini DEX-DEX atomic | 237K txs, 40% reverted [S1] | same |
| 0x8a1ba3d5b7864621a6214627a85a3f252b2e6180 | DEX-DEX, active 2026-11-28 | about 120 txs a day [M] | $60 cycles, own capital, empty calldata, block positions 2–20 |
| 0xaac629672eff88119ed0c8a55f2e50658f7cf9d1 | Selini DEX-DEX | 147K txs, 92% reverted [S1] | spam probes |

## How they find opportunities
- On-chain probes: a cheap tx reads pool state and trades only when profitable (empty calldata [M]; spam is about
  20% of gas [S4]).
- Backrunning within the block: atomic arbitrage lands late in the block [S1]. The median block holds 13 txs.
- Seeing transactions before the block: the free sequencer feed, or the paid Fast Feed (at least $17 a day) [S3].
- Priority-fee bids under PGA [S2].
- Pool math done locally instead of RPC quotes [E].
- Many vanity sender addresses (parallel nonces) [M][E].
- Own capital, so no flash-loan overhead [M].

## Our bottlenecks
1. Quoting through RPC: SwiftNodes free (250K requests a month) allows about 27 scans a day of about 295 calls each
   (daemon.cjs:107; chain.cjs:235–260) [M]. Covering every block would take about 100M calls a day, so a bigger
   plan alone can't fix it [E].
2. Reacting after the block, and sending from a phone: blockfeed only sees newHeads (blockfeed.cjs:66). The Swap
   fast lane never fires, because SwiftNodes free has no log subscriptions (providers.cjs:68) [M]. The executor
   makes 6–7 RPC calls one after another before signing, an estimated 1–3 s on mobile data [E].
3. Our measurement of winners is biased: research.cjs:68–79 drops WETH unwraps, has no V4 Swap topic, and samples
   only 600 blocks an hour [M].
- Smaller gaps: no Fluid, Maverick2, RamsesV3, DackieSwap, UniV4 or SushiV4 pools (value unknown) [E]. The $0.05
  floor rules out most of a market with a $0.03 median, which is correct under the fail-closed rules [E].

## Ranked fixes (expected profit per hour of effort)
1. Keep liquidations first: `chronos liquidations` already exists. 0 h; an estimated $5–50 a day in volatile weeks.
2. Fix the research.cjs detector: count unwrapped WETH and ETH paid to the sender as profit kept, add the V4
   PoolManager Swap topic, and record each tx's block position and tip. 2–3 h, $0. Proof: tx 0xd3248f…
   classifies as arbitrage with about $0.0156 kept, tested on a fixture from the real chain.
3. `chronos study --days 30` (spec below): 8–12 h, $0, about 20K Etherscan calls a day. It is the go/no-go gate
   for fixes 4–7.
4. Local pool state kept current from V2 Sync and V3 Swap events, with eth_call only for the final simulation:
   20–40 h; quota use drops about 100×. New lib/poolmath.cjs plus chain.cjs, live.cjs, blockfeed.cjs and daemon.cjs.
   Proof: on 1,000 quotes, local math matches QuoterV2 at the same block, and scans reach at least 10,000 an hour.
5. A node that streams logs, so the Swap fast lane fires (the Alchemy work): 1–2 h.
6. Shorter send path: cache chain id and nonce, merge preflight and simulate, reuse the base fee. 4–6 h.
7. Add only the venues the study shows winners use (UniV4 likely first). 12–20 h per family; a V4 contract change
   needs owner approval.
8. The free sequencer feed instead of newHeads: 6–10 h, useless without fix 4.
9. A VM scanner, about $5–20 a month, only after fixes 4 and 6.
- Not recommended: the paid Fast Feed, copying the spam/probe strategy, lowering the floor.
- Decision rule: do fix 2, then fix 3. Build fixes 4–6 only if the study finds at least 50 winning arbitrages a day
  entirely within our 416 pools with a median of at least $0.10. Otherwise put the hours into liquidations.

## Spec: chronos study --days 30
- Source: Etherscan V2, chain 42161, 5 req/s. The daily cap is not verified, so read it at start-up and budget 20%.
- Flags: --days 30, --windows 24, --window-blocks 240, --budget 20000, --resume.
- Method:
  - Find each day's block range with getblocknobytime.
  - getLogs each swap topic in random windows spread across every hour.
  - Group logs by tx; a tx touching 2 or more pools is a candidate.
  - Read its receipt and tx (tip, calldata size), and read factory() once per pool, cached.
  - Price tokens with the Aave oracle at that block.
  - Classify with the fixed research.analyze.
  - Read revert rates for the top 20 contracts with txlist.
- Output: data/study/<date>.json and a TUI table.
  - The top 20 contracts by profit kept and by count, with venues, block position, tip, flash loan or own
    capital, and active days.
  - Venues the winners use that we lack.
  - "Reachable by us": the share of winners' arbitrages that use only our pools (the go/no-go number).
- Budget: about 3,200 calls per day of history, about 96K for 30 days [E].
- Safety: read-only and the key redacted. A refusal stops that day with a written fix. The test stand-in is a
  recorded Etherscan fixture; its real counterpart is a verify-real check that classifies tx 0xd3248f… live.

## Not verified
- Profit per contract under PGA, since the paper stops in April 2026.
- Alchemy's cost for websocket log events, and Etherscan's daily cap.
- Sequencer-feed bandwidth on mobile data.
- The current owner of 0x8a1b….

## Sources
- [S1] Messias & Ferreira Torres, "The Express Lane to Spam and Centralization": https://arxiv.org/html/2509.22143v3
- [S2] Arbitrum docs, PGA: https://docs.arbitrum.io/how-arbitrum-works/priority-gas-auction/pga
- [S3] Arbitrum docs, Fast Feed: https://docs.arbitrum.io/how-arbitrum-works/priority-gas-auction/fast-feed
- [S4] Wang et al., "Blockspace Under Pressure: An Analysis of Spam MEV": https://arxiv.org/abs/2604.00234
- [S5] Solmaz et al., "Optimistic MEV in Ethereum Layer 2s": https://arxiv.org/abs/2506.14768
- [M] Blockscout, Arbitrum One, 2026-11-28: contract 0x8a1ba3d5b7864621a6214627a85a3f252b2e6180 and tx
  0xd3248f32286e6fff948db782542f76d9db1a9410716a92e637a6f6982eabb00f
