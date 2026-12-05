# MAINNET STATE — what is actually on Arbitrum One

Verified 2026-12-03 against chain id `42161` and the sealed `ingest/chronos-console` 2.9.79 tree. Every value below came
from a chain read or an Etherscan response during this audit, not from a document. Nothing here is an estimate.

Re-checked 2026-12-04 against the sealed 2.9.80 tree after the owner authorised the deployment; the new measurements are
in the last section.

**This file replaces every earlier statement in this repository that the contract has not been deployed. Those
statements were wrong.** `README.md` said "never deployed" and `MAINNET-DEPLOY-PROMPTS.md` built its ordering on that
assumption; both are corrected to point here.

## What is left: the six steps the console lists

The contract is already deployed, so the remaining work is not a deployment. `chronos mainnet --yes` prints
exactly six steps on 2026-12-05 ("headless plan: 6 step(s) left, listed above. Nothing was sent."), reproduced here as
the shortest true description of the endgame. It also prints what is done: device approved, `ARB_RPC_URL`,
`TAX_RESERVE_VAULT`, `PAYOUT_WALLET_ADDRESS`, engine running, contract v2 deployed at
`0x31837899Aa8e17a5EF802A17e86149216545D076`.

| # | Step | Who |
|---|---|---|
| 1 | Cloud Shell `mainnet-cloud.sh`: HSM key + engine; prints executor address and KMS version | owner |
| 2 | `chronos keys` | owner — hidden prompts, needs a TTY |
| 3 | `chronos service install` | owner |
| 4 | `chronos cloud-pack` | owner |
| 5 | `chronos set CHRONOS_EXECUTOR_ADDRESS 0x…` | agent, once the public value is known |
| 6 | `chronos set CHRONOS_EXECUTOR_KMS_KEY projects/…/cryptoKeyVersions/N` | agent, once the public value is known |

**The database step that used to be #1 is closed by measurement.** On 2026-12-05 `chronos verify-real` reported
`portal-grants` **pass** — 28 tables and views from `server/schema.sql`, each revoking `anon`, none selectable by a
signed-out visitor — and a signed-out request with the portal publishable key returned `HTTP 401 · 42501 permission
denied` for `chain_policies` and `mainnet_progress` alike. The earlier claim in this file that those two views were
readable was true of the deployed database before the schema ran, and is no longer true of it.

**A typed `YES` cannot reach the prompt while the three raw signing keys are set.** `deploy`, `payout`, `executor`
and `owner` test for raw signing keys at startup, before the command switch, and exit **78**; the YES prompt is never
reached, so repeating `YES` in any case cannot help. Verified 2026-12-03: `chronos deploy --v2 --plan` →
`raw signing key in Settings → Secrets / shell: GAS_WALLET_PRIVATE_KEY, TAX_RESERVE_WALLET_PRIVATE_KEY,
PAYOUT_WALLET_PRIVATE_KEY` · exit 78, nothing sent. Deleting the three names costs nothing: the three ADDRESSES are
public and stay in `.env`.

The KMS key and executor address are **not recorded anywhere the console reads**: neither is in `.env` (26 names) nor
in the shell, and `data/keystore/` does not exist, so no owner or executor keystore does either.

## The contract that exists

