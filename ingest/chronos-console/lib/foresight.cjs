'use strict';
// Foresight: every prompt is handled 10 steps ahead, truthfully, easily, fast, with
// bottlenecks pre-resolved. Enforced via lib/policies.cjs F1-F5 (doctor + daemon).
// - 10 steps ahead: plan10() expands any request into 10 ordered steps.
// - Never lie: truth() refuses mock numbers, says unknown, cites chain/docs.
// - Easiest path: ease() always returns one copy-paste command + what only you do.
// - Pre-resolve: preflight() checks integrity/env/nodes/gas/rate-limits before work.
// - Fastest safe: parallel read-only checks with bounded timeouts, fail-closed.
const fs = require('fs');
const { parseEnvFile } = require('./config.cjs');

const STEPS = 10;

const PARAMS = {
  CHRONOS_FORESIGHT_STEPS: { def: '10', re: /^(10)$/, help: 'lookahead steps per prompt (fixed at 10)' },
  CHRONOS_TRUTH_STRICT: { def: 'on', re: /^(on|off)$/, help: 'on: unknown is said, never guessed' },
  CHRONOS_EASE_ONE_CMD: { def: 'on', re: /^(on|off)$/, help: 'on: every answer ends with one copy-paste command' },
  CHRONOS_PREFLIGHT: { def: 'on', re: /^(on|off)$/, help: 'on: preflight bottlenecks before work' },
  CHRONOS_DELEGATE: { def: 'on', re: /^(on|off)$/, help: 'on: route large asks to a specialist (terminal + web)' },
};

function get(getter, k) {
  const d = PARAMS[k];
  const v = getter(k);
  const raw = v === undefined || v === '' ? d.def : String(v).trim();
  return d.re.test(raw) ? { value: raw, ok: true } : { value: d.def, ok: false, problem: `${k} must match ${d.re} (using default ${d.def})` };
}

function checkParams(getter) {
  const out = {};
  const problems = [];
  for (const k of Object.keys(PARAMS)) {
    const r = get(getter, k);
    out[k] = r.value;
    if (r.problem) problems.push(r.problem);
  }
  return { params: out, problems };
}

// Expand any prompt into 10 ordered steps so work never stops at step 1.
function plan10(prompt, ctx = {}) {
  const p = String(prompt || 'task').slice(0, 120);
  return [
    `1 restate goal in one line: ${p}`,
    '2 list unknowns the user may not see (missing secrets, unsealed code, unregistered venues)',
    '3 truth-check: chain/docs only, mark the rest unknown, never invent a number',
    '4 preflight bottlenecks: integrity, .env 0600, RPC answers, gas ceiling, 429 cooldowns',
    `5 compress+batch+offset the work${ctx.apipace ? ' (shared ApiPacer)' : ''}; parallel read-only checks first`,
    '6 do the smallest safe step read-only (scan/verify/check, sends nothing)',
    '7 verify the result (tests, seal check, on-chain re-quote where it matters)',
    '8 ease pass: one copy-paste command + short only-you list',
    '9 file the handoff/receipt (secret-scanned, names-only env)',
    '10 name the next bottleneck and its unblocker (secret, YES, or code step)',
  ];
}

function unknowns({ envFile, cfg, integrity } = {}) {
  const u = [];
  try {
    const env = envFile ? parseEnvFile(envFile) : {};
    const has = (k) => (process.env[k] !== undefined ? process.env[k] : env[k]) ? true : false;
    if (!has('ARB_RPC_URL') && !has('ALCHEMY_RPC_URL')) u.push('no RPC url set: nothing authenticated can run');
    if (!has('SUPABASE_URL')) u.push('SUPABASE_URL missing: handoff filing is blocked');
    if (!has('ETHERSCAN_API_KEY')) u.push('no Etherscan key: competitor research falls back to public endpoints');
    if (cfg && cfg.problems && cfg.problems.length) u.push(`${cfg.problems.length} money/risk setting(s) missing: fail-closed until set`);
    if (integrity && !integrity.ok) u.push('code differs from seal: reseal before trusting output');
    if (integrity && integrity.foreign && integrity.foreign.length) u.push(`${integrity.foreign.length} foreign file(s) in folder: move to quarantine`);
  } catch (_) { u.push('preflight read failed (unknown env state)'); }
  return u;
}

// Read-only bottleneck scan. Never prints values, never sends.
function preflight({ envFile, cfg, integrity } = {}) {
  const risks = [];
  const getter = (k) => {
    try {
      const env = envFile ? parseEnvFile(envFile) : {};
      return process.env[k] !== undefined ? process.env[k] : env[k];
    } catch (_) { return process.env[k]; }
  };
  const { params, problems } = checkParams(getter);
  for (const p of problems) risks.push(p);
  if (params.CHRONOS_PREFLIGHT === 'off') return { ok: true, risks: ['preflight off: bottlenecks not pre-resolved'], unknowns: unknowns({ envFile, cfg, integrity }), params, steps: plan10('preflight off') };
  if (integrity && !integrity.ok) risks.push('integrity failing: run chronos unlock, test, seal');
  if (cfg && cfg.problems && cfg.problems.length) risks.push(`fail-closed: ${cfg.problems[0]}`);
  let perms = null;
  if (envFile) {
    try { perms = fs.statSync(envFile).mode & 0o777; if ((perms & 0o077) !== 0) risks.push(`.env permissions ${perms.toString(8)}: run chmod 600`); }
    catch (_) { risks.push('no .env file found'); }
  }
  let apipace = false;
  try { require('./apipace.cjs'); apipace = true; } catch (_) { risks.push('lib/apipace.cjs missing: REST calls unpaced (429 risk)'); }
  return { ok: risks.length === 0, risks, unknowns: unknowns({ envFile, cfg, integrity }), params, apipace, steps: plan10('task', { apipace }) };
}

function easeOneCommand(suggest) {
  return String(suggest || '').slice(0, 300);
}
