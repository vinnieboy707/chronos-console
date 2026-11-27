# Live links — flash between these pages

Supabase project refs: Chronos engine DB `cgahfflzotplqsanetbb` · trade system `bduqkwjticrykuwucgoh`.
Portal project id is not visible to this connection — add its link here when known.

## Chronos engine DB (supabase.com/dashboard/project/cgahfflzotplqsanetbb)

| Page | Link | Use it for |
|---|---|---|
| Tables | `/editor` | all 18 tables live (heartbeats, reports, route_stats, chain_trades…) |
| SQL editor | `/sql/new` | apply `server/schema.sql` changes; run `SELECT * FROM cron.job;` |
| Edge Functions | `/functions` | 6 routes: ingest, insights, alerts, decisions, release, vault |
| Logs | `/logs/explorer` | function errors, Postgres errors (filter by service) |
| Auth users | `/auth/users` | owner grant lands here on first sign-in (grant_owner_role) |
| Storage | `/storage` | private `releases` bucket (120-second signed links only) |
| Vault | `/settings/vault` (sidebar → Vault if moved) | `resend_api_key`, `alert_email` — added by owner device, never in chat |
| API keys | `/settings/api` | the anon/service_role keys the engine's SUPABASE_URL+KEY point at |

Full URLs: prefix each path with `https://supabase.com/dashboard/project/cgahfflzotplqsanetbb`,
e.g. `https://supabase.com/dashboard/project/cgahfflzotplqsanetbb/editor`.

## Trade system (look, don't touch)

- Tables: `https://supabase.com/dashboard/project/bduqkwjticrykuwucgoh/editor`
- Different app (54 tables, its own executions/opportunities) — no engine tables go here.

## Chain (Arbitrum One)

Factories + quoters (Arbiscan; swap `arbiscan.io` → `arbitrum.blockscout.com` for the keyless mirror):

- Dromos CL factory `0x88a60ee77392577c355C0acb2A8d476D5a4EC03a`
- Dromos MetaQuoter `0x1dDfeC5058180C207F55BB77D95AcDd0d8227868`
- Dromos router `0x9Ee35Bf1bd69a03c6F0393582030fCe8Bb93D418`
- Dromos pools: WETH/USDC `0x30c83aaECC7ceAbea96b881a62729A1DF366eFd5`, LINK/WETH `0x7Ce41882Fa62c0E8e9f00B4fE52550460383bBeb`, WETH/USDT0 `0x951a73d70A22179710a41668898F58F671345E9a` (+75 more in `tooling/chain-history/dromos-census.json`)
- Ramses factory `0xd0019e86edB35E1fedaaB03aED5c3c60f115d28b` · quoter `0x00d4FeA3Dd90C4480992f9c7Ea13b8a6A8F7E124`

## Reference docs

- Ramses contract addresses: `https://www.ramses.xyz/docs/contract-addresses`
- Dromos contracts source: `https://github.com/dromos-labs/metadex-slipstream-public`
- Balancer V2 vault (Arbitrum): `0xBA12222222228d8Ba445958a75a0704d566BF2C8` (0% flash fee, governance-settable)

## Money pages (check these first, every time)

1. Chronos tables `/editor` → `route_stats` (killer mix), `mainnet_progress` view (road steps).
2. Edge Functions `/functions` → `ingest` invocations (engines reporting?).
3. Logs `/logs/explorer` → anything red in the last hour.
4. Arbiscan factory pages → new pools since the census (`allPoolsLength` today: 78).
