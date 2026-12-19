# Block explorers: what `lib/explorers.cjs` covers and what it misses

`lib/explorers.cjs` (PR #34) reads Arbitrum One, Ethereum, Base and OP Mainnet through four EVM explorers: the keyed
Blockscout API, keyless Blockscout instances, Routescan and Etherscan V2. It reads Solana through your `SOL_RPC_URL`,
then the public node. This page lists the other explorers and explorer APIs for Chronos's chains and compares them with
that list. Terms were read on each provider's own page on 2026-12-18/19.

## Every explorer API, per chain

| Provider | Chains | API base | Auth / free tier (as read) | Serves | In #34? |
|---|---|---|---|---|---|
| Etherscan V2 (incl. Arbiscan, Basescan) | Arbitrum, Ethereum, Base (paid), OP (paid) | `https://api.etherscan.io/v2/api?chainid=` | `ETHERSCAN_API_KEY`; 3 calls/s, 100k/day (#34) | logs, verified source/ABI, internal txs, token transfers; no traces | yes |
| Blockscout API (PRO) | Arbitrum, Ethereum, Base (paid) | `https://api.blockscout.com/{chainId}/api` | `BLOCKSCOUT_API_KEY`; 5 req/s, 100k credits/day (#34) | logs, source/ABI, internal txs, `eth_call` JSON-RPC | yes |
| Blockscout instance | all four | `https://{chain}.blockscout.com/api` | keyless; deprecated, behind a Cloudflare challenge (#34) | same | yes |
| Routescan | Ethereum (Arbitrum, Base unverified) | `https://api.routescan.io/v2/network/mainnet/evm/{id}/etherscan/api` | keyless 2 req/s, 10k/day (#34) | Etherscan-style | yes |
| **OKLink Explorer API** | Ethereum, Arbitrum One, Base (Solana not in the visible list) | `https://www.oklink.com/api/v5/explorer/` | header `Ok-Access-Key`; free plan 1,000,000 calls at $0, 3 calls/s (oklink.com/docs/en) | blocks, txs, **internal txs**, token transfers, logs (`log/by-block-and-address`, ~1,000 a query); no verification/ABI endpoint seen in the 200k characters read | **yes, after #49**: head, receipt, logs (`OKLINK_API_KEY`) |
| **Tenderly** | Arbitrum, Ethereum, Base | Node RPC + simulation API | Node RPC is **paid only** ("The Free plan does not include Node RPC access", docs.tenderly.co/node-rpc/pricing). `eth_call` costs 4 TU, `trace_transaction` 40 TU, `tenderly_simulateTransaction` 400 TU | traces, simulations, decoded reverts | **no** |
| **Helius** (Solana) | Solana | RPC + Enhanced APIs | Free plan: 1M credits a month, RPC 10 req/s, DAS 2 req/s, Enhanced APIs 2 req/s (helius.dev/docs/billing/plans-and-rate-limits); 1 credit per standard call incl. `getSignaturesForAddress` (helius.dev/docs/billing/credits) | parsed txs, address history, webhooks | **yes, after #49**: RPC reads and address history first on Solana (`HELIUS_API_KEY`); the 100-credit Enhanced API is not used |
| **Solscan Pro API** | Solana | `pro-api.solscan.io` (v2.0) | Level 2 $199/mo: 150M CU, 1,000 req/60 s. Level 3 $399. Level 4 $1,099. Each endpoint costs 100 CU. A "Lite" plan page exists but was not read | tokens, accounts, txs, DeFi activity | named as paid; not wired |
| Solana Explorer, SolanaFM, XRAY | Solana | web UIs | SolanaFM's API docs said "Not Yet Active" (#34); XRAY and Solana Explorer were not checked | UI only | named |
| Phalcon (BlockSec), Dune | EVM | tx tracer UI; SQL API | not read in this pass | traces / analytics | **no** |

## Gaps and errors in #34

1. **No trace or simulation source.** None of the four EVM explorers gives call traces, and a reverted Chronos
   transaction needs one to debug. Tenderly (paid) and Phalcon (UI) fill that gap. Nothing in the console names them.
2. **OKLink is missing.** It is a free, keyed, third independent explorer for Arbitrum and Base: 1M calls at 3 req/s.
   It would matter most on Base, where Blockscout PRO and Etherscan V2 are both paid and the keyless Blockscout instance
   is behind Cloudflare. On Base, #34 has no free keyed reader at all.
3. **Base reads fail today.** Confirmed on 2026-12-19: `api.blockscout.com/8453/json-rpc` answered **402 Payment Required**
   through the Blockscout MCP. #34 already marks Base as `paid` there, which is correct. But the Blockscout MCP's
   keyless session allows only **8 calls**, and from 2026-10-08 it needs a PRO key for everything. The MCP is not a
   free route either.
4. **Routescan on Arbitrum and Base** is still marked unverified in #34. It was not settled in this pass:
   `chronos explorers --probe` still needs a run on a device.
5. **Solana has no indexed history source.** #34 reads Solana only through JSON-RPC. Helius's free Enhanced APIs
   (2 req/s) are the free option for address history and parsed transactions. Solscan Pro starts at $199/mo.
6. **OP Mainnet** is in #34, but it is not one of Chronos's listed chains (Arbitrum, Base, Ethereum, Solana).
   That is harmless, but it costs probe calls.

## Closed by the free-endpoints change (stacked on #49, read 2026-12-19)

- **Gap 2 closed.** OKLink is a row in `lib/explorers.cjs` (Ethereum, Arbitrum One, Base), keyed by `OKLINK_API_KEY`
  in the `Ok-Access-Key` header, paced at 420 ms and capped at 25,806 calls a UTC day (`CHRONOS_OKLINK_DAY_CAP`). On
  Base it is the only free keyed reader. Its log and receipt field names were read from its docs, not from a live
  answer: `chronos verify-real free-keys` with the key set is the proof.
- **Gap 5 closed.** Helius is asked first on Solana with `HELIUS_API_KEY` (reads and `getSignaturesForAddress`
  address history, 1 credit a call), paced at 125 ms, capped at 25,806 a day (`CHRONOS_HELIUS_DAY_CAP`).
- **Gap 1 narrowed, not closed.** `chronos endpoints` names the trace route per chain: `debug_traceCall` on an Infura
  key you set; no keyless endpoint serves traces (base.org has no debug or trace namespace). Tenderly (paid) and
  Phalcon (web UI) stay outside the console.
- **Gap 4 still open.** Routescan on Arbitrum and Base needs `chronos explorers --probe` on a device: the build
  sandbox could not reach any explorer or node host.
- **Gap 6 unchanged.** OP Mainnet stays in `lib/explorers.cjs`; `chronos endpoints` lists Chronos's four chains only.

Routing per data type, the keyless nodes and the free keys are listed by `chronos endpoints` (`lib/endpoints.cjs`).

## Sources

- https://oklink.com/docs/en (read 2026-12-19; only the first 100k of 500k characters)
- https://docs.tenderly.co/node-rpc/pricing
- https://www.helius.dev/docs/billing/plans-and-rate-limits
- https://docs.solscan.io/api-access/solscan-pro-api-levels-and-details
- #34 terms: the header of `lib/explorers.cjs`
- https://www.helius.dev/docs/billing/credits.md (read 2026-12-19)
- https://oklink.com/docs/en characters 100k-200k (log and transaction endpoints, read 2026-12-19)
