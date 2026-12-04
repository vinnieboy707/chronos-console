# Contract comparison — ChronosFlashArb V2 vs the mechanics on Arbitrum One

Read with `contract/ChronosFlashArbV2.sol` and `contracts/v3/ChronosFlashArbV3.sol`. This file records what other
contracts on Arbitrum actually do, how that was checked, what V2 already had, and what V3 changes. It is a comparison of
**mechanics**, not a security review of anyone's protocol.

## Method and evidence

- Chain reads at Arbitrum One (chain id 42161), block `529941353`, against the public RPC — not against a document.
- Selector presence was tested the only way bytecode allows: compute `keccak256(signature)[0..4]` and search the
  deployed runtime code for those four bytes. A selector found in code proves the entry point exists; it does not prove
  its behaviour.
- Aave's Pool is an upgradeable proxy (2,400 bytes of runtime), so its selectors are **not** in the proxy's own code.
  The EIP-1967 implementation slot
  `0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc` resolves to
  `0xa6E7d235A5B2fc7811d10669bbe20fA14B658A1e` (23,105 bytes), and `flashLoanSimple` (`0x42b0b77c`) is present there.
- Protocol source used for the callback rules: Aave `IFlashLoanSimpleReceiver` / `FlashLoanLogic`, Balancer V2
  `FlashLoans.sol` / `IFlashLoanRecipient`, Morpho Blue `flashLoan`, Uniswap V4 `PoolManager.swap` / `unlock`, Permit2.
- Third-party arbitrage bots were located from public repositories, and their **code presence** was checked by RPC. Their
  **source** could not be fetched from Arbiscan in this worktree (no Etherscan API key), so no claim about their
  internals is made beyond what their own repository documents.

## Protocol contracts checked on Arbitrum One

| Contract | Address | Runtime | Selector found | Mechanic it proves |
|---|---|---|---|---|
| Aave V3 Pool (proxy) | `0x794a61358D6845594F94dc1DB02A252b5b4814aD` | 2,400 B | `flashLoanSimple` **in impl** `0xa6E7…8A1e` (23,105 B) | one-asset loan, callback `executeOperation`, Pool pulls `amount + premium` |
| Balancer V2 Vault | `0xBA12222222228d8Ba445958a75a0704d566BF2C8` | 24,512 B | `flashLoan(address,address[],uint256[],bytes)` | transfers first, callback, then checks the Vault's balance; repayment is a transfer back |
| Morpho Blue | `0x6c247b1F6182318877311737BaC0844bAa518F5e` | 15,582 B | `flashLoan(address,uint256,bytes)` | fee-free loan; callback `onMorphoFlashLoan`; Morpho pulls `assets` back with `transferFrom` |
| Uniswap V4 PoolManager | `0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32` | 24,009 B | `unlock(bytes)`, `swap(PoolKey,SwapParams,bytes)`, `sync(address)`, `settle()`, `take(address,address,uint256)` | flash accounting: swap inside `unlock`, then settle the input and `take` the output |
| Permit2 | `0x000000000022D473030F116dDEE9F6B43aC78BA3` | 9,152 B | `permit(...)` | signature-based allowance, not a loan mechanism |

## Third-party arbitrage executors on Arbitrum (code presence verified)

| Contract | Address | Runtime | What is verifiable |
|---|---|---|---|
| FlashLoanArbitrage (0xnavarro) | `0x7fca7C822b78329c92F1d115479027a17a023d14` | 5,111 B | code exists on Arbitrum One; its repository documents a single Aave-V3 flash loan, one router, profit forwarded to the owner, deployed 2024-12-22 |
| UniswapV2 arbitrage bot (Ilyaberbx) | `0x3691D652b6d8A6650FB35b8Ea028C88470C0E690` | 5,000 B | code exists; its repository documents a Uniswap-V2 flash-swap between two pairs, owner-only execution, a minimum-profit check |
| ArbExecutor (bit2swaz/arbx) | no address recorded in its docs | — | source-documented: Balancer V2 loan, four DEX kinds (Uni V3, Camelot V2, Sushi, Trader Joe V1), `require(feeAmounts[0] == 0)`, profit requirement `balanceAfter >= amounts[0] + minProfit`, profit swept to owner |

The pattern is consistent: **one** lender, **two** swaps, a minimum-profit check, and profit forwarded to an EOA. V2
already exceeded that: four lenders, five legs, six routers, factory-confirmed pools.

## Mechanic by mechanic

