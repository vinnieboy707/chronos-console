#!/usr/bin/env node
// PURPOSE: Settings-drift: compare two .env-style files on the keys that change money or risk.
// settings-drift: compare two .env-style files on the keys that change money or risk.
// usage: node tooling/lib/settings-drift.mjs <phone.env> <cloud.env>
// Compares the money floor, ladder, gas, slippage, exec bounds and mode; prints DRIFT lines or ALL MATCH.
// Values stay on the machine that runs this — pipe output, never the files.
// OWNER: ops. REVIEWER: auditor.
import fs from 'node:fs';

const WATCH = ['MIN_NET_PROFIT_USD', 'MAX_SLIPPAGE_BPS', 'GAS_CEILING_GWEI', 'GAS_UNITS_ASSUMED',
  'SCREEN_SIZE_USD', 'SCAN_TOPK', 'OPT_REFINE_ITERS', 'MIN_PROFIT_CAPTURE_BPS', 'SLIPPAGE_PROBE_USD',
  'DEADLINE_SECONDS', 'SIZE_LADDER_USD', 'FLOOR_GAS_MULT', 'SCAN_MAX_LEGS', 'CHRONOS_MODE',
  'MAX_DAILY_GAS_USD', 'MAX_CONSECUTIVE_REVERTS', 'PROMOTE_MIN_WINS', 'PROMOTE_MIN_WIN_RATE_BPS',
  'POLICY_T1_TAX_BPS', 'MAX_DAILY_DRAWDOWN_USD'];

function parse(file) {
  const out = {};
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
  return out;
}

const [a, b] = process.argv.slice(2);
if (!a || !b) { console.log('usage: node tooling/lib/settings-drift.mjs <phone.env> <cloud.env>'); process.exit(2); }
const A = parse(a), B = parse(b);
let drift = 0;
for (const k of WATCH) {
  const x = A[k] ?? '(unset)', y = B[k] ?? '(unset)';
  if (x !== y) { console.log(`DRIFT ${k}: phone=${x} cloud=${y}`); drift++; }
}
console.log(drift ? `${drift} drifted key(s) — proofs must use the phone's numbers` : 'ALL MATCH on watched keys');
process.exit(drift ? 1 : 0);
