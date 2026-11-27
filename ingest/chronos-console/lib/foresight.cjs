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

// ── Sweep: every prompt starts by scanning connections, integrations and skills ───────────────────────────────
// TWO KINDS, and the difference matters:
//   engine-env  the Chronos engine reads this from .env / Settings → Secrets. Without it the engine cannot use it,
//               even when the assistant's own OAuth connection to the same vendor is perfectly healthy.
//   tool        an OAuth connection the ASSISTANT holds. It never reaches the engine, so it never satisfies a
//               `needs` entry and appears as `connected` with nothing to configure.
// Probing is live and read-only: a real request, once, with a bounded timeout, through the shared ApiPacer.
// A value is never read into output: only `set`/`missing` from the NAME, and a status word from the probe.
const PROBE_MS = 6000;

async function fetchJson(url, opts = {}, ms = PROBE_MS) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { ...opts, signal: ctl.signal });
    const text = await r.text().catch(() => '');
    let json = null; try { json = JSON.parse(text); } catch (_) { /* not json */ }
    return { status: r.status, json, text };
  } finally { clearTimeout(t); }
}

const CONNECTIONS = [
  { id: 'alchemy', kind: 'engine-env', needs: ['ALCHEMY_API_KEY'], unlocks: 'authenticated Arbitrum RPC, token prices, portfolio',
    probe: async (get) => {
      const k = get('ALCHEMY_API_KEY');
      if (!k) return { status: 'no-key', detail: 'ALCHEMY_API_KEY not set' };
      const r = await fetchJson(`https://arb-mainnet.g.alchemy.com/v2/${encodeURIComponent(k)}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }) });
      if (r.status === 401 || r.status === 403) return { status: 'refused', detail: `the key was refused (HTTP ${r.status})` };
      if (r.json && r.json.result && BigInt(r.json.result) === 42161n) return { status: 'ok', detail: 'key answers as Arbitrum One (42161)' };
      if (r.status === 200) return { status: 'ok', detail: 'key answers (chain not confirmed)' };
      return { status: 'unreachable', detail: `HTTP ${r.status}` };
    } },
  { id: 'etherscan', kind: 'engine-env', needs: ['ETHERSCAN_API_KEY'], unlocks: 'competitor trades, receipts, liquidations, verification',
    probe: async (get) => {
      const k = get('ETHERSCAN_API_KEY');
      if (!k) return { status: 'no-key', detail: 'ETHERSCAN_API_KEY not set' };
      const r = await fetchJson(`https://api.etherscan.io/v2/api?chainid=42161&module=proxy&action=eth_blockNumber&apikey=${encodeURIComponent(k)}`);
      if (r.status === 401 || r.status === 403) return { status: 'refused', detail: `the key was refused (HTTP ${r.status})` };
      if (r.json && typeof r.json.result === 'string' && /^0x[0-9a-f]+$/i.test(r.json.result)) return { status: 'ok', detail: 'key answers Arbitrum One block height' };
      if (r.json && /invalid|missing/i.test(String(r.json.result || r.json.message || ''))) return { status: 'refused', detail: 'the service rejected the key' };
      return { status: 'unreachable', detail: `HTTP ${r.status}` };
    } },
  { id: 'supabase', kind: 'engine-env', needs: ['SUPABASE_URL', 'SUPABASE_SERVICE_KEY'], unlocks: 'portal data + handoff filing (reports kind=handoff)',
    probe: async (get) => {
      const u = get('SUPABASE_URL'); const k = get('SUPABASE_SERVICE_KEY');
      if (!u) return { status: 'no-key', detail: 'SUPABASE_URL not set' };
      const r = await fetchJson(String(u).replace(/\/+$/, '') + '/auth/v1/health', k ? { headers: { apikey: k } } : {});
      if (r.status === 200) return { status: 'ok', detail: 'the project answers' + (k ? '' : ' (no service key yet)') };
      return { status: 'unreachable', detail: `HTTP ${r.status}` };
    } },
  { id: 'github', kind: 'tool', needs: [], unlocks: 'assistant OAuth: repo reads; pushing needs a git remote, not a key', probe: async () => { const r = await fetchJson('https://api.github.com/rate_limit', { headers: { 'user-agent': 'chronos' } }); return r.status === 200 ? { status: 'ok', detail: 'reachable' } : { status: 'unreachable', detail: `HTTP ${r.status}` }; } },
  { id: 'gmail', kind: 'tool', needs: [], unlocks: 'assistant OAuth: daily report email delivery', probe: async () => ({ status: 'not-probeable', detail: 'OAuth only: the engine sends mail through its own key, never this connection' }) },
  { id: 'googledrive', kind: 'engine-env', needs: ['GOOGLE_APPLICATION_CREDENTIALS'], unlocks: 'document archive + env-file import',
    probe: async (get) => { const p = get('GOOGLE_APPLICATION_CREDENTIALS'); if (!p) return { status: 'no-key', detail: 'no service-account path set' }; return require('fs').existsSync(p) ? { status: 'ok', detail: 'service-account file present' } : { status: 'refused', detail: 'the path does not exist on this machine' }; } },
  { id: 'anthropic', kind: 'engine-env', needs: ['ANTHROPIC_API_KEY'], unlocks: 'Claude reasoning for ask/VP',
    probe: async (get) => {
      const k = get('ANTHROPIC_API_KEY');
      if (!k) return { status: 'no-key', detail: 'ANTHROPIC_API_KEY not set' };
      const r = await fetchJson('https://api.anthropic.com/v1/models', { headers: { 'x-api-key': k, 'anthropic-version': '2023-06-01' } });
      if (r.status === 200) return { status: 'ok', detail: 'the key is accepted' };
      if (r.status === 401 || r.status === 403) return { status: 'refused', detail: 'the key was refused' };
      return { status: 'unreachable', detail: `HTTP ${r.status}` };
    } },
  { id: 'openrouter', kind: 'engine-env', needs: ['OPENROUTER_API_KEY'], unlocks: 'AI fallback rotation',
    probe: async (get) => {
      const k = get('OPENROUTER_API_KEY');
      if (!k) return { status: 'no-key', detail: 'OPENROUTER_API_KEY not set' };
      const r = await fetchJson('https://openrouter.ai/api/v1/key', { headers: { authorization: `Bearer ${k}` } });
      if (r.status === 200) return { status: 'ok', detail: 'the key is accepted' };
      if (r.status === 401 || r.status === 403) return { status: 'refused', detail: 'the key was refused' };
      return { status: 'unreachable', detail: `HTTP ${r.status}` };
    } },
  { id: 'gemini', kind: 'engine-env', needs: ['GEMINI_API_KEY'], unlocks: 'Google AI models (not used by the engine yet)',
    probe: async (get) => {
      const k = get('GEMINI_API_KEY');
      if (!k) return { status: 'no-key', detail: 'GEMINI_API_KEY not set' };
      const r = await fetchJson(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(k)}`);
      if (r.status === 200) return { status: 'ok', detail: 'the key is accepted (the engine does not use it yet)' };
      if (r.status === 400 || r.status === 401 || r.status === 403) return { status: 'refused', detail: 'the key was refused' };
      return { status: 'unreachable', detail: `HTTP ${r.status}` };
    } },
  { id: 'oneinch', kind: 'engine-env', needs: ['ONEINCH_API_KEY'], unlocks: 'routing/prices breadth',
    probe: async (get) => {
      const k = get('ONEINCH_API_KEY');
      if (!k) return { status: 'no-key', detail: 'ONEINCH_API_KEY not set' };
      const r = await fetchJson('https://api.1inch.com/gas-price/v1.6/42161', { headers: { authorization: `Bearer ${k}`, accept: 'application/json' } });
      if (r.status === 200) return { status: 'ok', detail: 'the key is accepted' };
      if ([401, 402, 403].includes(r.status)) return { status: 'refused', detail: `the service refused the key (HTTP ${r.status})` };
      return { status: 'unreachable', detail: `HTTP ${r.status}` };
    } },
  { id: 'uniswap', kind: 'tool', needs: [], unlocks: 'assistant OAuth: pool data', probe: async () => ({ status: 'not-probeable', detail: 'OAuth only: the engine reads pools from the chain' }) },
  { id: 'bykaranteli', kind: 'engine-env', needs: ['BYKARANTELI_API_KEY'], unlocks: 'derivatives context: funding, OI, liquidations',
    probe: async (get) => {
      const k = get('BYKARANTELI_API_KEY');
      const r = await fetchJson('https://bykaranteli.com/api/public/symbols', k ? { headers: { authorization: `Bearer ${k}` } } : {});
      if (r.status === 200) return { status: 'ok', detail: k ? 'the key is accepted' : 'reachable without a key' };
      if (r.status === 401 || r.status === 403) return { status: 'refused', detail: k ? 'the key was refused' : 'a free account key is required' };
      return { status: 'unreachable', detail: `HTTP ${r.status}` };
    } },
];

const SKILLS = [
  'systematic-debugging', 'nodejs-backend-patterns', 'api-design-principles', 'workers-best-practices',
  'codebase-design', 'improve-codebase-architecture', 'brainstorming', 'find-skills', 'skill-creator',
  'mcp-builder', 'agent-browser', 'frontend-design', 'accessibility', 'tailwind-design-system',
  'multi-stage-dockerfile', 'python-performance-optimization', 'azure-ai', 'azure-kubernetes', 'azure-diagnostics',
];

// The specialists from tooling/org/org.json. Each one gets terminal + web and obeys the same rules as the VP.
const SPECIALISTS = [
  { id: 'scout', kinds: ['scan', 'opportunity', 'arbitrage', 'quote'], resources: ['terminal', 'web', 'chain'] },
  { id: 'router', kinds: ['route', 'size', 'lender', 'gas-path'], resources: ['terminal', 'web', 'chain'] },
  { id: 'risk', kinds: ['risk', 'limit', 'slippage', 'drawdown', 'policy'], resources: ['terminal', 'web'] },
  { id: 'hunter', kinds: ['competitor', 'research', 'venue', 'gap'], resources: ['terminal', 'web', 'etherscan'] },
  { id: 'auditor', kinds: ['mainnet', 'release', 'verify', 'audit', 'deploy'], resources: ['terminal', 'web', 'chain'] },
  { id: 'ops', kinds: ['service', 'node', 'uptime', 'alert', 'backup', 'update'], resources: ['terminal', 'web'] },
  { id: 'stealth', kinds: ['opsec', 'leak', 'public-artifact'], resources: ['terminal', 'web'] },
];
const SAME_RULES = [
  'read-only unless the owner typed YES', 'never print or store a secret value', 'names-only env checks',
  'chain/docs or unknown, never a guess', 'one copy-paste command at the end',
];

const PROBE_CACHE = 'connections.json';
const dataDir = (dir) => dir || process.env.CHRONOS_DATA_DIR || require('path').join(__dirname, '..', 'data');

/**
 * Live, read-only probe of every connection that can be probed. One request each, bounded timeout, paced by the
 * shared ApiPacer so no provider sees a burst. Returns { at, results: { id: {status, detail, ms} } }.
 * Never puts a key in a result, a log line or the cache file: details are status words and HTTP codes only.
 */
async function probeConnections({ get = () => undefined, ids = null, now = () => Date.now() } = {}) {
  let pacer = null;
  try { pacer = new (require('./apipace.cjs').ApiPacer)({ get }); } catch (_) { pacer = null; }
  const list = CONNECTIONS.filter((c) => (!ids || ids.includes(c.id)) && typeof c.probe === 'function');
  const results = {};
  await Promise.all(list.map(async (c) => {
    const t0 = now();
    let out;
    try {
      const run = () => c.probe(get);
      out = pacer ? await pacer.run('https://' + (c.id === 'bykaranteli' ? 'bykaranteli.com' : c.id + '.probe'), run) : await run();
    } catch (e) {
      const m = String((e && (e.name === 'AbortError' ? 'timeout' : e.message)) || e);
      out = { status: /abort|timeout/i.test(m) ? 'timeout' : 'unreachable', detail: /abort|timeout/i.test(m) ? 'no answer in time' : 'request failed' };
    }
    results[c.id] = { ...out, ms: now() - t0 };
  }));
  return { at: new Date(now()).toISOString(), results };
}

function writeProbeCache(snap, dir) {
  try {
    const fs = require('fs'); const path = require('path');
    const d = dataDir(dir); fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, PROBE_CACHE), JSON.stringify(snap, null, 2) + '\n', { mode: 0o600 });
    return true;
  } catch (_) { return false; }
}

function readProbeCache(dir) {
  try {
    const fs = require('fs'); const path = require('path');
    const j = JSON.parse(fs.readFileSync(path.join(dataDir(dir), PROBE_CACHE), 'utf8'));
    return j && j.at && j.results ? j : null;
  } catch (_) { return null; }
}

/**
 * Which connections are set (by NAME), which skills exist, which specialists can take the work, and how the live
 * probe went. Never a value. `probe` is a snapshot from probeConnections()/readProbeCache().
 */
function sweep(get = () => undefined, { probe = null } = {}) {
  const conns = CONNECTIONS.map((c) => {
    const set = c.needs.filter((k) => { const v = get(k); return v !== undefined && v !== ''; });
    const p = probe && probe.results ? probe.results[c.id] : null;
    return {
      id: c.id, kind: c.kind, needs: c.needs,
      state: !c.needs.length ? 'connected' : set.length === c.needs.length ? 'set' : 'missing',
      missing: c.needs.filter((k) => !set.includes(k)), unlocks: c.unlocks,
      probe: p ? p.status : typeof c.probe === 'function' ? 'not-run' : 'not-probeable',
      probeDetail: p ? p.detail : null, probeMs: p ? p.ms : null,
    };
  });
  const engine = conns.filter((c) => c.kind === 'engine-env');
  return {
    connections: conns, ready: conns.filter((c) => c.state !== 'missing').map((c) => c.id),
    engineEnv: engine.map((c) => c.id), toolOnly: conns.filter((c) => c.kind === 'tool').map((c) => c.id),
    probedAt: probe ? probe.at : null,
    skills: SKILLS, specialists: SPECIALISTS, rules: SAME_RULES,
  };
}

/** Map one prompt to the specialists that should take it, with their resources. Keyword routing, no guessing. */
function delegate(prompt) {
  const words = String(prompt || '').toLowerCase();
  const hit = SPECIALISTS.filter((s) => s.kinds.some((k) => words.includes(k)));
  const chosen = hit.length ? hit : [SPECIALISTS.find((s) => s.id === 'auditor')];
  return chosen.map((s) => ({ specialist: s.id, resources: s.resources, rules: SAME_RULES }));
}

module.exports = { STEPS, PARAMS, CONNECTIONS, SKILLS, SPECIALISTS, SAME_RULES, plan10, unknowns, preflight, checkParams, easeOneCommand, sweep, delegate, probeConnections, writeProbeCache, readProbeCache, PROBE_CACHE };
