# Flash lenders on Chronos's chains

Every protocol that offers flash loans or flash swaps on Arbitrum One (live), Ethereum, Base and Solana (read-only), what
each charges, how much of our assets it can lend, and which ones the contract already uses. The machine-readable copy
is [`reference/flash-lenders.json`](reference/flash-lenders.json). It supersedes `reference/FLASH_LENDERS.md`, which
describes the four-source v2.2 contract.

**When and how this was read.** Between 2026-12-19 02:20 and 02:23 UTC. Each chain was read as two `Multicall3.aggregate3`
batches, sent with `eth_call` through the Blockscout MCP (`read_contract`) and decoded locally with ethers 6.17. Multicall3
gave Ethereum blocks 26,661,388 to 26,661,394. On Arbitrum, `block.number` is the L1 block, so it gave 26,661,380 to
26,661,392. Contract identity was checked a second way, with Etherscan V2 `getcontractcreation`: Morpho Blue, the
Uniswap V4 PoolManager and the Balancer V3 Vault have the same deployer on every chain.

**What was not read.** Base: `api.blockscout.com` answered **402 Payment Required** for chain 8453, and no keyless Base RPC
is reachable from this session. Base addresses are confirmed only as existing contracts. Solana: program accounts were
confirmed to exist through Solana Tracker `get_account_info`, but no liquidity was read.

**Contract constraint.** ChronosFlashArbV4 4.3.0 borrows from seven sources: AaveV3, BalancerV2, MorphoBlue, UniswapV4,
BalancerV3, V3PoolFlash and V2PairFlash. It is **47 bytes under** the EIP-170 limit. Any new *kind* of lender therefore
needs a separate lender contract, with its own audit and deploy. That cost is part of the ranking below.

"Available" means what the lender holds and can send right now. For Aave it is `getVirtualUnderlyingBalance`, for Spark
it is `underlying.balanceOf(aToken)`, and for every other lender it is `underlying.balanceOf(lender)`. Amounts are whole
tokens. The V4 PoolManager also holds native ETH, which was not read, so its WETH figure understates it.

## Arbitrum One (live)

| Lender | Address | Fee (how read) | WETH | USDC | USDC.e | USDT0 | WBTC | ARB | Status | Chronos |
|---|---|---|---:|---:|---:|---:|---:|---:|---|---|
| Aave V3 Pool | `0x794a61358D6845594F94dc1DB02A252b5b4814aD` | **5 bps** (`FLASHLOAN_PREMIUM_TOTAL()=5`; to protocol 100 %) | 14,198.5 | 18,071,817 | 484,066 | 6,133,555 | 3,663.9 | 17,222,851 | live; USDC.e reserve frozen, flash bit still on | used (0) |
| Uniswap V4 PoolManager | `0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32` | 0 (docs) | 21.0 + native ETH | 6,631,255 | 30,254 | 1,181,423 | 40.3 | 2,205,743 | live; no V4 swap leg in the same unlock | used (3) |
| Morpho Blue | `0x6c247b1F6182318877311737BaC0844bAa518F5e` | 0 (docs) | 221.8 | 343,889 | 0 | 104,351 | 77.1 | 0 | live | used (2) |
| Balancer V2 Vault | `0xBA12222222228d8Ba445958a75a0704d566BF2C8` | 0 (`getFlashLoanFeePercentage()=0` at collector `0xce88…9f9F`) | 106.3 | 6,235 | 121,659 | 73,132 | 2.55 | 43,984 | winding down (BIP-928) | used (1, last) |
| Balancer V3 Vault | `0xbA1333333333a1BA1108E8412f11850A5C319bA9` | 0 (docs) | 0.43 | 371 | 0 | 1,142 | 0.0001 | 78.8 | live but nearly empty | supported (4) when the owner sets the vault |
| Dolomite Margin | `0x6Bd780E7fDf01D77e4d475c821f1e7AE05409072` | 0 (operate: Withdraw, Call, Deposit; docs, not read) | **382.3** | 1,357,742 | 33,191 | 38,968 | 36.5 | 2,064,354 | live, 78 markets | **not used** |
| Euler v2 (EVK) | factory `0x78Df1CF5bf06a7f27f2ACc580B934238C1b80D50`, EVC `0x6302ef0F34100CDDFb5489fbcB6eE1AA95CD1066` | 0 (whitepaper) | unverified | unverified | — | unverified | unverified | — | live, 323 vault proxies | not used |
| Silo V2 (ERC-3156) | not read | per-silo `flashFee` | unverified | | | | | | live (per arb-contracts LENDERS.md) | not used |
| V3-style pool flash | see below | the pool's fee tier | | | | | | | live | used (5) |
| V2 pair flash | per pair | 25–30 bps | not read | | | | | | live | used (6) |
| Radiant | — | — | — | | | | | | shut down after the Oct 2024 exploit (not re-verified) | — |
| Fluid | — | — | — | | | | | | no public flash lender: Fluid's own periphery borrows through Instadapp FLA | — |

