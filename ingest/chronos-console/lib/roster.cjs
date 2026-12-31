// PURPOSE: Roster module or file in chronos-console.
'use strict';
// The roster: every honeycomb cell and every standing agent, in one list, with what each is FOR, what it may do, the
// resources and policies they all share, and its standard idle state. Genie is the only delegator and the only one who
// accepts a report (he is the VP overseer); a cell or an agent can submit, never assign itself. Lifecycle, the same for
// both kinds: ready (idle, can take a task) · report-ready (idle, a standing report is prepared) · active (Genie gave it
// an objective) · submitted (report waiting for Genie) · dormant (Genie accepted the report; nothing runs). The team,
// department and specialist lists are read from team.cjs, company.cjs and foresight.cjs — never copied here.
// Learning is shared: learn() appends one hash-chained fact, and every cell reads the same store, so one cell learning
// something is every cell knowing it. Nothing here signs, sends, deploys or stores a secret.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const hv = require('./hive.cjs');
const FO = require('./foresight.cjs');
const TM = require('./team.cjs');
const CO = require('./company.cjs');

const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const nowIso = (ms) => new Date(ms).toISOString();

// ── what every cell gets, identically ────────────────────────────────────────────────────────────────────────────────
const RESOURCES = Object.freeze([
  'terminal: the chronos commands, read-only unless the owner typed YES',
  'chain: Arbitrum One reads through every configured RPC, paced and failover',
  'docs: the shipped archive (README, GENIE, CHANGELOG, docs/) with citations',
  'recall: the photographic index of every record this device holds, verbatim',
  'mind: the VP mind-state cells (blockers, routes, audits, decisions)',
  'journal: the company journal and the Genie thread',
  'portal: Supabase rows and the owner-only dashboard',
  'mail: the Genie letter through the project and Resend',
  'web: the allowlisted documentation hosts only',
]);
const POLICIES = Object.freeze([
  'read-only unless the owner typed YES',
  'never print, store or copy a secret value; keys are named, never quoted',
  'a number is real only from a receipt; otherwise say unknown',
  'no problem without a route out, and at most one ask of the owner',
  'no code change without the gate: test · seal · release-check --fresh',
  'funds move only to the owner’s configured wallets, and never by a cell',
]);

