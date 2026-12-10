# Which contract sends which route

Two executors ship side by side. Neither is deployed by this repository; `chronos deploy` sends the one you name.
Nothing here signs.

| Contract | Version | Borrows from | Swaps on | Legs (`Dex`) |
|---|---|---|---|---|
| `contract/ChronosFlashArb.sol` (v1) | 1.x | Aave V3 | Uniswap V3/V2 routers | router only |
| `contracts/v2/ChronosFlashArbV2.json` (v2) | 2.x | Aave V3, Balancer V2 | routers, or pools/pairs of allowlisted factories | routers, V3 pool, V2 pair |
| `contracts/v3/ChronosFlashArbV3.json` (v3) | **3.1.0** | Aave V3, Balancer V2, Morpho Blue, **Uniswap V4 (flash loan)** | routers, pools/pairs of allowlisted factories, Curve (allowlisted), **Uniswap V4 pools** | routers, V3 pool, V2 pair, Curve, **V4 pool** |

The difference that matters: **only v3 sends a Uniswap V4 leg.** v2 can borrow from the V4 PoolManager but cannot trade a
V4 pool, and v1 can do neither.

## How `chronos deploy` picks

`chronos deploy` keeps one artifact per contract and sends exactly one per run (each is hash-checked against its source
before anything is signed):

```
chronos deploy            # v3.1.0 (ChronosFlashArbV3) — the default, and the only build that sends a Uniswap V4 leg
chronos deploy --v1       # v1 (contract/ChronosFlashArb.sol): reachable, but only by naming it
chronos deploy --v2       # v2
```

More than one version flag is refused, and so is an artifact that is not the build its flag implies. That check reads
the artifact itself — its compiled contract name (`ChronosFlashArbV3` is 3.x) and its ABI (does it declare `version()`
returning a string?) — and never its source text, so a comment or a docstring that looks like a version cannot move it.
`chronos deploy` can never ship a non-3 artifact, and `--v3` cannot ship a mislabeled file. v1 and v2 predate
`version()` entirely, so the preflight names them `1.x` and `2.x` with "its ABI has no version()" rather than pretending
they answer.

Before any YES the preflight states, in one screen: the contract, its version and full bytecode sha256; the owner it will
be born with and whether that was pinned with `--owner`; the operator (the engine's executor address); the chain; the gas
table at the current base fee — deploy gas, each setup call's gas and the worst-case total; and the five conditions that
would make it refuse. If any of them applies it says so and stops before the YES, not after:

| refuses | why |
|---|---|
| `owner == operator` | one key would be both the cold owner and a trading operator |
| zero owner | nobody could configure or withdraw from the contract |
| any chain but 42161 | this deploys on Arbitrum One |
| the engine key named as owner | the executor signs live trades; the owner must be a cold key |
| a `.env` key as owner without `--owner` | the engine reads that file; a plain `chronos deploy` must not make one of its keys the owner, so unlock the cold key and name it with `--owner` |

`--plan` sends nothing, so a refusal cannot stop it. When the owner would come from `.env` and `--owner` was not passed, it
prints that refusal as what a real run would do, rather than reporting that none apply.

The three-argument constructor of v1 versus the four-argument constructor of v3 (`aavePool, balancerVault, morpho,
v4PoolManager`) is what the deploy script checks before sending; a lender passed as `0x0` stays unused.

The console approves a V4 route only when the deployed contract answers `version()` with `3.x` **and** `V4()` is the pool
manager the market belongs to (`lib/contractinfo.cjs`). Anything else reports `chronos deploy` as the missing call
instead of quoting a venue it cannot send. `blocked()` on the dashboard names that call verbatim.

## What the v3 V4 leg does

```
execute(...)                          one call, one nonReentrant guard
 └─ V4.unlock(abi.encode(TAG, key, zeroForOne, amountIn))
     └─ unlockCallback(data)          msg.sender == the PoolManager AND the guard is entered
         ├─ key = PoolKey(currency0, currency1, fee, tickSpacing, hooks = 0)
         ├─ PoolId(id) = keccak256(abi.encode(key)); refuse unless the manager holds state for it  (BadPool)
         ├─ swap(key, SwapParams(zeroForOne, -amountIn, limit), "")
         ├─ sync(tokenIn); transfer(tokenIn, manager, owe); settle()      // pay the input
         └─ take(tokenOut, this, get)                                     // collect the output
```

Zero hook, zero arbitrary calls, no ETH at rest, and the manager itself reverts `CurrencyNotSettled()` if a delta is left
open — so the contract cannot end a callback holding a debt. Sources for each decision are cited in the contract next to
the code: flash accounting, unlock callback and deltas, hooks, dynamic fees, and reading pool state.

## Proving it (Arbitrum fork, no keys)

```
forge test --fork-url https://arb1.arbitrum.io/rpc -vv
```

`contracts/forktest/ChronosFlashArbV3Fork.t.sol` runs six tests against the real PoolManager `0x360E…B9FB32`, the real
Balancer vault and the real WETH/USDC 0.05% V4 pool:

| test | proves |
|---|---|
| `test_fork_v4_leg_wins` | a Balancer loan, a **real** V4 swap (0.6702 WETH out for 1000 USDC in), repayment and a cleared profit floor |
| `test_fork_v4_leg_reverts_on_slippage` | an impossible `minOut` reverts `Slippage()` after the swap |
| `test_fork_unlock_callback_rejects_a_wrong_caller` | `unlockCallback` from anyone but the manager reverts `BadCaller()` |
| `test_fork_negative_settlement_reverts_in_the_manager` | taking output and never settling is reverted by the manager (`CurrencyNotSettled`) |
| `test_fork_pool_id_mismatch_and_dynamic_fee_are_refused` | a key with no state reverts `BadPool()`; a `0x800000` dynamic-fee key reverts `BadLegs()` |
| `test_fork_paused_refuses_to_borrow` | a paused contract reverts `IsPaused()` before borrowing |

The fork must run **Cancun**: the PoolManager keeps deltas in transient storage (EIP-1153), so a Paris fork cannot even
call `extsload`. The shipped artifact is still compiled `paris` for the console's own test EVM; `foundry.toml` says
`cancun` because it only builds the fork suite.

A fixed fork block has no free edge, so the winning test's edge comes from a donor leg shaped like a V3 pool. The V4 leg
beside it is the real venue: real pool, real deltas, real settlement, real zero-delta check.