### V3-style pools, WETH/USDC (Arbitrum)

All four factories were read on chain (`getPool` or `poolByPair`), followed by `balanceOf` at each pool.

| Pool | Address | WETH | USDC |
|---|---|---:|---:|
| Uniswap V3, 5 bps | `0xC6962004f452bE9203591991D15f6b388e09E8D0` | 10,099.8 | 3,528,314 |
| Uniswap V3, 30 bps | `0xc473e2aEE3441BF9240Be85eb122aBB059A3B57c` | 1,533.8 | 235,396 |
| Uniswap V3, 1 bp | `0x6f38e884725a116C9C7fBF208e79FE8828a2595F` | 50.3 | 7,291 |
| PancakeSwap V3, 5 bps | `0xd9e2a1a61B6E61b275cEc326465d417e52C1b95c` | 264.8 | 120,394 |
| PancakeSwap V3, 1 bp | `0x7fCDC35463E3770c2fB992716Cd070B63540b947` | 96.2 | 7,015 |
| SushiSwap V3, 5 bps | `0xf3Eb87C1F6020982173C908E7eB31aA66c1f0296` | 71.9 | 131,372 |
| Camelot (Algebra) | `0xB1026b8e7276e7AC75410F1fcbbe21796e8f7526` | 80.6 | 10,186 |

## Ethereum (read-only)

| Lender | Address | Fee (how read) | WETH | USDC | USDT | WBTC | DAI | USDS | Status |
|---|---|---|---:|---:|---:|---:|---:|---:|---|
| Aave V3 Core | `0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2` | 5 bps (read) | 275,277 | 525,540,007 | 632,362,478 | 36,524.9 | 27,489,843 | 4,064,046 | live |
| Aave V3 Prime | `0x4e033931ad43597d96D6bcc25c280717730B58B1` | 5 bps (read) | 1,954.2 | 832,755 | not listed | not listed | not listed | 51,621 (frozen) | live |
| **SparkLend** | `0xC13e21B648A5Ee794902342038FF3aDAB66BE987` | **0** (`FLASHLOAN_PREMIUM_TOTAL()=0`) | **161,071** | 613,479 | 12,909,838 | 1,600.3 | 59,474,037 | 134,363,998 | live; flash bit on for all six |
| Maker DssFlash | `0x60744434d6339a6B27d73d9Eda62b6F66a0a04FA` | 0 (`flashFee(DAI, 1M)=0`) | — | — | — | — | **500,000,000** (`max()`) | 0 (DAI only) | live |
| Morpho Blue | `0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb` | 0 | 18,737.9 | 89,786,100 | 44,121,067 | 6,580.3 | 469,526 | 565,354 | live |
| Uniswap V4 PoolManager | `0x000000000004444c5dc75cB358380D2e3dE08A90` | 0 | 581.9 + native ETH | 37,866,559 | 43,062,275 | 685.2 | 399,277 | 85,129,113 | live |
| Balancer V2 Vault | `0xBA12…F2C8` | 0 (read) | 1,239.1 | 245,454 | 76,037 | 10.7 | 71,804 | 0 | winding down |
| Balancer V3 Vault | `0xbA13…9bA9` | 0 | 13.1 | 9,205 | 1,740 | 0.24 | 1.09 | 0 | live |
| Euler v2 | factory `0x29a56a1b8214D9Cf7c5561811750D5cBDb45CC8e` | 0 | unverified (923 vaults) | | | | | | live |
| dYdX SoloMargin | `0x1E0447b19BB6EcFdAe1e4AE1694b0C3659614e4e` | ~0 (2 wei) | 1,598.6 | 835,079 | 0 | 0 | 1,535,864 | 0 | legacy; whether `operate` still accepts flash calls was not tested |
| Uniswap V3, WETH/USDC | 5 bps `0x88e6…5640`; 30 bps `0x8ad5…e6D8`; 1 bp `0xE055…939F` | tier | 31,262 / 26,716 / 1,398 | 9,322,421 / 30,830,751 / 907,052 | | | | | live |
| PancakeSwap V3, WETH/USDC | 5 bps `0x1ac1…9D36`; 1 bp `0x1445…0b31` | tier | 59.2 / 66.5 | 14,336 / 23,576 | | | | | live |

