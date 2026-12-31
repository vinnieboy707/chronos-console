#!/usr/bin/env node
// PURPOSE: Live headroom per host from the shared rate budget (lib/ratebudget.cjs, state schema rate-budget-live/v1).
// Live headroom per host from the shared rate budget (lib/ratebudget.cjs, state schema rate-budget-live/v1).
// One read-only eth_blockNumber per venue-matrix host through one budget lease each: no key, no transaction, no
// contract change. A host with no row or a stale row is refused loudly by the guard; this tool opens a fresh window
// with budget.renew([id]) only when the state row went stale, and prints that fact. Prints the table and the read time
// in California time. Options: --no-probe (read the state file as it is), --all (every host in the table).
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { RateBudget, loadConfig, ptTime } = require('../lib/ratebudget.cjs');
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const stateFile = process.env.CHRONOS_RATE_BUDGET_STATE_FILE || path.join(ROOT, 'data', 'rate-budget-state.json');
const configFile = process.env.CHRONOS_RATE_BUDGET_FILE || path.join(ROOT, 'config', 'rate-budget.json');
const noProbe = args.has('--no-probe');

const budget = new RateBudget({ config: loadConfig(configFile), stateFile, actor: 'chronos-headroom' });
const job = (budget.config.jobs || []).find((j) => j.id === 'venue-matrix');
const hostIds = args.has('--all') || !job ? budget.config.hosts.map((h) => h.id) : job.hosts.filter((id) => budget.hosts.has(id));

function probeUrl(spec) {
  if (spec.id === 'tenderly-base') return 'https://gateway.tenderly.co/public/base';
  if (spec.id === 'official-arbitrum') return 'https://arb1.arbitrum.io/rpc';
  return `https://${spec.host}`;
}

const probes = new Map();
const notes = [];
let renewed = 0;
if (!noProbe) {
  for (const id of hostIds) {
    const before = budget.remaining(id);
    if (before && before.guard === 'STALE_BUDGET') {
      budget.renew([id]);
      renewed += 1;
      notes.push(`${id}: stale state row renewed to a fresh window before the probe`);
    }
    let out = budget.tryLease([id], 'venue-matrix');
    if (!out.ok && !out.guard && Number.isFinite(out.waitMs) && out.waitMs > 0 && out.waitMs <= 5000) {
      out = await budget.waitForLease([id], 'venue-matrix', { maxWaitMs: 5000 });
    }
    if (!out.ok) {
      probes.set(id, out.guard ? `REFUSED ${out.guard}` : 'REFUSED');
      notes.push(`${id}: ${String(out.reason || '').slice(0, 180)}`);
      continue;
    }
    const lease = out.lease;
    const spec = budget.spec(id);
    try {
      const res = await fetch(probeUrl(spec), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] }),
        signal: AbortSignal.timeout(8000),
      });
      let body = null;
      try { body = await res.json(); } catch (_) { body = null; /* non-JSON body: FAILED below, never a number */ }
      const block = body && typeof body.result === 'string' ? parseInt(body.result, 16) : null;
      if (res.status === 429 || res.status === 403) {
        budget.recordLimitError(lease, res.status, `HTTP ${res.status}`);
        probes.set(id, `RATE LIMIT HTTP ${res.status}`);
      } else if (!res.ok || !Number.isFinite(block)) {
        budget.recordDown(lease, `HTTP ${res.status}`);
        probes.set(id, `FAILED HTTP ${res.status}`);
      } else {
        budget.recordSuccess(lease);
        probes.set(id, 'OK');
      }
    } catch (e) {
      budget.recordDown(lease, e && e.message ? e.message : String(e));
      probes.set(id, 'FAILED network');
      notes.push(`${id}: ${String(e && e.message ? e.message : e).slice(0, 140)}`);
    }
  }
}

const readAt = Date.now();
console.log(`shared rate budget headroom · venue-matrix job · read ${ptTime(readAt)} (${new Date(readAt).toISOString()})`);
console.log(`config ${configFile}`);
console.log(`state  ${stateFile}`);
console.log(noProbe ? 'mode: no probe; numbers read from the shared state file' : `mode: live probe, 1 read-only eth_blockNumber per host (${hostIds.length} hosts, ${renewed} stale row(s) renewed); no key, no transaction`);
console.log('| Host id | Host | Limit | Window | Used | Remaining | Headroom | Rate | State | Probe | Last reset (PT) | Window reset at (PT) |');
console.log('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
for (const id of hostIds) {
  const spec = budget.spec(id);
  const rem = budget.remaining(id);
  if (!spec || !rem) continue;
  const limit = rem.limit === null ? 'no numeric limit' : `${rem.limit} ${spec.unit || ''}`.trim();
  const hr = spec.headroomPct === undefined ? `${budget.defaults.headroomPct}%` : `${spec.headroomPct}%`;
  console.log(`| ${id} | ${rem.host} | ${limit} | ${rem.windowSeconds}s | ${rem.used} | ${rem.remaining === null ? 'n/a' : rem.remaining} | ${rem.available ? 'ready' : 'WAIT'} (${hr} kept) | ${rem.rateMultiplier}x | ${rem.state}${rem.guard ? ` (${rem.guard})` : ''} | ${noProbe ? 'not probed' : (probes.get(id) || 'none')} | ${rem.lastResetAt ? ptTime(rem.lastResetAt) : 'n/a'} | ${rem.windowResetAt ? ptTime(rem.windowResetAt) : 'n/a'} |`);
}
if (notes.length > 0) {
  console.log('notes:');
  for (const note of notes) console.log(`- ${note}`);
}
const okCount = [...probes.values()].filter((v) => v === 'OK').length;
if (!noProbe) console.log(`probe results: ${okCount}/${probes.size} OK; state rows one per host: ${budget.config.hosts.length}; read time ${ptTime(Date.now())}`);
