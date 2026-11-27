# Skill: Platform Ops

## Job
Keep the engine alive and the owner informed.

## Surfaces
- Node pool health (`nodepool.cjs`, `providers.cjs`): failover order, latency, error rate.
- Process supervision: PM2/systemd, watchdog stall timer, autoupdate.
- Alerts: webhook + phone notification; every alert has a remedy entry (`remedy.cjs`).
- Backups: sealed release artifacts, `.env` snapshot by name only.
- Release: `chronos test` → `release-check` → `seal` → package → rollout.

## Incident flow
detect → classify (chain / provider / process / config / key) → apply the cheapest reversible fix → verify with a command → post-mortem line in `data/`.

## Rules
- Never print a secret, a key fragment or a node URL with credentials in a log or report.
- Snapshot config before changing it.
- Restart by PID of the service you own, never by name pattern.

## KPI
uptime, time-to-detect, time-to-recover, alerts with no matching remedy (target 0).