| Fact | Value | Source |
|---|---|---|
| Address | `0x31837899aa8e17a5ef802a17e86149216545d076` | `CHRONOS_FLASH_ARB_ADDRESS` in `.env` |
| Runtime bytecode | 13,436 bytes | `eth_getCode` at head |
| Creation transaction | `0x393f3a92b97cfeeea8ae3f94897dda361eb91de6bf5d295ea4769ef42fe5ef67` | Etherscan `getcontractcreation` |
| Block / time | `527701563` · 2026-11-26T10:30:11Z | same |
| Creator = owner | `0xbdf5cc5f73e81e5be2d495f04bac1a864372407a` | `owner()` |
| `MAX_LEGS()` | 5 | `eth_call` |
| `POOL()` | Aave V3 Pool `0x794a6135…14aD` | `eth_call` |
| `VAULT()` | Balancer V2 vault `0xBA122222…F2C8` | `eth_call` |
| `paused()` | false | `eth_call` |
| ETH balance | 0 | `eth_getBalance` |
| `maxLoan(WETH)` | 17.655154231013573577 WETH | `eth_call` — caps are set, not zero |
| Routers allowed | **6 of 9** venue routers | `allowedRouters` per `venues.json` |
| Allowlist gaps | `factory:camelot_v2`, `factory:dromos_v3`, `lookup:dromos_v3` | `chronos watch-allow` (exit 1) |
| Operator on chain | **`0xf98C2648D480DfBe80F79c97Ac2ce476C20B6362`** (`GAS_WALLET_ADDRESS`) — `operators()=true`, 0.005 ETH | `operators()` + `eth_getBalance` |
| Executor registered in the console | **no** — `CHRONOS_EXECUTOR_ADDRESS` / `CHRONOS_EXECUTOR_KMS_KEY` unset; no `data/keystore/` | env + file check |
| Other balances | owner `0.0001105725370848` ETH, `PAYOUT_WALLET_ADDRESS` `0.005` ETH, `TAX_RESERVE_VAULT` `0.0` ETH | `eth_getBalance` |
| Arbiscan source | **not verified** (`Proxy: 0`, no source) | Etherscan `getsourcecode` |
| Console receipt | **absent** — `data/deployments.jsonl` does not exist | file check |

So the setup was partly run: loan caps, 6 routers and **one operator** are on chain. The contract is still inert for a
different reason: the console holds no key that can sign for that operator — the executor address is not registered
(`CHRONOS_EXECUTOR_ADDRESS`), the KMS key version is not registered, and there is no keystore on this machine. An
operator that exists on chain and an executor the engine can actually sign with are two different facts, and only the
first is true today.

## The finding that changes the plan: the deployed bytecode is not the shipped bytecode

| | Bytes | sha256 |
|---|---|---|
| Sealed artifact `contract/ChronosFlashArbV2.json` | 14,089 | `42fd1ca6e40d0759f5326b3bcdf5fc4825b971353ac88e906ad9c2096fd5e86f` |
| Creation bytecode on chain (Etherscan) | 14,020 | prefix of equal length: `7c35f4bc09337cdd436fa0d89e62434af75efda6b6265dd1f3db49ef0bb315ae` |

The on-chain creation code is **69 bytes shorter** and diverges from the artifact at byte 14 — inside the constructor
preamble, before any function body. That is not a constructor-argument difference (arguments would make it *longer*, and
they are appended at the end). It is a different compilation.

The contract was deployed on 2026-11-26, when this repository was around 2.9.21–2.9.5x. The sealed artifact is from
2.9.79 (2 December). `docs/RELEASING.md` treats the artifact's `bytecodeSha256` as the identity of what ships, and P4 of
`MAINNET-DEPLOY-PROMPTS.md` compares the deploy plan's bytecode hash against it. **That comparison would fail against the
live address — correctly.**

Two consequences, and they are the owner's decision, not an agent's:

1. `chronos deploy --v2` run today would *not* deploy the sealed artifact. It would see an address at
   `CHRONOS_FLASH_ARB_ADDRESS`, treat it as already deployed, and send the remaining setup transactions (operator,
   three factory allowlist entries, gas top-up) to the **older** bytecode. That configures a contract that is not the
   one in the archive and has not been reviewed against it.
2. Reaching the "finished product" bytecode means deploying a **new** address from the 2.9.79 artifact, then moving
   the caps and allowlist to it. The old address stays owned and withdrawable (`CHRONOS_FLASH_ARB_V1_ADDRESS`), and
   any funds on it remain the owner's.

Neither path is safe to choose on the owner's behalf, and neither has been taken. No transaction was sent during this
audit.

## Other verified gaps