## Base (not yet deployed; liquidity not read)

| Lender | Address | Fee | Status |
|---|---|---|---|
| Aave V3 Pool | `0xA238Dd80C259a72e81d7e4664a9801593F98d1c5` | not read | contract exists (Etherscan creation block 2,357,134) |
| Morpho Blue | `0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb` | 0 | exists (block 13,977,148) |
| Uniswap V4 PoolManager | `0x498581fF718922c3f8e6A244956aF099B2652b2b` | 0 | exists (block 25,350,988) |
| Balancer V3 Vault | `0xbA1333333333a1BA1108E8412f11850A5C319bA9` | 0 | exists (block 25,343,854) |
| Balancer V2 Vault | `0xBA12222222228d8Ba445958a75a0704d566BF2C8` | not read | unverified on Base (the address comes from `lib/networks.cjs`) |
| Euler v2 | factory `0x7F321498A801A191a93C840750ed637149dDf8D0` | 0 | exists (block 22,282,408) |
| Uniswap V3 / PancakeSwap V3 / Aerodrome Slipstream pools | Uni V3 factory `0x33128a8fC17869897dcE68Ed026d694621f6FDfD` | tier | unverified |

## Solana (read-only)

| Protocol | Program | Fee | Status |
|---|---|---|---|
| Jupiter Lend Flashloan | `jupgfSgfuAXv4B6R2Uxu85Z1qdzgju79s6MfZekN6XS` | **0** (docs: "no fees") | program exists. jup.ag/lend shows 427M USDC and 2.52M SOL *deposited*; that is supply, not free liquidity, and is unverified |
| Kamino Lend | `KLend2g3cP87fffoy8q1mQqGKjrxjC8boSyAYavgmjD` | 0.001 % (docs; set per reserve) | exists. One flash borrow per transaction, and no CPI |
| marginfi v2 | `MFv2hWf31Z9kbCa1snEPYctwafyhdvnV7FZnsebVacA` | not verified | exists |
| Save (Solend) | `So1endDq2YkqhipRh3WViPa8hdiSpxWy6z3Z6tMCpAo` | 0.3 % (reference `flash_loan_fee_wad`) | exists. Docs: flash loans are "limited" |
| Port Finance | `Port7uDYB3wk6GJAw4KT1WpTeMtSu9bTcChBHkX2LfR` | not read | exists; activity not verified, so treat it as inactive |

## Which ones are worth adding