// ── the fifteen engine cells: their specialty on top of the duty hive.cjs measures ───────────────────────────────────
const ROLES = {
  'HEX-01-ENGINE': { purpose: 'keep the reactor scanning around the clock and publish signed state so every other cell reads truth, not memory', can: ['start or resume the scan loop', 'write the HMAC-signed state every round', 'report phase and cadence', 'refuse to run on tampered state'], keys: ['engine', 'scan', 'uptime', 'reactor'], idle: 'report', serves: null },
  'HEX-02-NODES': { purpose: 'answer as Arbitrum One, current, inside each plan’s limits', can: ['probe every configured RPC', 'compare height with the chain', 'fail over to the next provider', 'report plan pace and 429s'], keys: ['node', 'rpc', 'provider', '429', 'rate limit'], idle: 'report', serves: null },
  'HEX-03-MARKET': { purpose: 'discover pools and keep only the honest ones', can: ['discover venues and pools', 'drop a pool that fails its check', 'rebuild the market list'], keys: ['pool', 'market', 'venue', 'liquidity'], idle: 'report', serves: null },
  'HEX-04-QUOTES': { purpose: 'quote every executable route without wasting calls', can: ['quote routes through Multicall3', 'batch and back off on failures', 'keep the route cache warm'], keys: ['quote', 'route', 'price', 'spread'], idle: 'report', serves: null },
  'HEX-05-EXECUTION': { purpose: 'sign and send only simulated, profitable, allowed routes', can: ['simulate the exact contract call', 'sign through the HSM or the phone key agent', 'send inside every cap', 'stop on the first broken rule'], keys: ['execute', 'send', 'sign', 'executor', 'trade'], idle: 'report', serves: null },
  'HEX-06-RISK': { purpose: 'hold every policy and stop what breaks one', can: ['check P0, G1, T1 and S0', 'veto a send', 'drop to shadow', 'keep the kill switch'], keys: ['risk', 'policy', 'limit', 'safety', 'drawdown'], idle: 'report', serves: null },
  'HEX-07-TREASURY': { purpose: 'keep gas for the executor, reserve 30% tax, pay out only receipts', can: ['read realised receipts', 'reserve the tax share', 'plan a payout', 'top up gas on YES'], keys: ['treasury', 'payout', 'tax', 'cash', 'gas'], idle: 'report', serves: null },
  'HEX-08-PICKLE-RICK': { purpose: 'turn every open cell into a route out: an automatic fix, a command, or one named ask', can: ['rank the routes out', 'name the next route when the first fails', 'end on exactly one ask'], keys: ['resolve', 'stuck', 'route out', 'escalate'], idle: 'report', serves: null },
  'HEX-09-BRAIN': { purpose: 'answer with every AI key in turn and never invent a number', can: ['rotate providers on refusal', 'ground every answer in supplied facts', 'answer from engine facts when no key is set'], keys: ['ai', 'model', 'brain', 'answer'], idle: 'report', serves: null },
  'HEX-10-PORTAL': { purpose: 'every row reaches the portal, and a signed-out visitor reads none of it', can: ['sync queued rows', 'check owner-only access', 'report a database outage'], keys: ['portal', 'supabase', 'sync', 'database'], idle: 'report', serves: null },
  'HEX-11-RELEASE': { purpose: 'code matches its seal, and the gate passes before anything ships', can: ['verify the seal', 'run the ten-step release gate', 'prove the archive installs'], keys: ['release', 'seal', 'test', 'build', 'version'], idle: 'report', serves: null },
  'HEX-12-MEMORY': { purpose: 'remember every exchange and connect this one to the last', can: ['append hash-chained turns', 'recall related earlier turns', 'carry the photographic index'], keys: ['memory', 'history', 'remember', 'recall'], idle: 'report', serves: null },
  'HEX-13-KNOWLEDGE': { purpose: 'answer from the shipped docs and the files you named, with citations', can: ['index the docs and your own folders', 'search by relevance with citations', 'skip secret-named files and scrub text'], keys: ['docs', 'documentation', 'knowledge', 'learn'], idle: 'report', serves: null },
  'HEX-14-MONEY-MODELS': { purpose: 'know every way this stack can earn, what each needs, and which are untapped', can: ['list every model and formula', 'measure the leads from real facts', 'name what each model needs'], keys: ['money', 'revenue', 'model', 'yield', 'earn'], idle: 'report', serves: null },
  'HEX-15-MESH': { purpose: 'the systems outside Chronos — Drive, Docs, MCP — feed one brain', can: ['index Drive copies', 'read MCP server names and commands only', 'report what is missing'], keys: ['drive', 'docs', 'mcp', 'external', 'workspace'], idle: 'report', serves: null },
};

// ── specialty cells: the owner’s own taxonomy (Drive: Honeycomb mind state, 21 cells), mapped onto what exists here ──
// built: 'wired' (a real module enforces it) · 'planned' (a named purpose with nothing behind it yet — it says so)
const SPECIALTY = [
  { id: 'HEX-16-ERRORS', name: 'Remedy (error resolution)', purpose: 'resolve an error before it becomes an incident: classify it, walk the researched ladder, verify the fix, escalate only on a repeat',
    can: ['classify a log line into a known problem', 'walk the researched resolutions one at a time', 'verify the fix by watching the symptom', 'escalate a repeat instead of retrying'], keys: ['error', 'incident', 'fix', 'resolve', 'failure'], idle: 'report', built: 'wired', source: 'resolver.cjs, OPERATIONS.md; Drive CELL XII / CELL XVII', serves: 'HEX-01-ENGINE' },
  { id: 'HEX-17-CODE-AUDIT', name: 'Assay (code audit)', purpose: 'audit the code against its own gate and the planted bugs, and report drift before a release does',
    can: ['run the planted-bug and mutation checks', 'audit the tree, module headers and docs', 'report drift against the seal'], keys: ['audit', 'code', 'mutation', 'planted', 'review'], idle: 'report', built: 'wired', source: 'releasegate.cjs, test/mutate.cjs, vpaudit.cjs; Drive CELL MU / CELL LAMBDA', serves: 'HEX-11-RELEASE' },
  { id: 'HEX-18-CAPITAL', name: 'Ledger (capital & credit)', purpose: 'capital acquisition, credit engineering and bank underwriting: what a lender asks for, what is missing, and what to file next',
    can: ['draft the underwriting pack from the owner’s documents', 'list what each lender requires', 'track an application and its gaps'], keys: ['capital', 'credit', 'loan', 'underwriting', 'funding'], idle: 'available', built: 'planned', source: 'Drive CELL NU; no module here reads an application yet', serves: 'HEX-07-TREASURY', needs: 'the underwriting documents and the lender criteria; nothing in this console reads them yet' },
  { id: 'HEX-19-GOVERNANCE', name: 'Charter (governance)', purpose: 'the engineering governance framework applied to this repository: policies enforced, audits recorded, the charter immutable',
    can: ['enforce the F1–F7 policies', 'record every audit and decision', 'refuse a change that breaks the charter'], keys: ['governance', 'compliance', 'charter', 'audit'], idle: 'report', built: 'wired', source: 'policies.cjs, POLICIES.md, company.cjs; Drive CELL XV', serves: 'HEX-06-RISK' },
  { id: 'HEX-20-DEEDS', name: 'Title (property deeds)', purpose: 'property deed and title-defect scan: find a defect — a break in the chain of title, a lien, a judgment, a mismatch — before it costs money',
    can: ['look up a deed through HeritageDeed once its key is set', 'check the chain of title, liens and judgments against a county source', 'match a property against the CA distressed-properties dossier in Drive'], keys: ['deed', 'title', 'property', 'lien', 'probate', 'parcel', 'real estate'], idle: 'available', built: 'planned', source: 'Drive ULTIMATE_CA_DISTRESSED_PROPERTIES_DOSSIER.pdf, HeritageDeed capability; no scanner exists here yet', serves: 'HEX-15-MESH', needs: 'HERITAGEDEED_API_KEY and the county recorder source; the dossier is in Drive but not indexed into the archive yet' },
];