| Gap | Evidence | Who can close it |
|---|---|---|
| `deploy`/`payout`/`executor`/`owner` refuse with **exit 78** | `chronos deploy --v2 --plan` → "raw signing key in Settings → Secrets: GAS_WALLET_PRIVATE_KEY, TAX_RESERVE_WALLET_PRIVATE_KEY, PAYOUT_WALLET_PRIVATE_KEY" | owner (delete the three names) |
| Operator exists but cannot sign | `0xf98C…6362` is `operators()=true` with 0.005 ETH, but `CHRONOS_EXECUTOR_ADDRESS` and `CHRONOS_EXECUTOR_KMS_KEY` are unset and no keystore exists | agent can `set` both once the public values exist; HSM creation is owner (P3) |
| No deploy receipt | `data/deployments.jsonl` missing | agent can reconstruct from chain, marked `reconstructed: true` |
| Source unverified on Arbiscan | `getsourcecode` returns no source | owner approves the verification submission |
| Portal database readable by anon | `verify-real`: `chain_policies` and `mainnet_progress` readable signed-out; 26 of 28 revoked relations still readable, 3 return rows | owner (SQL block printed by `verify-real`) |
| Base liquidations need a paid Etherscan tier | `verify-real`: "Free API access is not supported for this chain" | owner ($199/mo) or leave unset |
| Money policy on defaults | `POLICY_T1_TAX_BPS` and `MAX_DAILY_DRAWDOWN_USD` unset ⇒ 3000 bps / $25 | owner decides explicitly |
| `GAS_UNITS_ASSUMED` is a guess | set to 900000, never calibrated against a real transaction | agent, after the first send (`chronos gas 0xTX…`) |

## Real-check summary (read-only, sends nothing)

`chronos verify-real` → **17 pass · 3 fail · 7 not run**, exit 1.

- **Pass (17)**, including: both RPCs answer as 42161; 1inch/Etherscan keys accepted; the sequencer feed opens without
  a key and decodes to real transactions; Supabase knows this device (`approved · pairing code QDLT-C4RX`); both alert
  webhooks accept a signed event; the contract-v2 probe runs against the real Aave, Balancer, Uniswap, Sushi and
  Pancake contracts.
- **Fail (3)**: Base liquidations via free Etherscan; the two portal-database exposure checks above.
- **Not run (7)**, each for a named reason: websocket node (none set), Cloud KMS executor key (not created),
  phone executor keystore (no phone keystore here), Google Drive (rclone absent), speech engine (not installed),
  Termux notification (not installed), OpenRouter key (not set).

"Not run is never counted as a pass."

## The live URL

The one thing that is genuinely live and verified today:

- `https://chronos-arbitrum-flash-loan-arbitrage-oet5ct.freebuff.site` — HTTP 200, 15,619 bytes,
  sha256 `fb079841f6aa3321b9afa46da6da815bf612d0a4da50e045265afc7275bd6512`, byte-identical to `site/index.html`.
- Preview environment `…-preview.freebuff.site` is published too, from the same bytes.
- The site is static and does not query the portal database, so the portal-RLS gap does not affect it.

That URL serves the product's description. It does not make the product active: "mainnet active" means a receipt of the
contract's own `Arbitrage` event with a real transaction hash, net of gas actually paid.

## Re-check 2026-12-04 — the authorised deploy attempt sent nothing

The owner authorised the contract deployment on 2026-12-04. **No transaction was sent.** Four separate things block it,
and unsetting the raw keys clears only the first — that step alone does not make the console able to send.