Each lender is measured against what V4 4.3.0 already reaches for free: Morpho, V4, Balancer V2 and V3, and the pools.
The contract borrows from one lender per trade, so what matters is the **largest single zero-fee lender** for each asset.

| Asset (Arbitrum) | Largest zero-fee lender in use today | Dolomite would add | Aave at 5 bps |
|---|---|---|---|
| WETH | Morpho, 221.8 | **382.3** (+160.5 WETH of zero-fee depth) | 14,198.5 |
| USDC | V4, 6,631,255 | 1,357,742 (nothing new) | 18,071,817 |
| USDT0 | V4, 1,181,423 | 38,968 (nothing new) | 6,133,555 |
| WBTC | Morpho, 77.1 | 36.5 (nothing new) | 3,663.9 |
| ARB | V4, 2,205,743 | 2,064,354 (nothing new) | 17,222,851 |

1. **Arbitrum: nothing is worth a second lender contract today.** Dolomite (0 fee, on chain) is the only measured gain,
   and it helps only WETH loans between 222 and 382 WETH. In that band it saves 5 bps over Aave: 0.11 to 0.19 WETH
   a trade. Its callback (`operate` with `Call` → `callFunction`) is also the most involved of all the candidates.
   **Euler v2** (0 fee, the simplest callback: `flashLoan` → `onFlashLoan`) cannot be ranked until its 323 vaults are
   summed, which is open work below. Balancer V3 on Arbitrum holds almost nothing, so turning it on gains little.
2. **Ethereum, when it goes live: Spark first.** Spark is zero-fee, its flash bit is on for every asset we trade, and it
   holds 161,071 WETH. That is 8.6× Morpho's 18,738 and 59 % of Aave Core's 275,277. Spark also holds 12.9M USDT,
   59.5M DAI and 134.4M USDS. Spark is an Aave V3 fork with the same `executeOperation` callback, so an Ethereum build
   *may* be able to point the AaveV3 source at Spark's pool with no extra bytecode. That is not verified. It must be
   checked against V4's Aave path and a fork test first.
3. **Ethereum: Maker DssFlash** lends up to 500M DAI at zero fee through ERC-3156. That is worth it only if DAI routes
   appear, and it needs bytecode.
4. **Solana:** Jupiter Lend is zero-fee and Kamino charges 0.001 %. Neither applies until Solana trades, and liquidity is
   unverified.

## Sources

- Aave flash loans: https://aave.com/docs/aave-v3/guides/flash-loans
- Balancer V2: https://docs-v2.balancer.fi/reference/contracts/flash-loans.html · V3: https://docs.balancer.fi/concepts/vault/flash-loans.html
- Morpho: https://docs.morpho.org/learn/concepts/flashloans/
- Uniswap V4 flash accounting: https://developers.uniswap.org/docs/protocols/v4/concepts/flash-accounting · V3 flash: https://developers.uniswap.org/docs/protocols/v3/guides/flash-swaps/getting-started · V2: https://developers.uniswap.org/docs/protocols/v2/guides/flash-swaps
- Euler EVK whitepaper: https://github.com/euler-xyz/euler-vault-kit/blob/master/docs/whitepaper.md · addresses: https://github.com/euler-xyz/euler-interfaces (addresses/42161, /1, /8453)
- Fluid periphery: https://github.com/Instadapp/fluid-contracts-public/blob/main/contracts/periphery/SPEC.md
- Jupiter Lend: https://developers.jup.ag/docs/lend/flashloan · https://developers.jup.ag/docs/lend/program-addresses
- Kamino: https://docs.kamino.com/products/multiply/concepts · https://deepwiki.com/Kamino-Finance/klend/3.5-flash-loans
- Save: https://docs.save.finance/developers/flash-loans
- ChronosFlashArbV4 lender notes: chronos-arb-contracts `docs/LENDERS.md` (main)
- Dolomite, Spark, Silo and Maker addresses come from on-chain reads. Their docs pages were not opened in this pass
  (`sources_unread` in the JSON).
