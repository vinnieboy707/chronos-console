# API quota policy — use sparingly (researched 2026-11-27)

Budgets are client-side in `lib/apipace.cjs` (compress + batch + offset + backoff).
Rule: never spend quota proving what a cheaper call already proved.

## Alchemy (Arbitrum reads — preferred)

- Free: 300 CU/s, ~3,000 CU per 10 s rolling window, 30M base CUs.
- Costs: `eth_call` 26 CU (~11/s), `eth_getLogs` 60 CU (~5/s), transfers 120 CU (~2/s).
- Batches: HTTP up to 1,000/batch (CU = sum; a 1,000-`eth_call` batch blows the
  10 s window — keep batches small); Transfers API not batchable.
- 429 → exponential backoff (1–1.25 s jitter), don't rely on Retry-After alone.
- WS: 100 conns free; `newHeads` + `logs` supported on Arbitrum; pending-tx subs not.
- Pacer gap: 250 ms (`alchemy.com`).

## Etherscan V2 (verification + usage checks — NOT bulk Arbitrum reads)

- Free: 3 calls/s, up to 100K/day cumulative across keys. Pacer gap: 350 ms (2.86/s).
- Since Nov 2026 Arbitrum Free reads come from a chain-wide **shared pool** that can
  run dry — every bulk Arbitrum read goes to Alchemy/Blockscout instead.
- Free log/transfer responses capped at 1,000 records/request: narrow block ranges,
  filter by address/topics, paginate with page/offset.
- Watch usage via the Get API Usage endpoint.

## Blockscout (free mirror)

- ~5 req/s free. Pacer gap: 220 ms. Keyless fallback when Etherscan pool is dry.

## Supabase (engine backend — generous, batch anyway)

- API requests unlimited; PostgREST default 1,000 rows/response; pooler 200 clients.
- Edge Functions: 500K invocations/mo, 150 s wall clock, 2 s CPU, 256 MB.
- Realtime: 2M msgs/mo, 200 peak conns, 100 msgs/s, 256 KB broadcast payloads.
- Vault data counts against the 500 MB DB. Pacer gap: 120 ms (ingest batches anyway).

## Sparingly rules

1. One chain read path per question (Alchemy first, Blockscout mirror, Etherscan last).
2. Dedupe identical GETs (pacer `compress`); batch rows; stagger hosts (offset).
3. 429 cools the whole host — callers wait together, nobody retries hot.
4. No polling loops: rescan per block on signal, cron only for watchdog/retention.