| # | Block | Evidence, measured in this worktree on 2026-12-04 |
|---|---|---|
| 1 | Raw signing keys in the shell | `chronos deploy --v2 --plan` → `refusing to run: raw signing key in Settings → Secrets / shell: GAS_WALLET_PRIVATE_KEY, TAX_RESERVE_WALLET_PRIVATE_KEY, PAYOUT_WALLET_PRIVATE_KEY`, **exit 78**, nothing sent. Even `--plan` stops here, because the guard runs before the command switch. |
| 2 | No signer exists on this machine | `data/keystore/` does not exist, so there is no owner key to open. `chronos owner save` and `chronos keys` need the owner's own terminal and passphrase; an agent cannot create one. Removing the three raw names therefore moves the failure to "no key", it does not enable a send. |
| 3 | `deploy` cannot deploy V3 at all | `bin/chronos.cjs:610` passes only `v2: rest.includes('--v2')`; `lib/deploy.cjs` defines `ARTIFACT` and `ARTIFACT_V2` and no third artifact. The V3 build exists (`contracts/v3/ChronosFlashArbV3.json`, creation bytecode 19,139 B, `bytecodeSha256 49cb41cb…`) but **no command loads it and no `--v3` flag is accepted**. The engine's V3 leg encoder is done; the deploy path for V3 is not. |
| 4 | Owner-only YES inside a TTY | `runDeploy` returns 2 without `process.stdin.isTTY`; the YES is typed by the owner in the shared terminal, never by an agent and never piped. |

Gas is **not** the blocker, which is the one thing this re-check changes from the earlier reading:

| Measurement | Value |
|---|---|
| Creation transaction of the live V2 (`0x393f3a92…ef67`), gas used | 3,017,767 |
| Its effective gas price | 0.020022 gwei |
| What it cost | **0.000060422 ETH** |
| Gas price at block 530,0xx on 2026-12-04 | 0.020014 gwei |
| The same creation at today's price | 0.000060398 ETH |
| Owner balance `0xbdf5cc…407a` | 0.000110573 ETH |
| Covering the creation alone | **yes** — 0.000050175 ETH left over |
| Covering creation + the setup steps + `EXEC_GAS_TOPUP_ETH` | **not established** — the funded top-up alone exceeds that remainder |

So the owner wallet can pay to *create* V3 today, and cannot be shown to pay for the setup that makes it tradeable.

Also true in this release, so the record is not understated: version **2.9.80**, `chronos verify` matches **192 code
files + 7 libraries**, and the V3 contract tests (`test/contractv3.test.cjs`) are registered in `test/manifest.cjs`, so
the gate runs them.

The deployable order, once the owner is at a terminal: remove the three raw key names → `chronos owner save` (passphrase,
never in a chat) → decide V3 vs the live V2 address → add a `--v3` deploy path that loads `contracts/v3/` → `chronos deploy
--plan` → owner types YES. Steps 1, 2 and 6 are the owner's; step 5 is agent work that does not exist yet.

## Re-check 2026-12-04, second reading — the contract is on chain and set up

The owner then opened the keystore in their own terminal (passphrase typed there, never recorded here) and ran the deploy
flow. The console reported every setup step as already satisfied — the executor is an operator, all six venue factories
are allowed, all 26 token caps are set, the executor holds 0.005 ETH — then printed **"Nothing left to send: the contract
is deployed and set up"** and restarted the engine on that contract.

That claim was checked from this worktree, against the address the console is configured with
(`CHRONOS_FLASH_ARB_ADDRESS` in `data/chronos-settings.env`), at block **530,015,655**:

| Read | Result |
|---|---|
| `eth_getCode 0x31837899Aa8e17a5EF802A17e86149216545D076` | **13,436 bytes** — code is there |
| `owner()` | `0xbdf5cc5f73e81e5be2d495f04bac1a864372407a` — the owner keystore's address |
| `paused()` | `0` — not held |
| contract balance | `0 ETH` — the gas lives in the executor, as designed |
| v3-only selector probe | reverted — this is the **V2** runtime, not V3 |

What this settles and what it does not:

- **Settled:** the deployed contract is real, owned by the owner key, unpaused, and fully configured; the engine runs
  against it. Blocks 1 and 2 of the earlier re-check no longer apply — the raw keys are gone and a keystore exists on the
  owner's device (it is deliberately not in this worktree, so `data/keystore/` is still absent *here* and that is correct).
- **Settled:** no new creation transaction was sent this time. The setup found everything already in place, so the
  on-chain state is the deployment recorded earlier, now confirmed rather than assumed.
