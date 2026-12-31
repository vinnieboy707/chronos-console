#!/usr/bin/env node
// PURPOSE: INPUT : SUPABASE_URL, SUPABASE_ACCESS_TOKEN (environment) for project cgahfflzotplqsanetbb.
// FILE CONTRACT
// INPUT  : SUPABASE_URL, SUPABASE_ACCESS_TOKEN (environment) for project cgahfflzotplqsanetbb
// OUTPUT : PASS or FAIL for the live cloud engine loop: the pg_cron schedule exists and runs every minute, the cloud
//          watchdog is scheduled, the cloud heartbeat is younger than 300 s and is a real pass, and the newest cloud
//          scan is fresh. With --write-snapshot FILE it writes the cloud heartbeat read for the command center page.
// OWNER  : ops        REVIEWER: risk
//
// usage: node tools/cloudloop-live.mjs [--max-age-sec N] [--write-snapshot FILE] [--json]
// Exit 0 = PASS, 1 = FAIL, 2 = usage or missing settings. Read-only: one Management API SQL call per check group.
// A failed read is FAILED, never zero. The token is never printed.
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { SERVICE, STALE_SEC } from '../server/functions/cloud-engine/engine.mjs';

const API = 'https://api.supabase.com';
const REF = 'cgahfflzotplqsanetbb';
const args = process.argv.slice(2);
function opt(name, dflt) { const i = args.indexOf(name); return i > -1 && args[i + 1] ? args[i + 1] : dflt; }
if (args.includes('--help') || args.includes('-h')) {
  console.log('usage: node tools/cloudloop-live.mjs [--max-age-sec N] [--write-snapshot FILE] [--json]');
  process.exit(0);
}
const maxAgeArg = opt('--max-age-sec', null);
const maxAge = maxAgeArg === null ? STALE_SEC : Number(maxAgeArg);
if (!Number.isFinite(maxAge) || maxAge < 0) { console.error('✗ --max-age-sec must be a number zero or more'); process.exit(2); }
const snapshotFile = opt('--write-snapshot', null);
const asJson = args.includes('--json');

const token = String(process.env.SUPABASE_ACCESS_TOKEN || '').trim();
if (!token) { console.error('✗ FAILED: SUPABASE_ACCESS_TOKEN is not set; the cloud loop check cannot run (this is FAILED, not zero)'); process.exit(2); }

async function sql(query) {
  const r = await fetch(`${API}/v1/projects/${REF}/database/query`, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify({ query }),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`Management API HTTP ${r.status}: ${String(text).slice(0, 200)}`);
  try { return JSON.parse(text); } catch { throw new Error('Management API answered non-JSON: ' + String(text).slice(0, 160)); }
}

const now = Date.now();
const problems = [];
const checks = [];
function check(name, ok, detail) {
  checks.push({ name, ok, detail });
  if (!ok) problems.push(`${name}: ${detail}`);
}

let jobs, hb, scan;
try {
  jobs = await sql("select jobname, schedule, active from cron.job where jobname in ('chronos-cloud-engine', 'chronos-cloud-watch') order by jobname");
  hb = await sql(`select service, ts, mode, version, detail from public.heartbeats where service = '${SERVICE}'`);
  scan = await sql('select ts, block, gas_gwei, eth_usd, best_net_usd, opportunities from public.cloud_scans order by ts desc limit 1');
} catch (e) {
  console.error('✗ FAILED: the live check could not read the database: ' + String((e && e.message) || e));
  process.exit(1);
}
if (!Array.isArray(jobs) || !Array.isArray(hb) || !Array.isArray(scan)) {
  console.error('✗ FAILED: the live check got a non-list answer from the database');
  process.exit(1);
}

const job = (name) => jobs.find((j) => j.jobname === name) || null;
const engineJob = job('chronos-cloud-engine');
const watchJob = job('chronos-cloud-watch');
check('schedule', !!engineJob && engineJob.active === true && engineJob.schedule === '* * * * *',
  engineJob ? `chronos-cloud-engine active=${engineJob.active} schedule=${engineJob.schedule} (needs active true and every minute)` : 'pg_cron job chronos-cloud-engine is missing');
