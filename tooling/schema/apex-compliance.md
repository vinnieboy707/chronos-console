# APEX Compliance (I-X) — 10/10 pass

Generated 2026-11-27T08:34:32.583Z against `/workspace/chats/eecd6abad102a9b3bac8e85d/ingest/chronos-console`

| ID | Check | Result | Detail | Fix |
|---|---|---|---|---|
| I-static | Static analysis: every code file parses | PASS | all parse |  |
| II-secrets | Secrets: no .env committed, no private key in code | PASS | no committed secrets found |  |
| III-unit | Unit tests: framework + coverage gates present | PASS | 62 test files, npm test defined |  |
| IV-integration | Integration: server functions + schema agree | PASS | 11 tables, 6 functions (alerts,decisions,ingest,insights,release,vault) |  |
| V-contracts | Contracts: source/bytecode/probe agree | PASS | v2 build 64d71629e869 |  |
| VI-chaos | Chaos: burst-mode fast-fail present | PASS | FanProvider fast-fail + cooldown present |  |
| VII-observability | Observability: JSONL + trace fields | PASS | health/history present; add trace_id per 4/5 |  |
| VIII-deploy | Deployment: seal + release gate enforce | PASS | SEAL.json + releasegate present (9 gates) |  |
| IX-ai | AI governance: allowlist + human approval | PASS | allowlist + YES approval documented |  |
| X-cert | Certification: version/CHANGELOG/docs in sync | PASS | v2.9.19 has CHANGELOG entry |  |

Next: fix FAIL rows, then re-run with `OUT_JSON=... node tooling/lib/apex-compliance.mjs`.