- **Not settled:** block 3 stands unchanged. `deploy` still cannot deploy V3 (`lib/deploy.cjs` loads `ARTIFACT` and
  `ARTIFACT_V2` only; `bin/chronos.cjs` passes `--v2` and nothing else), so the V3 runtime is not on chain and the
  engine's V3 leg encoder has no V3 contract to send to.
- **Not settled:** "mainnet active" in the sense this file defines it — a receipt of the contract's own `Arbitrage` event
  with a real transaction hash, net of gas actually paid. The last scans found no approved route; nothing has been traded.

## 2026-12-04 — the deployed V2 is not the sealed build

Measured while replacing the end-of-life test EVM. **No transaction was sent**; this is a comparison of code, not a send.

| Read | Bytes |
|---|---|
| sealed `contract/ChronosFlashArbV2.json` → `deployedBytecode` | 13,633 |
| `eth_getCode 0x31837899Aa8e17a5EF802A17e86149216545D076` | 13,436 |
| first difference | byte offset 36 |
| CBOR metadata hash | different on each side |

So the runtime the engine points at was produced by a different build than the artifact that ships and that the test
suite exercises. Both are real, owner-held, configured contracts — but "what the tests prove" is not "what is on chain".

`@openzeppelin/contracts` was not installed when that comparison was made, so the check stopped at the finding. The
artifact was not edited to make the numbers agree.

## 2026-12-04 — where that build came from

Closed, with the compiler installed: the deployed runtime is the build shipped in **2.9.30** and the 197-byte gap is a
later source change, not an unknown build.

| Question | Answer |
|---|---|
| Is the shipped artifact a clean build of its source? | **Yes.** `chronos provenance` compiles `contract/ChronosFlashArbV2.json`'s own source with solc 0.8.24 + OpenZeppelin 5.4.0 (optimizer 200, viaIR, paris) and reproduces `deployedBytecode` byte for byte: 13,633 bytes, sha256 `09448cea…` |
| What is on chain? | 13,436 bytes, sha256 `193d6699…` — a different build, not a corrupted one |
| Which build? | The `chronos-console-2.9.30.tgz` artifact: its creation bytecode is an exact **prefix of the deploy transaction's data** (13,892 of 14,020 bytes; the last 128 are the four constructor addresses) |
| Deploy transaction | `0x393f3a92b97cfeeea8ae3f94897dda361eb91de6bf5d295ea4769ef42fe5ef67`, block **527,701,563**, 2026-11-26T10:30:11Z, from `0xbdf5cc5f…407a` (the owner) |
| Reproduced? | **Yes.** Compiling the 2.9.30 source with the same compiler and settings gives exactly **13,436 bytes**, differing from the live runtime in 312 bytes inside 14 runs: thirteen 20-byte immutable slots and the 32-byte immutable block at the end — all zeros in a fresh compile, the constructor's addresses on chain (`0xBA12…` is Balancer's vault). Every other byte matches |
| Why the 197-byte difference? | 2.9.36 (2026-11-30) made the V2 leg ask the pair for `getAmountOut` instead of computing it from the factory fee. That fix was compiled **after** the deploy, so the contract on chain still carries the fee-donation bug the audit found |

So "what the tests prove" is still not "what is on chain", but for a named reason: the deployed V2 predates the pair-fee
fix, and no later V2 build was ever sent. It cannot be patched in place — the remedy is the V3 deploy, not a rebuild.

Evidence and tooling: `chronos provenance --onchain` prints the three-way comparison (artifact, fresh compile,
`eth_getCode`); `test/provenance.test.cjs` keeps the artifact and its source from drifting apart again.

## 2026-12-04 — what the V2 pair-fee under-ask costs on today's factories

The deployed 2.9.30 build computes a V2 leg's output from a per-factory constant, then **pays the pair the whole
`amountIn` and asks only for that output**:

```
inWithFee = amountIn * (10_000 - feeBps);          // feeBps = v2FeeBps[factory]
amountOut = inWithFee * rOut / (rIn*10_000 + inWithFee);
safeTransfer(pair, amountIn);                       // full input leaves the contract
pair.swap(0 or amountOut, amountOut or 0, this, ""); // pair keeps whatever it did not need
```