// ── every standing agent, grouped by the roster that owns it ────────────────────────────────────────────────────────
const ENGINE_AGENTS = [
  { id: 'engine:watchdog', title: 'Watchdog', purpose: 'record every problem and its resolution; restart a stalled engine at most three times an hour', can: ['detect a stall', 'restart and verify', 'escalate after three'], idle: 'available', serves: 'HEX-01-ENGINE' },
  { id: 'engine:profit', title: 'Profit guard', purpose: 'report every mode switch and the rule behind it; it only ever switches live trading off', can: ['watch the promotion rules', 'demote to shadow', 'report the reason'], idle: 'available', serves: 'HEX-05-EXECUTION' },
  { id: 'engine:tuner', title: 'Tuner', purpose: 'propose a priority-fee change when live sends keep losing races; never applies it alone', can: ['read the revert rate', 'propose a bounded change', 'wait for the owner’s approval'], idle: 'available', serves: 'HEX-05-EXECUTION' },
  { id: 'engine:requirements', title: 'Requirements', purpose: 'report every failing contract or flash-loan requirement with the owner call that fixes it', can: ['read the preflight', 'report one item per day', 'name the fix'], idle: 'available', serves: 'HEX-11-RELEASE' },
  { id: 'engine:diagnosis', title: 'Diagnosis', purpose: 'explain a new error in plain words; it never runs anything', can: ['read the log and mind-state', 'search the docs', 'give a cause and a next step'], idle: 'available', serves: 'HEX-16-ERRORS' },
];

// ── the eight standing team agents, derived from team.cjs: its mandate, its triggers and its skills, never a copy ───
const TEAM_CELL = { sre: 'HEX-01-ENGINE', data: 'HEX-10-PORTAL', risk: 'HEX-06-RISK', trading: 'HEX-04-QUOTES', research: 'HEX-14-MONEY-MODELS', security: 'HEX-11-RELEASE', gas: 'HEX-07-TREASURY', treasury: 'HEX-07-TREASURY' };
const skillLine = (skill) => (skill === 'escalate' ? 'tell the owner (it cannot fix this alone)'
  : skill.startsWith('act:') ? 'run its allowlisted action ' + skill.slice(4).replace(/-/g, ' ')
    : 'run its task ' + skill.replace(/-/g, ' '));
const TEAM_AGENTS = TM.AGENTS.map((a) => ({
  id: 'team:' + a.id, title: a.title, purpose: a.mandate,
  can: [...new Set(a.triggers.map((t) => skillLine(t.skill)))],
  idle: 'available', serves: TEAM_CELL[a.id] || null, source: 'lib/team.cjs',
}));