check('watchdog-schedule', !!watchJob && watchJob.active === true && watchJob.schedule === '*/5 * * * *',
  watchJob ? `chronos-cloud-watch active=${watchJob.active} schedule=${watchJob.schedule}` : 'pg_cron job chronos-cloud-watch is missing');

// Postgres returns `2026-12-27 19:14:15.634+00`; JS wants `T` and a `+00:00` offset.
const parseTs = (v) => Date.parse(String(v).replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00'));
const row = hb.length ? hb[0] : null;
const rowAt = row ? parseTs(row.ts) : NaN;
const ageSec = Number.isFinite(rowAt) ? Math.round((now - rowAt) / 1000) : null;
const detail = row && row.detail && typeof row.detail === 'object' ? row.detail : {};
const pass = Number.isFinite(Number(detail.pass)) ? Number(detail.pass) : null;
const lastBlock = Number.isFinite(Number(detail.lastBlock)) ? Number(detail.lastBlock) : null;
check('heartbeat-row', !!row && Number.isFinite(rowAt), row ? `service=${row.service} ts=${row.ts}` : `no heartbeat row for ${SERVICE}`);
check('heartbeat-mode', !!row && row.mode !== 'BOOT', row ? `mode=${row.mode} version=${row.version || 'none'}` : 'no row');
check('heartbeat-pass', !!row && pass !== null && pass >= 1 && lastBlock !== null && lastBlock > 0,
  row ? `pass=${pass === null ? 'missing' : pass} lastBlock=${lastBlock === null ? 'missing' : lastBlock}` : 'no row');
check('heartbeat-fresh', ageSec !== null && ageSec <= maxAge,
  ageSec === null ? 'heartbeat age unknown' : `heartbeat is ${ageSec} s old (limit ${maxAge} s)`);

const srow = scan.length ? scan[0] : null;
const scanAt = srow ? parseTs(srow.ts) : NaN;
const scanAge = Number.isFinite(scanAt) ? Math.round((now - scanAt) / 1000) : null;
check('scan-fresh', scanAge !== null && scanAge <= maxAge,
  scanAge === null ? 'no row in public.cloud_scans' : `newest cloud scan is ${scanAge} s old (limit ${maxAge} s), block ${srow.block}, best net ${srow.best_net_usd}`);
check('scan-values', !!srow && Number.isFinite(Number(srow.best_net_usd)) && Number.isFinite(Number(srow.block)),
  srow ? `block=${srow.block} best_net_usd=${srow.best_net_usd} opportunities=${srow.opportunities}` : 'no scan row');

const best = detail.scan && detail.scan.best && typeof detail.scan.best === 'object' ? detail.scan.best : null;
const snapshot = {
  ok: problems.length === 0,
  readAt: new Date(now).toISOString(),
  service: row ? row.service : SERVICE,
  ts: row && Number.isFinite(rowAt) ? new Date(rowAt).toISOString() : null,
  mode: row ? row.mode : null,
  version: row ? row.version : null,
  ageSec,
  pass,
  lastBlock,
  schedule: engineJob ? engineJob.schedule : null,
  opportunities: detail.scan && Number.isFinite(Number(detail.scan.opportunities)) ? Number(detail.scan.opportunities) : null,
  best: best ? { route: best.route, grossUsd: Number(best.grossUsd), premiumUsd: Number(best.premiumUsd), gasUsd: Number(best.gasUsd), netUsd: Number(best.netUsd) } : null,
  scanTs: srow && Number.isFinite(scanAt) ? new Date(scanAt).toISOString() : null,
  issues: problems,
};
if (snapshotFile) {
  const out = resolve(snapshotFile);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(snapshot, null, 2) + '\n');
}

if (asJson) {
  console.log(JSON.stringify({ ok: problems.length === 0, checks, snapshot }, null, 2));
} else {
  const pt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(new Date(now));
  console.log(`cloud loop live check · read ${pt} PT (${new Date(now).toISOString()} UTC) · project ${REF}`);
  for (const c of checks) console.log(`  ${c.ok ? '✓' : '✗'} ${c.name}: ${c.detail}`);
  console.log(problems.length ? `✗ FAIL: ${problems.length} problem(s): ${problems.join(' | ')}` : `✓ PASS: cloud loop is live (heartbeat ${ageSec} s old, pass ${pass}, block ${lastBlock}, schedule every minute)`);
}
process.exit(problems.length ? 1 : 0);