So when `feeBps` is above the pair's real fee the difference stays in the pool. That is the direction this repo
configures: `cycles.v2FeeFromQuote` already floors (`fee = 10_000 − gBps − 1`, "never overstate"), then
`deploy.v2Factories` adds it back (`fee: v2Fees[v.id] + 1`), and the pair's own floor arithmetic puts the back-solved
`gBps` a hair under the true `g`, so the two do not cancel: **the stored fee lands 1 bps above the real one**.

On-chain reading, block 530,070,706 (contract `0x31837899…5D076`, pairs are USDC/WETH):

| venue | factory allowlisted | stored `v2FeeBps` | real fee (router quote inverted) | pair depth | `getAmountOut` |
|---|---|---|---|---|---|
| `uniswap_v2` | yes | 31 | 30.00 bps | 20,958 USDC / 13.56 WETH | no |
| `sushi_v2` | yes | 31 | 30.00 bps | 4,722 USDC / 3.06 WETH | no |
| `pancake_v2` | yes | 26 | 25.00 bps | 53.6 USDC / 0.0345 WETH | no |
| `camelot_v2` | **no** (`v2FeeBps` 0, every leg reverts `PoolNotAllowed`) | — | 30.00 bps | 265.7 USDC / 0.171 WETH | yes |

Cost per V2 leg, measured both directions on the three allowlisted factories: **1.003 bps of that leg's notional**,
independent of depth — $0.10 on a $1,000 leg, $0.50 on $5,000, $2.51 on $25,000. A cycle with *k* V2 legs leaks
*k* × 1 bps. The pancake WETH→USDC figures in the same run (solved fees of 29–130 bps) are an artefact of a $53 pool
being asked for a $1,000+ swap; quotes there are not usable and the engine's `saneMarkets` rejects that size anyway.

What stops it from being worse: each leg's `minOut` is the simulated output less `MAX_SLIPPAGE_BPS` (35), so a 1 bps
shortfall passes the leg check; but the final check requires `startBal + fee + minProfit`, so a trade whose simulated
profit is smaller than the donation reverts instead of paying it — about 350k gas ≈ **$0.011** at 0.02 gwei and
ETH $1,546. Thin trades cost a cent in gas; fat ones pay the donation.

**V3 does not remove this on these venues.** The 2.9.36 fix asks the pair's own `getAmountOut` and only falls back to
the constant when the pair lacks it — and all three allowlisted pairs lack it (`getAmountOut` staticcall fails), so the
fallback reproduces exactly today's maths. Only the Camelot pair exposes `getAmountOut`, and that factory is not
allowlisted. The 1 bps leak is a property of the `+1` policy, not of the pre-fix build.

**So: do not pause the V2 legs for this.** Pausing until V3 would surrender the only two V2 venues with real depth
(uniswap_v2, sushi_v2) and would not stop the leak on them once V3 is live. The exposure is bounded at 1 bps per leg —
cents at the sizes these pools can absorb — and the reverted-marginal-trade path costs about a cent. The honest fix is
to make the engine simulate the fee the contract actually stores (`measured + 1`), so `minOut` and `minProfit` stop
being 1 bps optimistic, and/or to set the stored fee to the exact measured value where the quote round-trips. Pause the
legs only if neither is done and zero leak is the requirement.

### What the leak costs at the sizes the ladder can actually pick

Block 530,074,730, ETH $1,567.17, `MAX_SLIPPAGE_BPS` 35 per leg, `MIN_NET_PROFIT_USD` $0.05, reserves 21,124 USDC /
13.45 WETH on `uniswap_v2` (`0xF64Dfe17…`) and 4,765 USDC / 3.03 WETH on `sushi_v2` (`0x57b85FEf…`). Impact is the
engine's own measure — the leg's achieved out/in against a $10 probe, both quoted with the stored 31 bps.