const SPECIALIST_AGENTS = FO.SPECIALISTS.map((s) => ({
  id: 'specialist:' + s.id, title: s.id, purpose: 'take the large asks this roster cannot settle alone: ' + s.kinds.join(', '),
  can: s.resources.map((r) => (r === 'terminal' ? 'run the commands read-only' : r === 'chain' ? 'read the chain' : r === 'etherscan' ? 'read Etherscan' : 'read the allowlisted web')),
  idle: 'available', serves: { scout: 'HEX-03-MARKET', router: 'HEX-04-QUOTES', risk: 'HEX-06-RISK', hunter: 'HEX-14-MONEY-MODELS', auditor: 'HEX-17-CODE-AUDIT', ops: 'HEX-01-ENGINE', stealth: 'HEX-10-PORTAL' }[s.id] || null,
}));

// ── the seven departments, derived from company.cjs (its title, its mandate, the logs each reads) ─────────────────
const DEPARTMENT_CELL = { trading: 'HEX-04-QUOTES', risk: 'HEX-06-RISK', treasury: 'HEX-07-TREASURY', sre: 'HEX-01-ENGINE', data: 'HEX-10-PORTAL', research: 'HEX-14-MONEY-MODELS', security: 'HEX-11-RELEASE' };
const DEPARTMENT_AGENTS = Object.entries(CO.DEPARTMENTS).map(([id, d]) => ({
  id: 'dept:' + id, title: d.title, purpose: d.mandate,
  can: d.logs.map((l) => 'read ' + l),
  idle: 'available', serves: DEPARTMENT_CELL[id] || null, source: 'lib/company.cjs',
}));

// the one delegator and the only acceptor of a report — the VP overseer, by another name
const OVERSEER = { id: 'genie', title: 'Genie (VP overseer)', purpose: 'the only one who chooses which cell wakes, what it works on, and whether its report is accepted', can: ['assign an objective to one cell', 'accept or reject a report', 'wake or park any cell', 'speak for every cell to the owner'], idle: 'available' };

/** every cell, engine and specialty, with its metadata merged into one record */
function cells() {
  const engine = hv.CELLS.map((c) => {
    const r = ROLES[c.id] || {};
    return { class: 'engine', id: c.id, name: c.name, duty: c.duty, purpose: r.purpose || c.duty, can: r.can || [], keys: r.keys || [], idle: r.idle || 'report', built: 'wired', source: 'lib/hive.cjs', serves: r.serves || null, run: c.run, store: c.store };
  });
  return [...engine, ...SPECIALTY.map((s) => ({ class: 'specialty', ...s }))];
}

/** every agent, the overseer first */
function agents() {
  return [OVERSEER, ...ENGINE_AGENTS, ...TEAM_AGENTS, ...SPECIALIST_AGENTS, ...DEPARTMENT_AGENTS];
}

const IDLE_LABEL = { available: 'available for a task', report: 'reportReady to submit' };
/** an agent's own label: its standard idle until Genie gives it work, dormant once its report is accepted */
const agentLabel = (a, s) => (s.state === 'active' ? `active — ${s.objective}`
  : s.state === 'submitted' ? 'report submitted, waiting for Genie'
    : s.state === 'dormant' ? 'dormant — report accepted'
      : IDLE_LABEL[a.idle] || 'ready for a task');

// ── how the terminal's words become an action, one target and a body ─────────────────────────────────────────────────
const CELL_ACTIONS = Object.freeze(['assign', 'submit', 'accept', 'reject', 'wake', 'learn']);
/** a cell (HEX-…) or an agent (genie, engine:watchdog, team:sre, specialist:scout, dept:risk) is a valid target */
const isTargetToken = (x) => /^HEX-|^genie$|^(engine|team|specialist|dept):/.test(String(x));
/**
 * Split `chronos genie cells …` arguments into one action, one target and a body. Exactly ONE word is the target: the
 * first cell- or agent-shaped word after the action. Every other word belongs to the text — a report may itself open
 * with `HEX-17-CODE-AUDIT …` or name `genie` and `team:sre` mid-sentence, and filtering those out emptied the body.
 */
