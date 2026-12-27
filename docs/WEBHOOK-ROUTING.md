# Webhook routing — Chronos

Where each Chronos alert event goes. The table is data in `tooling/lib/webhook-routing.json`; `node
tooling/lib/webhook-routing.mjs` (also `npm run gate:webhook-routing`) fails when a code event kind has no row, a
receiver file is missing, this page does not name the event, or a money or failure event does not go to Chenzo.
Read 2026-12-27 12:25 PT. Routing to an executor is a later item and is not wired here.

| Event | Sender | Goes to | Route | Receiver |
| --- | --- | --- | --- | --- |
| `escalated` | daemon resolver | chenzo | `CHRONOS_ALERT_WEBHOOK_URL` (default: alerts function) | `supabase/functions/alerts/index.ts` |
| `resolved` | daemon resolver | chenzo | `CHRONOS_ALERT_WEBHOOK_URL` (default: alerts function) | `supabase/functions/alerts/index.ts` |
| `alert` | daemon | chenzo | `CHRONOS_ALERT_WEBHOOK_URL` (default: alerts function) | `supabase/functions/alerts/index.ts` |
| `daily-report` | daemon | chenzo | `CHRONOS_ALERT_WEBHOOK_URL` (default: alerts function) | `supabase/functions/alerts/index.ts` |
| `mirror` | mirror | chenzo | `CHRONOS_ALERT_WEBHOOK_URL` (default: alerts function) | `supabase/functions/alerts/index.ts` |
| `verify` | realcheck | chenzo | `CHRONOS_ALERT_WEBHOOK_URL` (default: alerts function) | `supabase/functions/alerts/index.ts` |
| `device` | daemon notifier | chenzo | `CHRONOS_WEBHOOK_URL` (default: alerts function) + phone | `ingest/chronos-console/lib/notify.cjs` |
| `spend-cap` | daemon notifier | chenzo | `CHRONOS_WEBHOOK_URL` (default: alerts function) + phone | `ingest/chronos-console/lib/notify.cjs` |
| `watchdog` | daemon notifier | chenzo | `CHRONOS_WEBHOOK_URL` (default: alerts function) + phone | `ingest/chronos-console/lib/notify.cjs` |
| `blocked` | daemon notifier | chenzo | `CHRONOS_WEBHOOK_URL` (default: alerts function) + phone | `ingest/chronos-console/lib/notify.cjs` |
| `safe-mode` | daemon notifier | chenzo | `CHRONOS_WEBHOOK_URL` (default: alerts function) + phone | `ingest/chronos-console/lib/notify.cjs` |
| `init` | daemon notifier | chenzo | `CHRONOS_WEBHOOK_URL` (default: alerts function) + phone | `ingest/chronos-console/lib/notify.cjs` |
| `start` | daemon notifier | chenzo | `CHRONOS_WEBHOOK_URL` (default: alerts function) + phone | `ingest/chronos-console/lib/notify.cjs` |
| `exec` | daemon notifier | chenzo | `CHRONOS_WEBHOOK_URL` (default: alerts function) + phone | `ingest/chronos-console/lib/notify.cjs` |
| `executor-ready` | daemon notifier | chenzo | `CHRONOS_WEBHOOK_URL` (default: alerts function) + phone | `ingest/chronos-console/lib/notify.cjs` |
| `grants` | daemon notifier | chenzo | `CHRONOS_WEBHOOK_URL` (default: alerts function) + phone | `ingest/chronos-console/lib/notify.cjs` |
| `exec-failing` | daemon notifier | chenzo | `CHRONOS_WEBHOOK_URL` (default: alerts function) + phone | `ingest/chronos-console/lib/notify.cjs` |

The own-project default is device-signed through `lib/hookurl.cjs`; your own https URL is HMAC-SHA256 signed by
`lib/webhook.cjs` and verified by `tooling/lib/webhooks.mjs` (x-chronos-signature, idempotency-key, one retry on
429/5xx). The portal `alerts` function keeps escalation and critical/error alerts and dedupes on event_id.