| pair | direction | largest size inside 35 bps | leak there | ladder $200 | ladder $1,000 | ladder $25,000 |
|---|---|---|---|---|---|---|
| `uniswap_v2` | USDC→WETH | **$84** | $0.0084 | 89 bps — refused, $0.0196 | 447 bps — refused, $0.0910 | 5,411 bps — refused, $0.5250 |
| `uniswap_v2` | WETH→USDC | **$84** | $0.0084 | 90 bps — refused, $0.0197 | 448 bps — refused, $0.0914 | 5,416 bps — refused, $0.5260 |
| `sushi_v2` | USDC→WETH | **$27** | $0.0026 | 382 bps — refused, $0.0184 | 1,713 bps — refused, $0.0683 | 8,392 bps — refused, $0.0643 |
| `sushi_v2` | WETH→USDC | **$27** | $0.0027 | 383 bps — refused, $0.0185 | 1,716 bps — refused, $0.0685 | 8,395 bps — refused, $0.0643 |

**The ladder's rungs are not reachable on these pairs at all.** The smallest rung, $200, already costs 89 bps of impact
on `uniswap_v2` and 382 bps on `sushi_v2`; `decide()` refuses any leg over 35 bps, so no rung from $200 up can be
approved through either pair today. The largest trade the guardrails allow is ~$84 and ~$27, and there each V2 leg
leaks **$0.0084** and **$0.0026** — under a cent, against a $0.05 profit floor, with the taker's own impact 4–20× larger
than the fee gap.

Two more things the same numbers say. The leak does not grow with the ladder: past the point where the pool is
saturated the fee gap matters less than the price impact, so even an impossible $25,000 leg leaks only $0.53. And the
leak crosses the $0.05 floor at a leg notional of roughly $500, which is a size neither pool can serve — the two limits
cross in a region the guardrails never enter.

So the 1 bps was worth fixing for honesty — `minOut` and `minProfit` are now the contract's own numbers, and a route
cannot be approved on an edge that only exists in the simulation — but as a running cost on the pairs configured today
it is under a cent per leg at every size the engine will actually pick.

## 2026-12-04 — the V3 deploy attempt: nothing was sent, and why

The owner said YES. Two independent stops, both before any signing:

1. **The raw-key guard refused the command.** `chronos deploy --v3 --plan` exited **78**:
   "refusing to run: raw signing key in Settings → Secrets / shell: GAS_WALLET_PRIVATE_KEY,
   TAX_RESERVE_WALLET_PRIVATE_KEY, PAYOUT_WALLET_PRIVATE_KEY — delete it, use the encrypted keystore
   (`chronos owner save` / `chronos exec`)". The plan itself never ran, so the cost line was never printed, and
   **no transaction was built, signed or sent**. The guard is doing its job: those three variables are in this shell's
   environment.
2. **The deploy moment had a gate that could never pass.** `tooling/triggers.mjs` called
   `chronos contract --probe`, a command `bin/chronos.cjs` does not have — it printed the usage and exited 2, so
   `run deploy` could never succeed even with the keys fixed. Fixed today: the step now runs `chronos provenance`
   (the artifact must be a clean build of its own source), and the deploy note says so. `VOCABULARY.md` §17 named the
   same non-existent command as the probe's anchor; its anchor is now `test/contractv3.test.cjs` for the local-EVM probe
   and `chronos provenance` for the artifact-versus-source comparison.

What the owner has to do, in order, at a terminal they control:

1. Delete `GAS_WALLET_PRIVATE_KEY`, `TAX_RESERVE_WALLET_PRIVATE_KEY` and `PAYOUT_WALLET_PRIVATE_KEY` from the shell and
   from Settings → Secrets; the owner key belongs in the encrypted keystore (`chronos owner save`), never in the
   environment.