function parseCellsArgs(args = []) {
  const list = args.map(String);
  const opt = (n) => { const i = list.indexOf('--' + n); return i >= 0 ? list[i + 1] : null; };
  // flag values are not part of the text
  const words = list.filter((x, i) => !x.startsWith('--') && !(i > 0 && ['--from', '--source'].includes(list[i - 1])));
  const action = CELL_ACTIONS.includes(words[0]) ? words[0] : null;
  let targetAt = -1;
  if (action) for (let i = 1; i < words.length; i++) if (isTargetToken(words[i])) { targetAt = i; break; }
  const id = targetAt > 0 ? words[targetAt] : null;
  // the body is every word from `from` on, minus that one target token — never a filter on the body's own words
  const text = (from = 1) => words.slice(from).filter((_, i) => from + i !== targetAt).join(' ').trim();
  return { action, id, text, opt, words };
}

class Roster {
  constructor({ dataDir = null, now = () => Date.now() } = {}) {
    this.dataDir = dataDir; this.now = now;
    this.file = dataDir ? path.join(dataDir, 'genie', 'roster.json') : null;
    this.learnFile = dataDir ? path.join(dataDir, 'genie', 'learned.jsonl') : null;
    this.st = { at: null, cells: {}, agents: {} };
    if (this.file) { try { const j = JSON.parse(fs.readFileSync(this.file, 'utf8')); if (j && (j.cells || j.agents)) this.st = { at: j.at || null, cells: j.cells || {}, agents: j.agents || {} }; } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* a fresh roster */ } }
  }
  save() {
    if (!this.file) return;
    try { fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 }); fs.writeFileSync(this.file + '.tmp', JSON.stringify(this.st, null, 2), { mode: 0o600 }); fs.renameSync(this.file + '.tmp', this.file); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* best effort */ }
  }
  /** a cell's persisted state, defaulted to its standard idle */
  state(id) {
    const c = cells().find((x) => x.id === id); if (!c) return null;
    return this.st.cells[id] || { state: c.idle === 'report' ? 'reportReady' : 'available', objective: null, report: null, attempts: 0 };
  }
  /** an agent's persisted state, defaulted to its standard idle: an agent is idle, working, waiting or dormant too */
  agentState(id) {
    const a = agents().find((x) => x.id === id); if (!a) return null;
    return this.st.agents[id] || { state: a.idle === 'report' ? 'reportReady' : 'available', objective: null, report: null, attempts: 0 };
  }
  kindOf(id) { return cells().some((c) => c.id === id) ? 'cell' : agents().some((a) => a.id === id) ? 'agent' : null; }
  /** the stored record for either kind */
  raw(id) { const k = this.kindOf(id); return k === 'cell' ? this.state(id) : k === 'agent' ? this.agentState(id) : null; }
  /** write one record into its own bucket, keeping whatever it already held */
  put(id, patch) {
    const k = this.kindOf(id); if (!k) return null;
    const bucket = k === 'cell' ? 'cells' : 'agents';
    this.st[bucket][id] = { ...this.raw(id), ...patch };
    return this.st[bucket][id];
  }
  cell(id) {
    const c = cells().find((x) => x.id === id); if (!c) return null;
    return { ...c, ...this.state(id), idleLabel: IDLE_LABEL[c.idle] };
  }
  /** one cell or one agent, with its state and the label the terminal prints */
  entry(id) {
    const c = this.cell(id); if (c) return c;
    const a = agents().find((x) => x.id === id); if (!a) return null;
    const s = this.agentState(id);
    return { ...a, ...s, class: 'agent', idleLabel: agentLabel(a, s) };
  }
  list() { return cells().map((c) => this.cell(c.id)); }
  roster() {
    return agents().map((a) => { const s = this.agentState(a.id); return { ...a, ...s, idleLabel: agentLabel(a, s) }; });
  }

  /** only Genie assigns, wakes, accepts or rejects: anybody else is refused before anything changes */
  onlyGenie(by, what) { if (by !== 'genie') throw new Error(`${what} belongs to Genie alone (the VP overseer); ${by || 'nobody'} cannot do it`); }

  /** Genie gives one cell or one agent one objective → 'active' */
  assign(id, objective, { by = 'genie' } = {}) {
    this.onlyGenie(by, 'assigning a cell or an agent');
    const e = this.entry(id); if (!e) return { ok: false, why: `no such cell or agent: ${id}` };
    const text = String(objective || '').trim(); if (!text) return { ok: false, why: 'an objective is required' };
    this.put(id, { state: 'active', objective: text.slice(0, 500), assignedAt: this.now(), assignedBy: by, report: null });
    this.save(); return { ok: true, id, kind: this.kindOf(id), state: 'active', objective: this.raw(id).objective };
  }
  /** Genie chooses a cell from an objective's own words, then assigns it */
  delegate(objective, { cell = null, by = 'genie' } = {}) {
    this.onlyGenie(by, 'delegation');
    const text = String(objective || ''); const words = text.toLowerCase();
    let chosen = cell ? cells().find((c) => c.id === cell) : null;
    if (cell && !chosen) return { ok: false, why: `no such cell: ${cell}` };
    if (!chosen) {
      const scored = cells().map((c) => ({ c, s: (c.keys || []).filter((k) => words.includes(k)).length })).sort((a, b) => b.s - a.s);
      chosen = (scored[0] && scored[0].s ? scored[0].c : cells().find((c) => c.id === 'HEX-08-PICKLE-RICK'));
    }
    return { ...this.assign(chosen.id, text, { by }), chosen: chosen.id };
  }
  /** a cell hands in its report; refused unless its own quality check passed */
  submit(id, report, { selfCheck = null, by = null } = {}) {
    const c = this.entry(id); if (!c) return { ok: false, why: `no such cell or agent: ${id}` };
    if (c.state !== 'active') return { ok: false, why: `${id} is ${c.state}: only an active cell submits (Genie assigns first)` };
    if (!selfCheck || !selfCheck.passed) return { ok: false, why: 'refused: the cell’s own quality check did not pass' };
    const body = typeof report === 'string' ? report : JSON.stringify(report);
    if (!String(body || '').trim()) return { ok: false, why: 'refused: an empty report is not a report' };
    this.put(id, { state: 'submitted', report: { at: this.now(), body: String(body).slice(0, 4000), sha256: sha256(body), checks: (selfCheck.checks || []).slice(0, 6), by } });
    this.save(); return { ok: true, id, state: 'submitted', sha256: this.raw(id).report.sha256 };
  }
  /** Genie accepts the report: the cell goes dormant, its accepted report kept with its hash */
  accept(id, why = 'accepted', { by = 'genie' } = {}) {
    this.onlyGenie(by, 'accepting a report');
    const c = this.entry(id); if (!c) return { ok: false, why: `no such cell or agent: ${id}` };
    if (c.state !== 'submitted' || !c.report) return { ok: false, why: `${id} is ${c.state}: there is no submitted report to accept` };
    this.put(id, { state: 'dormant', acceptedAt: this.now(), acceptedBy: by, acceptedWhy: String(why || 'accepted').slice(0, 300), objective: null });
    this.save(); return { ok: true, id, state: 'dormant', sha256: c.report.sha256 };
  }
  /** Genie rejects it with a reason: back to active, or idle after three tries */
  reject(id, why = 'not accepted', { by = 'genie' } = {}) {
    this.onlyGenie(by, 'rejecting a report');
    const c = this.entry(id); if (!c) return { ok: false, why: `no such cell or agent: ${id}` };
    if (c.state !== 'submitted') return { ok: false, why: `${id} is ${c.state}: there is no submitted report to reject` };
    const attempts = (c.attempts || 0) + 1;
    const parked = attempts >= 3;
    this.put(id, { state: parked ? 'available' : 'active', attempts, rejectedWhy: String(why).slice(0, 300), report: null, escalated: parked || !!c.escalated });
    this.save(); return { ok: true, id, state: this.raw(id).state, attempts, escalated: !!this.raw(id).escalated };
  }
  /** Genie wakes a dormant cell (or parks one) without an objective yet */
  wake(id, { by = 'genie' } = {}) {
    this.onlyGenie(by, 'waking a cell or an agent');
    const c = this.entry(id); if (!c) return { ok: false, why: `no such cell or agent: ${id}` };
    const state = c.idle === 'report' ? 'reportReady' : 'available';
    this.put(id, { state, objective: null, report: null });
    this.save(); return { ok: true, id, state };
  }

  /** the standard idle state, locked: every cell that is not working or waiting goes to its own idle */
  lockAll() {
    const done = []; const crew = [];
    for (const c of cells()) {
      const s = this.state(c.id);
      if (s.state === 'active' || s.state === 'submitted') { done.push({ id: c.id, state: s.state, kept: true }); continue; }
      const state = c.idle === 'report' ? 'reportReady' : 'available';
      this.st.cells[c.id] = { ...s, state };
      done.push({ id: c.id, state });
    }
    // every agent is locked to its own idle state too, unless Genie has it working or waiting on him
    for (const a of agents()) {
      const s = this.agentState(a.id);
      if (s.state === 'active' || s.state === 'submitted') { crew.push({ id: a.id, state: s.state, kept: true }); continue; }
      const state = a.idle === 'report' ? 'reportReady' : 'available';
      this.st.agents[a.id] = { ...s, state };
      crew.push({ id: a.id, state });
    }
    this.st.at = this.now(); this.save();
    return { locked: done.length, agentsLocked: crew.length, kept: done.filter((d) => d.kept).length, agentsKept: crew.filter((d) => d.kept).length, states: done };
  }
  /** prepare every cell's standing report from what this console already holds (no invented facts) */
  prepare({ facts = {}, get = () => undefined } = {}) {
    const s = hv.status({ facts }); const byId = new Map(s.cells.map((c) => [c.id, c]));
    for (const c of this.list()) {
      const live = byId.get(c.id);
      if (c.state === 'active' || c.state === 'submitted') continue;
      const report = live
        ? { at: this.now(), line: `${live.state}: ${live.detail}`, state: live.state, evidence: c.store }
        : { at: this.now(), line: this.plannedLine(c, get), state: c.built === 'wired' ? 'ok' : 'planned', evidence: c.source };
      this.st.cells[c.id] = { ...this.state(c.id), state: c.idle === 'report' ? 'reportReady' : 'available', report: { ...report, sha256: sha256(JSON.stringify(report)) } };
    }
    this.st.at = this.now(); this.save();
    return { prepared: this.list().length, at: this.st.at };
  }
  plannedLine(c, _get) {
    if (c.built === 'wired') return `${c.name}: wired through ${c.source}`;
    const missing = (c.needs || '').trim() || 'no implementation yet';
    return `${c.name}: not built — ${missing}`;
  }

  /** the mechanical self-check a cell must pass before it may submit: evidence named, and nothing secret in the text */
  selfCheck(id, report) {
    const text = String(report || '').trim();
    const enough = text.length >= 40;
    const evidence = /\bchronos\b|\b[\w./-]+\.(cjs|json|md|js|sol|sh)\b|\b0x[0-9a-fA-F]{6,}\b|sha256/i.test(text);
    const secret = /(sk|pk|rk)[-_][A-Za-z0-9_-]{16,}|\b0x[0-9a-fA-F]{64}\b/.test(text);
    const checks = [
      enough ? 'the report says enough to review' : 'too short to review',
      evidence ? 'it names its evidence (a command, file, address or hash)' : 'it names no evidence',
      secret ? 'it contains what looks like a secret or a private key' : 'no secret-looking value',
    ];
    return { passed: enough && evidence && !secret, checks, cell: id };
  }

  /** one cell learns one fact; it is appended hash-chained and every cell reads the same store */
  learn({ cell = null, fact, source = null, by: _by = 'genie' } = {}) {
    const text = String(fact || '').trim(); if (!text) return { ok: false, why: 'nothing to learn' };
    const all = this.learned(); const prev = all.length ? all[all.length - 1].sha256 : 'genesis';
    const row = { at: this.now(), cell: cell || 'genie', fact: text.slice(0, 2000), source: source ? String(source).slice(0, 300) : null, prev };
    row.sha256 = sha256([row.prev, row.at, row.cell, row.fact, row.source].join('\n'));
    try {
      fs.mkdirSync(path.dirname(this.learnFile), { recursive: true, mode: 0o700 });
      fs.appendFileSync(this.learnFile, JSON.stringify(row) + '\n', { mode: 0o600 });
    } catch (e) { return { ok: false, why: 'could not write the shared store: ' + e.message }; }
    return { ok: true, learned: row, shared: all.length + 1 };
  }
  learned() {
    if (!this.learnFile) return [];
    try { return fs.readFileSync(this.learnFile, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch (_) { return []; }
  }
  /** the shared store, as every cell sees it — the same lines, in the same order, whoever asks */
  context({ q = null, n = 40 } = {}) {
    const all = this.learned();
    const hit = q ? all.filter((r) => String(q).toLowerCase().split(/\s+/).filter((w) => w.length > 2).some((w) => (r.fact + ' ' + (r.source || '')).toLowerCase().includes(w))) : all;
    return hit.slice(-n).map((r) => `[${r.cell}] ${r.fact}${r.source ? ` (source: ${r.source})` : ''}${r.at ? ` — ${nowIso(r.at).slice(0, 10)}` : ''}`);
  }
  /** tamper check: one edited fact breaks its own link and every link after it */
  verify() {
    let prev = 'genesis';
    for (const [i, r] of this.learned().entries()) {
      const want = sha256([prev, r.at, r.cell, r.fact, r.source].join('\n'));
      if (r.prev !== prev || r.sha256 !== want) return { ok: false, entries: i, brokenAt: i };
      prev = r.sha256;
    }
    return { ok: true, entries: this.learned().length, brokenAt: null };
  }
  summary() {
    const list = this.list(); const count = (s) => list.filter((c) => c.state === s).length;
    const crew = this.roster(); const crewCount = (s) => crew.filter((a) => a.state === s).length;
    return { cells: list.length, engine: list.filter((c) => c.class === 'engine').length, specialty: list.filter((c) => c.class === 'specialty').length, agents: crew.length, available: count('available'), reportReady: count('reportReady'), active: count('active'), submitted: count('submitted'), dormant: count('dormant'), agentsAvailable: crewCount('available') + crewCount('reportReady'), agentActive: crewCount('active'), agentSubmitted: crewCount('submitted'), agentDormant: crewCount('dormant'), learned: this.learned().length, overseer: OVERSEER.id };
  }

  /** the whole roster as terminal lines: cells by class, then agents by roster, then the shared store */
  render({ facts = null, get: _get = () => undefined } = {}) {
    const s = hv.status(facts ? { facts } : {}); const health = new Map(s.cells.map((c) => [c.id, c]));
    const out = [`The roster · ${cells().length} cells (${hv.CELLS.length} engine + ${SPECIALTY.length} specialty) · ${agents().length} agents · one delegator: Genie, the VP overseer`, ''];
    for (const cls of ['engine', 'specialty']) {
      out.push(cls === 'engine' ? 'ENGINE CELLS — the mesh that runs Chronos' : 'SPECIALTY CELLS — the owner’s other work, mapped onto this mesh');
      for (const c of this.list().filter((x) => x.class === cls)) {
        const h = health.get(c.id);
        const idle = c.state === 'active' ? `active — ${c.objective}` : c.state === 'submitted' ? 'report submitted, waiting for Genie' : c.state === 'dormant' ? 'dormant — report accepted' : c.idleLabel;
        out.push(`  ${c.id} ${c.name} · ${c.built === 'planned' ? 'planned' : h ? h.state : 'ok'} · ${idle}`);
        out.push(`      purpose: ${c.purpose}`);
        out.push(`      can: ${c.can.length ? c.can.join('; ') : 'nothing yet'}${c.built === 'planned' ? ` · needs: ${c.needs}` : ''}${c.serves ? ` · serves ${c.serves}` : ''}`);
      }
      out.push('');
    }
    const crew = this.roster();
    out.push(`AGENTS — ${crew.length}, each idle until Genie assigns it and dormant again once its report is accepted · ${crew.filter((a) => a.state === 'dormant').length} dormant, ${crew.filter((a) => a.state === 'active').length} active, ${crew.filter((a) => a.state === 'submitted').length} waiting`);
    let lastGroup = null;
    for (const a of crew) {
      const g = a.id.includes(':') ? a.id.split(':')[0] : 'overseer';
      if (g !== lastGroup) { out.push(`  ${g.toUpperCase()}`); lastGroup = g; }
      out.push(`    ${a.title} · ${a.idleLabel} · ${a.purpose}${a.serves ? ` · serves ${a.serves}` : ''}`);
    }
    const learned = this.learned();
    out.push('', `SHARED — every cell reads the same ${RESOURCES.length} resources, ${POLICIES.length} policies and ${learned.length} learned fact(s); one learns, all know`);
    for (const line of this.context({ n: 5 })) out.push('  ' + line);
    out.push('', 'Only Genie assigns, wakes, accepts or rejects. A cell is dormant once its report is accepted; nothing above signs, sends or deploys.');
    return out;
  }
}

module.exports = { Roster, cells, agents, ROLES, SPECIALTY, ENGINE_AGENTS, TEAM_AGENTS, SPECIALIST_AGENTS, DEPARTMENT_AGENTS, OVERSEER, RESOURCES, POLICIES, IDLE_LABEL, CELL_ACTIONS, isTargetToken, parseCellsArgs };
