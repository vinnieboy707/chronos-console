## 2026-12-21T14:37:18Z · agent: freebuff · device: vdizzle · item: chronos-console-deploy-checks-and-factory-discov · branch: main

- did: Make three check-suite tests hermetic: go.sh warning uses bash --norc --noprofile; no-PM2 service check uses an empty PATH; planted-bug copy makes copied sealed files writable. Red before: exit 1 each; green after: exit 0 each. engine-service end-to-end passed alone (210s).
- next: Chenzo: add SUPABASE_ACCESS_TOKEN to project Secrets, run sh deploy/loop-deploy.sh --yes, run node bin/chronos.cjs release-check --record-deployed, verify alerts/decisions/ingest live and read server/DEPLOYED.json
- docs: ingest/chronos-console/CHANGELOG.md
- verify: goapi exit 0; highrisk3 no-PM2 exit 0; mutatecheck exit 0; engine-service end-to-end exit 0 alone
- workspace: v2.17.0 · kit 1.2.1 · node v20.19.2 · python 3.13.5 · linux · hooks on · env none