| Mechanic | Where it comes from | V2 | V3 |
|---|---|---|---|
| Loan callback bound to the call this contract started | Aave passes `initiator`; Balancer/Morpho do not | Aave: `initiator == address(this)`; Balancer/Morpho: one-time `keccak256` in storage, cleared in the callback | same, plus the V4 unlock payload is tag+hash bound (`_pendingV4`) |
| Reentrancy guard visible to callbacks | Uniswap/Curve callbacks | `ReentrancyGuard` + `_reentrancyGuardEntered()` | self-contained guard + `guardEntered()` |
| Swap a V4 pool | V4 `PoolManager.swap` inside `unlock`, settle input, `take` output | **no** — V4 is a lender only | **yes** (`Dex.V4Pool`): hookless pools, exact input, delta checked, input settled, output taken |
| Guardian that can pause but never unpause or move funds | Aave `guardian` | **no** — pause is operator-only, unpause owner-only | **yes**: owner, guardian or operator pauses; only the owner unpauses |
| Batched owner configuration | Aave/Uniswap admin patterns | one transaction per setter | `multicall(bytes[])`, owner-only, delegatecall to self |
| Recover force-sent ETH | Compound/Aave rescue patterns | **no** — no `receive`, so forced ETH is stuck | `rescueETH()`, owner-only, emits `Rescued` |
| Route identity on the receipt | MEV/audit practice | event has source/asset/amount/fee/profit | adds `ArbitrageV3(..., routeHash)`, `routeHash = keccak256(source, asset, amount, minProfit, deadline, legs)` |
| Per-leg output measured, never trusted | Uniswap/Curve callback reality | balance delta per leg, `minOut` enforced | unchanged |
| V2 pair fee correctness | Uniswap V2 `getAmountOut` | calls the pair's own `getAmountOut` when it exists, constant fee only as fallback | unchanged |
| Custom errors | modern Solidity | yes | yes, and the helpers are self-contained |
| Two-step ownership | OpenZeppelin `Ownable2Step` | yes (OZ import) | yes, implemented in-file (no import) |
| Transient storage (EIP-1153) | Uniswap V4 uses transient balances | no | **not adopted** — see below |
| Permit2 | canonical allowance layer | no | **not adopted** — no external users to permit |
| V4 hooks | hook delta can change the swap | no | **refused** (`hooks != 0` reverts) until a hook allowlist exists |
| V4 leg under a V4 loan | `unlock` is not reentrant | n/a (no V4 legs) | refused up front with `NestedV4()` |

## Deliberate omissions, with reasons

- **EIP-1153 transient storage** would remove the `_pending*` and `_activePool` storage writes. Arbitrum supports the
  Cancun opcode set, but the artifact would have to move from `evmVersion: paris` to `cancun`, and the local proof chain
  in this repository runs `shanghai` (`test/devchain.cjs`). A gas optimisation is not worth making the shipped artifact
  un-runnable on the proof chain. It is a measured follow-up, not a silent change.
- **Permit2** only matters when a third party signs allowances for this contract. There is no such caller: the owner
  funds it and the executor trades it.
- **Hooks** can return a delta (`BEFORE_SWAP_RETURNS_DELTA_FLAG`), which would let a hook change the amount this
  contract pays or receives. Until there is a hook allowlist with the same rigour as the factory allowlist, hookless
  pools are the only V4 pools accepted.
- **Balancer `batchSwap`** could compress several legs into one Vault call, but it moves execution into Balancer's
  internal accounting and away from the per-leg measured-output rule that catches fee errors. V3 keeps measured legs.

## Build and proof

- Compiler `solc 0.8.24+commit.e11b9ed9`, optimizer on, `runs: 200`, `viaIR: true`, `evmVersion: paris` — the same
  settings as V2, so the two artifacts are comparable.
- `contracts/v3/ChronosFlashArbV3.json`: creation bytecode 19,139 B, **deployed 18,721 B** (under the 24,576-byte
  EIP-170 limit), `bytecodeSha256 49cb41cbf76044eb4e63e050b2f0ca28e8cf888dd6936f8b193cac6dc7edf724`.
- `test/contractv3.test.cjs` (not registered in `test/manifest.cjs` — the main agent owns that list) proves on a local
  ganache chain (chain id 42161, shanghai):
  artifact bytecode equals a fresh compile of the shipped source; owner-only configuration; operator-only execution;
  pause by operator and guardian, unpause by owner only; a 2-leg Aave execution with a measured 5 USDC profit; the
  `routeHash`; a V4 pool used as a venue inside an Aave loan; `NestedV4`; bad leg shapes; callback spoofing; owner
  `multicall`; forced-ETH rescue; owner-only withdraw. Result: **2 tests, 2 pass, 0 fail**.

## What is not true yet

- V3 is **not deployed** and has **no third-party audit**. The live address remains
  `0x31837899aa8e17a5ef802a17e86149216545d076` (V2). `contracts/v3/` is prepared source, not a release.
- The engine cannot build a V3 route yet: `Leg` gained `tickSpacing` and `hook`, so `lib/engine.cjs` `buildRunParams`
  needs a V3 encoder before any V3 deployment is usable. That is outside this file's ownership.
- The local proof uses stand-ins for Aave, routers and the V4 PoolManager. It proves this contract's flow, not that a
  third-party protocol behaves identically on mainnet; `chronos verify-real` and a forked simulation remain the real
  checks.
