# Money plan — Chronos

The shortest path from this tree to a first real fee row. Every row names its exact state, a source that resolves, a
PT read time and an owner. `node tooling/lib/money-plan.mjs` (also `npm run gate:money-plan`) fails when a row loses a
field, a local source does not exist, a read time is not PT, or one of the four required blockers is missing.
Read 2026-12-27 12:25 PT. Nothing on this list was moved, signed or deployed to write it.

| ID | Blocker | Exact state | Source | Read at (PT) | Owner | On shortest path |
| --- | --- | --- | --- | --- | --- | --- |
| MP-1 | Executor key | `CHRONOS_EXECUTOR_ADDRESS` and `CHRONOS_EXECUTOR_KMS_KEY` are unset and no keystore exists; the on-chain operator `0xf98C…6362` has `operators()=true` but the console holds no key that can sign for it | `MAINNET-STATE.md` | 2026-12-27 12:25 PT | chenzo | yes — unlock the executor key on the phone or create the Cloud KMS key, then set the two public values |
| MP-2 | Gas money on the operator | The owner wallet holds `0.0001105725370848` ETH and the operator holds `0.005` ETH on Arbitrum One; a new V4 deployment and sends need gas in the signing wallet | `MAINNET-STATE.md` | 2026-12-27 12:25 PT | chenzo | yes — fund the owner wallet for a V4 deploy and keep the operator gas-only |
| MP-3 | Contract V4 is not deployed | The live contract `0x3183…D076` is the older 2.9.30 build (13,436 bytes; sealed artifact 13,633 bytes); the V3 artifact 3.1.0 is not deployed and the deploy path accepts no `--v3` flag | `MAINNET-STATE.md` | 2026-12-27 12:25 PT | chenzo | yes — sign the V4 deploy from the owner key and record the new address |
| MP-4 | 24/7 host | The cloud loop runs SHADOW on Supabase free tier (`chronos-cloud-engine` every minute, `chronos-cloud-watch` every 5 minutes); the full Node engine needs a long-lived host (Oracle Always Free VM or a paid VM) | `OPEN-WORK.json` | 2026-12-27 12:25 PT | chenzo | yes — choose the host and run the restart drill |
| MP-5 | Real executions history | `ingest/chronos-console/data/executions.jsonl` is absent from this workspace; the journal holds 1 scan row and 0 trades and `chronos journal import` refuses with `file not found (nothing was written)` | `OPEN-WORK.json` | 2026-12-27 12:25 PT | chenzo | no — needed for the old-trade record, not for the first send |
