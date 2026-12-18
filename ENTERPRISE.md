# ENTERPRISE — what this tool must be able to prove

This is the requirements checklist for a professional, enterprise-grade personal flash-loan tool. Each row names the
**evidence** that already exists in this repository and the **status** of that evidence. `test/enterprise.test.cjs` reads
this table: a row whose evidence path does not exist fails the suite, a status outside `met · partial · owner` fails, and
every release-gate step must be claimed by at least one requirement. A requirement cannot be "met" in prose while its
file is missing.

**What this is not.** No SOC 2, ISO 27001 or third-party security audit is claimed. This is a single-owner tool: the
controls below are the ones a careful operator can verify from the tree and the chain, not a certification.

Status meaning: **met** — the control exists and is checked automatically; **partial** — the control exists with a named
gap; **owner** — an action only the owner can take.

## Requirements

| ID | Requirement | Evidence | Status |
|---|---|---|---|
| E1 | Money settings are complete or the engine refuses to start (no silent defaults) | `lib/config.cjs` | met |
| E2 | A raw signing key can never reach a prompt or a send; the command exits 78 | `bin/chronos.cjs` | met |
| E3 | Every live send is re-simulated, gas-capped and bounded by daily/drawdown limits | `lib/executor.cjs` | met |
| E4 | Realized profit exists only from a receipt; a revert is gas, not a trade loss | `lib/realized.cjs` | met |
| E5 | Contract source, bytecode and probe agree before packaging | `lib/releasegate.cjs` | met |
| E6 | The live contract is the shipped build | `MAINNET-STATE.md` | partial |
| E7 | The server functions and schema shipped are the ones deployed | `server/DEPLOYED.json` | met |
| E8 | Keys live in an encrypted keystore or Cloud KMS, never plaintext | `lib/keystore.cjs` | met |
| E9 | Every release is sealed and an archive that fails its seal is not installable | `lib/integrity.cjs` | met |
| E10 | Interrupted work cannot vanish; it blocks new work until closed with proof | `tooling/openwork.mjs` | met |
| E11 | Every defined word has one meaning, enforced at packaging | `test/vocabulary.test.cjs` | met |
| E12 | A definition changes only with every call site in the same commit | `VOCABULARY.md` | met |
| E13 | Problems, alerts and incidents are separated and escalated | `lib/resolver.cjs` | met |
| E14 | Logs are bounded, redacted and kept for the audit trail | `lib/logs.cjs` | met |
| E15 | Settings and data survive an update; backups are bounded | `lib/envfile.cjs` | met |
| E16 | Server endpoints authenticate a device, never a shared secret | `lib/webhook.cjs` | partial |
| E17 | Spend on APIs is capped per call and per day | `lib/spend.cjs` | met |
| E18 | The tax reserve is enforced at its policy rate | `lib/policies.cjs` | met |
| E19 | A device can be deployed offline from saved, checksummed files | `deploy/pack.sh` | met |
| E20 | An upgraded contract is prepared, compiled and tested before any deployment | `contracts/v3/ChronosFlashArbV3.sol` | partial |
| E21 | A kill switch and a held state stop trading without deleting data | `lib/safety.cjs` | met |
| E22 | Documentation is generated from, and checked against, the code | `lib/docs.cjs` | met |
| E23 | An archive installs from scratch and verifies on a clean copy | `lib/installcheck.cjs` | met |
| E24 | Every prompt is planned by dependency and longest-first, with minutes | `tooling/plan.mjs` | met |
| E25 | This checklist is itself checked; a missing evidence file fails the suite | `test/enterprise.test.cjs` | met |
| E26 | Exposed credentials are rotated | `OPEN-WORK.json` | owner |
| E27 | Releases are claimed shipReady only when four proofs were re-run | `lib/shipready.cjs` | met |
| E28 | The install survives a reboot: shell hook, PM2 and Termux:Boot | `install.sh` | owner |
| E29 | Every tracked file has a blast-radius tier, and the commit gate refuses an unclassified one | `tooling/lib/tiers.mjs` | met |
| E30 | No USD price is written into production code; prices come from oracles at the scan block | `lib/scan-hardcoded-prices.cjs` | met |

### What each partial or owner row is missing

- **E6** — the deployed runtime bytecode is 13,436 B and differs from the sealed V2 artifact at byte 14; the divergence
  is recorded in `MAINNET-STATE.md`, and redeploying V3 is the fix.
- **E16** — inbound webhook handlers are reporting-only and have no durable event-id idempotency (POLICIES.md §3.7); they
  must stay non-financial until that lands.
- **E20** — V3 is compiled and tested but not deployed, and `lib/engine.cjs` cannot yet encode its `tickSpacing`/`hook`.
- **E26** — rotation is deferred by the owner until the tool is profitable; the exposed archives and Drive files remain.
- **E28** — the installer writes the shell hook and the service, but it must run on the owner's device: `sh install.sh
  --autostart` then `chronos service install`, and Termux:Boot opened once.

## Gate coverage

Every step of the release gate belongs to a requirement; an orphan check is a check nobody owns.

| Gate step | Requirement |
|---|---|
| `version` | E9 |
| `default-branch` | E9 |
| `syntax` | E9 |
| `docs` | E22 |
| `settings` | E1 |
| `contract` | E5 |
| `server` | E7 |
| `counterparts` | E11 |
| `hardcoded-prices` | E30 |
| `planted-bugs` | E11 |
| `install` | E23 |
| `vocabulary` | E11 |
| `openwork` | E10 |
| `ship-ready` | E27 |
| `tests` | E3 |
| `stable` | E9 |

## The standing rule

A requirement is met only while its evidence runs. If a check is deleted, the row must move to `partial` with the reason
in the same change-set — the suite fails otherwise, because `test/enterprise.test.cjs` reads this file.
