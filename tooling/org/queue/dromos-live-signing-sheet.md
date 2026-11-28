# Dromos live flip — signing sheet (owner action required)

Status: PREP ONLY. Nothing sent, nothing edited. Two transactions for the owner
wallet to sign on **Arbitrum One (chain 42161)**, value 0, to the deployed
**ChronosFlashArbV2** contract at `0x31837899Aa8e17a5EF802A17e86149216545D076`.

## Target verified live 2026-11-28 (Alchemy, read-only)

- `owner()` = `0xbdf5cC5F73e81E5BE2d495f04BAc1A864372407a` (your wallet)
- `POOL()` = Aave V3 pool, `VAULT()` = Balancer vault, `MAX_LEGS()` = 5 (v2.2+)
- `allowedRouters(dromos)` = **false**, `allowedFactories(dromos)` = **false**
  → the two signatures are NOT on-chain yet. Sign them now.

## Call 1 — allow the Dromos router (functional: legs route via router)

- TO: `0x31837899Aa8e17a5EF802A17e86149216545D076`
- VALUE: 0
- DATA: `0xc3c646740000000000000000000000009ee35bf1bd69a03c6f0393582030fce8bb93d4180000000000000000000000000000000000000000000000000000000000000001`
- Decodes as: `setRouter(0x9Ee35Bf1bd69a03c6F0393582030fCe8Bb93D418, true)`
- Why: `legMode()` routes Dromos legs through the venue router
  (`swapExactTokensForTokens`); without this the contract reverts
  `RouterNotAllowed`. This call is on the execution critical path.

## Call 2 — allow the Dromos CL factory, fee 0 (forward cover + preflight)

- TO: `0x31837899Aa8e17a5EF802A17e86149216545D076`
- VALUE: 0
- DATA: `0xc691e87f00000000000000000000000088a60ee77392577c355c0acb2a8d476d5a4ec03a00000000000000000000000000000000000000000000000000000000000000010000000000000000000000000000000000000000000000000000000000000000`
- Decodes as: `setFactory(0x88a60ee77392577c355C0acb2A8d476D5a4EC03a, true, 0)`
- Why: fee 0 = V3-style factory (`_checkV3Pool` requires `v2FeeBps == 0`).
  Current legs route via router so this is forward cover for pool-direct +
  consistency with the shadow gate — harmless, no behavior change today.
- Deliberately NOT included: `setV3Lookup(factory, 1)`. The engine never emits
  V3Pool legs for kind `dromos` (legMode returns router), so the lookup mode is
  never read. Revisit only if pool-direct routing is built.

## Before signing (30 seconds, on Arbiscan)

1. `0x88a60e…` shows CLFactory (Dromos) with verified source.
2. `0x9Ee35B…` shows the Dromos router with code.
3. Your signing wallet reads back as `owner()` on the contract.
4. MetaMask shows exactly the DATA bytes above (compare first/last 16 chars).

## After both confirm (read-back, anyone can run)

- `allowedRouters(0x9Ee35B…) → true`
- `allowedFactories(0x88a60e…) → true`, `v2FeeBps(0x88a60e…) → 0`
- Then: owner YES → flip `dromos_v3` `executable: true` (unlock → edit →
  test → seal → commit) → keyed rescan → first live quote proof.

Calldata generated 2026-11-28 with ethers v6 from the V2 signatures
`setRouter(address,bool)` / `setFactory(address,bool,uint16)`; addresses
EIP-55 checksummed against `venues.json` (verified 2026-11-27).