2. `chronos deploy --v3 --owner 0xB2B33E9464c060aF8e6B95eaF77FE3954e7E13A0 --plan`, read the cost, then run the same
   command without `--plan` and type YES. The supported route is a fresh v3 owned by `0xB2B3…`: the older build at
   `0x3183…5076` is owned by `0xbdf5…407a` and cannot be configured from the owner account, so it stays untouched.
   See [Deploying contract v3 from your owner account](ingest/chronos-console/docs/OPERATIONS.md#deploying-contract-v3-from-your-owner-account).
3. `node tooling/openwork.mjs done residuals-after-2-9-80-crash-hold-safemode-and-v --proof "<the deploy tx>"`.

Scale, not a quote: the V3 artifact in `contracts/v3/` is 19,139 bytes of creation code (18,721 runtime, inside the
24,576 limit), which is about 3.86 M gas by the standard 32,000 + 200/byte rule — roughly **$0.12** at 0.02 gwei and
ETH $1,580, before Arbitrum's L1 data surcharge, which only the CLI's own plan prices. The authoritative number comes
from step 2, not from this paragraph.

## 2026-12-04 — what the whole V3 deploy costs, not just the creation

The CLI prices a fresh deploy with `lib/deploy.cjs price()`: `eth_estimateGas` **× 1.2** for the limit, times the live
`maxFeePerGas`, converted with the Aave ETH/USD oracle. Two facts about that:

- **`--plan` on a fresh deploy prices only the creation.** `tui/deploy.cjs` prints the deploy transaction and returns at
  `--plan: nothing sent.` *before* reaching the setup block, so `setFactory`/`setMaxLoan` are never priced before the
  contract exists (their `to` address is the new contract). The full total cannot be read off `--plan` today.
- **The setup calls are priced here the same way the CLI prices them**: the real step list from `D.plan(...)` on live
  state, each call's gas measured by deploying the V3 artifact to the repo's local EVM (`test/evm.cjs`, chain 42161,
  shanghai) and estimating the exact calldata from the planner, then × 1.2 and the live max fee.

Run at block 530,079,787, `maxFeePerGas` 0.04 gwei, ETH $1,573.41, priced from the deployer `0xbdf5cC5F…407a`:

| | gas limit | ETH | USD |
|---|---|---|---|
| deploy `ChronosFlashArbV3` (19,139 B creation, 4 ctor args) | 5,286,451 | 0.0002131 | **$0.3353** |
| 37 setup calls | 2,261,433 | 0.0000905 | **$0.1423** |
| **total** | 7,547,884 | **0.0003036** | **$0.4776** |

The 37 setup calls: **6 × `setRouter`** (uniswap_v3, pancake_v3, sushi_v3, sushi_v2, uniswap_v2, pancake_v2 routers —
Camelot and dromos send none, their routers are not callable by the contract), **8 × `setFactory`** (three V3 factories
at fee 0, the dromos CL factory at fee 0, and the four V2 factories at their stored fees: sushi_v2 31, camelot_v2 31,
uniswap_v2 31, pancake_v2 26), **1 × `setV3Lookup`** (dromos, mode 1), **2 × `setCurvePool`**, and **20 × `setMaxLoan`**
(every flash-enabled asset the executable markets touch; USDC appears twice because two USDC contracts are in the
universe). Per-call gas: 58,039 router, 62,506–85,454 factory, 58,212 lookup, 57,240 Curve, ~57,400 per cap.

**No `setOperator` yet**, and no ETH sent to the executor: `CHRONOS_EXECUTOR_ADDRESS` is not set, so the planner emitted
its note instead of the step. When the executor exists, that deploy run gains `setOperator(executor, true)` (≈58k gas,
≈$0.004) and possibly the `EXEC_GAS_TOPUP_ETH` transfer, whose value is real ETH sent to the executor, not gas.

Read the total as ≈**$0.48 at 0.04 gwei**, ≈$0.24 at 0.02 gwei: the gas units are stable, the fee is whatever
`maxFeePerGas` is when the owner types YES. The deploy line is the CLI's own number for this block; the setup line is
the same formula applied to the calls it would send, measured on a local EVM with the real artifact, so it is an
estimate of the CLI's next screen rather than a screenshot of it.
