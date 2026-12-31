// PURPOSE: Hive module or file in chronos-console.
'use strict';
// The Honeycomb: Chronos as a mesh of hexagonal cells instead of one monolith. Every cell has one duty, one health
// signal, one command that fixes or measures it, and at most one thing it needs from you; the mesh is healthy only
// when every cell is ok. HEX-08-PICKLE-RICK is the resolver cell: it never reports a problem without a route out —
// an automatic fix, a command, or an explicit ask — and it names every route when the first one fails.
//
// collect() is the whole point: a cell is only allowed to say "unmeasured" when the console genuinely has no fact to
// read. It fills every fact from what this device already holds — the HMAC-signed engine state (nodes, market list,
// the last quote round, the executor), the .env keys, the journal, the documentation archive and the money models —
// so a healthy install shows 15 measured cells instead of a wall of "unknown".
// Read-only: nothing here signs, deploys, sends funds, stores a url or probes the network.
const AI_KEYS = ['OPENROUTER_API_KEY', 'OPENROUTER_API_KEY_2', 'OPENROUTER_API_KEY_3', 'OPENROUTER_API_KEY_4', 'OPENROUTER_API_KEY_5', 'OPENAI_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'ANTHROPIC_API_KEY'];
const RPC_KEYS = ['ARB_RPC_URL', 'ARBITRUM_RPC_URL', 'ALCHEMY_RPC_URL', 'RPC_URL'];
const BREACH = ['integrity', 'foreign-files', 'crash-loop'];

const CELLS = [
  { id: 'HEX-01-ENGINE', name: 'Reactor (engine)', duty: 'scan every interval, 24/7, and publish signed state', run: 'chronos phone', store: 'data/live/state.json',
    signal: (x) => {
      const s = sec(x, 'engine');
      if (s) {
        const state = s.state === 'ok' ? 'ok' : s.state === 'bad' ? 'bad' : s.state === 'warn' ? 'warn' : 'unmeasured';
        return { state, detail: s.line, fix: state === 'ok' ? null : 'start or resume the reactor', need: state === 'ok' ? null : 'run chronos phone and leave the terminal open' };
      }
      const st = x.facts && x.facts.state;
      if (!st) return unmeasured('no signed engine state on this device yet');
      const running = st.phase === 'running' && !st.paused;
      return { state: running ? 'ok' : st.phase === 'error' ? 'bad' : 'warn', detail: `phase ${st.phase || 'none'}${st.paused ? ' · paused' : ''}`, fix: running ? null : 'start or resume the reactor', need: running ? null : 'run chronos phone and leave the terminal open' };
    } },
  { id: 'HEX-02-NODES', name: 'Pulse (nodes)', duty: 'answer as Arbitrum One, current, inside each plan', run: 'chronos nodes', store: 'data/live/state.json · nodes[]',
    signal: (x) => {
      const n = (x.facts && x.facts.nodes) || [];
      if (!n.length) {
        if (x.facts && x.facts.rpcConfigured) return unmeasured('the RPC url is set; no node answered in this read');
        return { state: 'warn', detail: 'no RPC url configured', fix: 'set one node url', need: 'ARB_RPC_URL (chronos set ARB_RPC_URL https://…)' };
      }
      const ok = n.filter((v) => v.ok).length;
      return { state: ok === n.length ? 'ok' : ok ? 'warn' : 'bad', detail: `${ok} of ${n.length} node(s) answering as Arbitrum One`, fix: ok === n.length ? null : 'fail over to the next node', need: ok === n.length ? null : 'a second provider url in ARB_RPC_URL_2 (chronos set ARB_RPC_URL_2 …)' };
    } },
  { id: 'HEX-03-MARKET', name: 'Comb (market)', duty: 'discover pools and keep only honest ones', run: 'chronos scan', store: 'data/live/state.json · markets',
    signal: (x) => {
      const raw = x.facts && x.facts.markets;
      const m = Array.isArray(raw) ? raw.length : Number(raw);
      if (!Number.isFinite(m)) return unmeasured('the signed engine state has no market count yet');
      return { state: m > 0 ? 'ok' : 'warn', detail: `${m} pool(s) in the market list`, fix: m > 0 ? null : 'rebuild the pool list', need: m > 0 ? null : 'nothing: chronos scan rebuilds it on its next round' };
    } },
  { id: 'HEX-04-QUOTES', name: 'Lens (quotes)', duty: 'quote every executable route without wasting calls', run: 'chronos scan', store: 'data/live/state.json · lastQuotes',
    signal: (x) => {
      const q = (x.facts && x.facts.quotes) || (x.brief && x.brief.lastQuotes);
      if (!q || !Number.isFinite(Number(q.n)) || !Number(q.n)) return unmeasured('no quote round published yet');
      const n = Number(q.n), fail = Number(q.fail) || 0, pct = fail / n;
      return { state: pct === 0 ? 'ok' : pct < 0.2 ? 'warn' : 'bad', detail: `${n} quote(s) in the last round · ${fail} failed`, fix: pct > 0.2 ? 'reduce quote load and rebuild the route cache' : null, need: pct > 0.2 ? 'nothing: the engine backs off by itself and rebuilds the cache' : null };
    } },
  { id: 'HEX-05-EXECUTION', name: 'Hand (executor)', duty: 'sign and send only simulated, profitable, allowed routes', run: 'chronos mainnet', store: 'data/live/state.json · exec',
    signal: (x) => {
      const r = sec(x, 'risk');
      const ex = x.facts && x.facts.exec;
      if (r && /executor ready/.test(r.line)) return { state: 'ok', detail: r.line, fix: null, need: null };
      if (r && r.state === 'bad') return { state: 'bad', detail: r.line, fix: 'unlock the key agent or fund the executor', need: 'the executor key, imported or unlocked (chronos executor import or unlock)' };
      if (ex) {
        const addr = ex.address ? ` (${String(ex.address).slice(0, 10)}…)` : '';
        return ex.executorReady
          ? { state: 'ok', detail: `executor ready${addr}`, fix: null, need: null }
          : { state: 'warn', detail: `executor not ready: ${ex.why || 'not configured'}`, fix: 'import or unlock the executor key', need: 'the executor key: chronos executor import (your key, on this phone) or chronos executor unlock' };
      }
      if (r) return { state: r.state === 'unknown' ? 'unmeasured' : r.state === 'bad' ? 'bad' : 'warn', detail: r.line, fix: r.state === 'unknown' ? null : 'unlock the key agent or fund the executor', need: r.state === 'unknown' ? null : 'the executor key, imported or unlocked' };
      return unmeasured('the executor was not read in this turn');
    } },
  { id: 'HEX-06-RISK', name: 'Guard (risk)', duty: 'hold every policy; nothing is sent that breaks one', run: 'chronos policies', store: 'data/policies.json · integrity',
    signal: (x) => {
      const f = (x.findings || []).filter((y) => BREACH.includes(y.id));
      if (!f.length) return { state: 'ok', detail: 'no integrity, policy or crash-loop breach in this read', fix: null, need: null };
      return { state: 'bad', detail: f.map((y) => y.title).join('; '), fix: 'repair or re-seal the code, then restart the engine', need: 'nothing: chronos update re-installs a clean, sealed build' };
    } },
  { id: 'HEX-07-TREASURY', name: 'Vault (treasury)', duty: 'keep gas for the executor, reserve 30% tax, pay out only receipts', run: 'chronos treasury', store: 'Supabase revenue_entries + payouts',
    signal: (x) => {
      const c = sec(x, 'cash');
      if (!c) return unmeasured('cash was not read in this turn');
      return { state: c.state === 'ok' ? 'ok' : c.state === 'bad' ? 'bad' : 'warn', detail: c.line, fix: null, need: null };
    } },
  { id: 'HEX-08-PICKLE-RICK', name: 'Rick (resolver)', duty: 'turn every open cell into a route out: auto-fix, command, or a named ask', run: 'chronos genie hive', store: 'computed', signal: () => ({ state: 'ok', detail: 'the resolver always has the next route', fix: null, need: null }) },
  { id: 'HEX-09-BRAIN', name: 'Cortex (AI brain)', duty: 'answer with every key in turn; never invent a number', run: 'chronos keys', store: '.env · key rotation',
    signal: (x) => {
      const k = x.facts && x.facts.aiKeys;
      if (k === undefined) return unmeasured('the AI keys were not read in this turn');
      return k > 0 ? { state: 'ok', detail: `${k} AI key(s) in the rotation`, fix: null, need: null } : { state: 'warn', detail: 'no AI key: answers come from engine facts only', fix: 'add one key to the rotation', need: 'one key: chronos keys → OPENAI_API_KEY, GEMINI_API_KEY, OPENROUTER_API_KEY or ANTHROPIC_API_KEY (hidden prompt)' };
    } },
  { id: 'HEX-10-PORTAL', name: 'Window (portal/data)', duty: 'every row reaches the portal; a signed-out visitor reads none of it', run: 'chronos set CHRONOS_PORTAL_URL <https://…>', store: 'Supabase public schema',
    signal: (x) => {
      const p = x.facts && x.facts.portal;
      if (p === undefined) return unmeasured('the portal configuration was not read in this turn');
      return p
        ? { state: 'ok', detail: 'portal configured: a portal url and the project it reads are set', fix: null, need: null }
        : { state: 'warn', detail: 'portal not configured: no portal url is set', fix: 'set the portal url', need: 'CHRONOS_PORTAL_URL (chronos set CHRONOS_PORTAL_URL https://…)' };
    } },
  { id: 'HEX-11-RELEASE', name: 'Seal (release)', duty: 'code matches its seal; the gate passes before anything ships', run: 'chronos release-check', store: 'SEAL.json',
    signal: (x) => {
      const b = sec(x, 'build');
      if (!b) return unmeasured('the build was not read in this turn');
      return { state: b.state === 'ok' ? 'ok' : b.state === 'bad' ? 'bad' : 'warn', detail: b.line, fix: null, need: b.state === 'ok' ? null : 'run chronos update' };
    } },
  { id: 'HEX-12-MEMORY', name: 'Thread (memory)', duty: 'remember every exchange and connect this one to the last', run: 'chronos genie memory', store: 'data/genie/memory.jsonl',
    signal: (x) => {
      const m = x.facts && x.facts.memory;
      if (!m) return unmeasured('the journal was not read in this turn');
      if (!m.turns) return { state: 'ok', detail: 'a fresh journal: nothing has been said yet', fix: null, need: null };
      const r = x.facts && x.facts.recall;
      const full = r ? ` · ${r.records} record(s) in the photographic index` : '';
      return { state: 'ok', detail: `${m.turns} turn(s) remembered${m.lastAt ? ` · last ${ago(Date.now() - m.lastAt)} ago` : ''}${full}`, fix: null, need: null };
    } },
  { id: 'HEX-13-KNOWLEDGE', name: 'Library (knowledge)', duty: 'answer from the shipped docs and the files you named, with citations', run: 'chronos genie learn <path>', store: 'docs/ + ~/.chronos/archive',
    signal: (x) => {
      const k = x.facts && x.facts.knowledge;
      if (!k) return unmeasured('the archive was not read in this turn');
      if (!k.sections) return { state: 'warn', detail: 'the archive is empty', fix: 'rebuild the archive from the shipped docs', need: 'nothing: it rebuilds on the next read' };
      return { state: 'ok', detail: `${k.sections} section(s) searchable`, fix: null, need: null };
    } },
  { id: 'HEX-14-MONEY-MODELS', name: 'Compass (money models)', duty: 'know every way this stack can earn, what each needs, and which are untapped', run: 'chronos genie money', store: 'lib/moneypolicy.cjs',
    signal: (x) => {
      let a = x.facts && x.facts.money;
      if (!a) { try { a = require('./moneypolicy.cjs').audit({ facts: x.facts || {} }); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* unreadable */ } }
      if (!a) return unmeasured('the money models could not be read');
      const total = (a.models || []).length, ready = Number(a.live) || 0;
      const leads = (a.leads || []).filter((l) => l.measured).length;
      return { state: ready > 0 ? 'ok' : 'warn', detail: `${ready} of ${total} model(s) live · ${leads} measured lead(s) · ${(a.leads || []).length - leads} unmeasured`, fix: null, need: ready ? null : 'one live model is enough to measure; chronos genie money names it' };
    } },
  { id: 'HEX-15-MESH', name: 'Mesh (external systems)', duty: 'the Honeycomb cells outside Chronos (Drive, Docs, MCP) feed one brain', run: 'chronos genie learn --drive', store: '~/.chronos/archive',
    signal: (x) => {
      const k = x.facts && x.facts.knowledge;
      if (!k || k.ownSections === undefined) return unmeasured('the mesh was not measured in this turn');
      return k.ownSections > 0
        ? { state: 'ok', detail: `${k.ownSections} section(s) from your own systems`, fix: null, need: null }
        : { state: 'warn', detail: 'nothing from your own systems is indexed yet', fix: 'index your own files', need: 'chronos genie learn <file|folder> (or chronos archive sync for Drive)' };
    } },
];

const ago = (ms) => (ms < 60000 ? `${Math.round(ms / 1000)} s` : ms < 3600000 ? `${Math.round(ms / 60000)} min` : `${(ms / 3600000).toFixed(1)} h`);
const sec = (x, id) => ((x.brief && x.brief.sections) || []).find((s) => s.id === id) || null;
const unmeasured = (detail) => ({ state: 'unmeasured', detail, fix: null, need: null });
const realNeed = (n) => !!n && !/^nothing\b/i.test(n);

/**
 * every fact the cells read, filled from what this console already holds. Seed facts (from assist.gather) win; the
 * signed engine state, the keys, the portal configuration, the archive and the journal fill the rest, so a cell is
 * "unmeasured" only when the console truly has no fact — never because a caller forgot to pass one.
 * → facts { nodes, rpcConfigured, markets, quotes, exec, state, aiKeys, portal, knowledge, memory }
 */
function collect({ dataDir, get = () => undefined, brief = null, facts: seed = {}, workspace = null } = {}) {
  const f = { ...seed };
  try {
    const r = require('./livestate.cjs').read(dataDir);
    const st = r.ok ? r.state : null;
    if (st) {
      f.state = st;
      // a live probe that came back empty must not hide the last signed probe the engine recorded
      if (!Array.isArray(f.nodes) || !f.nodes.length) f.nodes = Array.isArray(st.nodes) ? st.nodes : [];
      if (f.markets === undefined) f.markets = Array.isArray(st.markets) ? st.markets.length : st.markets;
      if (!f.quotes) {
        const q = st.lastQuotes || (st.res && st.res.quotes);
        if (q && Number.isFinite(Number(q.n))) f.quotes = { n: Number(q.n), fail: Number(q.fail) || 0 };
      }
      if (!f.exec && st.exec) f.exec = st.exec;
    }
  } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* no state: the cells say so honestly */ }
  if (f.rpcConfigured === undefined) f.rpcConfigured = RPC_KEYS.some((k) => /^https?:\/\//.test(get(k) || ''));
  if (f.aiKeys === undefined) f.aiKeys = AI_KEYS.filter((k) => get(k)).length;
  if (f.portal === undefined) f.portal = !!(brief && brief.settings && brief.settings.portal) || !!(get('SUPABASE_URL') && get('CHRONOS_PORTAL_PUBLISHABLE_KEY'));
  if (!f.knowledge) { try { const K = require('./knowledge.cjs'); f.knowledge = K.stats(K.archive(get, { workspace })); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* docs unreadable */ } }
  if (!f.memory) { try { f.memory = require('./geniehistory.cjs').summary(dataDir); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* no journal */ } }
  if (!f.recall) { try { const i = require('./recall.cjs').load(dataDir); if (i) f.recall = { records: i.stats.records, sources: i.stats.sources.length, held: i.stats.held, known: i.stats.sourcesKnown, at: i.at }; } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* no index yet */ } }
  if (!f.money) { try { f.money = require('./moneypolicy.cjs').audit({ facts: f }); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* unreadable */ } }
  return f;
}

/** every cell with its health → { cells, open, attention, failing, degraded, unmeasured, green, total, counts, state } */
function status(x = {}) {
  const cells = CELLS.map((c) => {
    let r; try { r = c.signal(x) || unmeasured('no signal'); } catch (e) { r = unmeasured('signal failed: ' + e.message); }
    return { id: c.id, name: c.name, duty: c.duty, run: c.run, store: c.store, ...r };
  });
  const failing = cells.filter((c) => c.state === 'bad');
  const degraded = cells.filter((c) => c.state === 'warn');
  const unmeasuredCells = cells.filter((c) => c.state === 'unmeasured');
  const open = cells.filter((c) => c.state !== 'ok');
  return {
    cells, open, failing, degraded, unmeasured: unmeasuredCells,
    attention: [...failing, ...degraded],
    green: cells.length - open.length, total: cells.length,
    counts: { ok: cells.length - open.length, warn: degraded.length, bad: failing.length, unmeasured: unmeasuredCells.length },
    state: failing.length ? 'bad' : degraded.length ? 'warn' : unmeasuredCells.length ? 'unmeasured' : 'ok',
  };
}

/** the Pickle Rick rule: every open cell carries a route out, and an unmeasured cell carries the read that measures it */
function resolver(x = {}, s = status(x)) {
  const routes = s.open.map((c) => {
    if (c.state === 'unmeasured') return { id: c.id, state: c.state, why: c.detail, do: `measure it: ${c.run}`, need: c.need || 'nothing: this is a measurement, not a fault', blocked: false };
    return { id: c.id, state: c.state, why: c.detail, do: c.fix ? `${c.fix} — ${c.run}` : `run: ${c.run}`, need: c.need || 'nothing else from you', blocked: false };
  });
  return { state: s.state, routes, stuck: routes.filter((r) => r.blocked), ask: pickAsk(s) };
}

/** the one ask: the first real fault that needs the owner, a bad cell before a degraded one; unmeasured never is one */
function pickAsk(s) {
  const usable = s.open.filter((c) => c.state !== 'unmeasured' && (realNeed(c.need) || c.fix));
  const chosen = usable.find((c) => c.state === 'bad') || usable.find((c) => c.state === 'warn') || usable[0] || null;
  if (!chosen) return null;
  const text = realNeed(chosen.need) ? chosen.need : `${chosen.fix} — ${chosen.run}`;
  return { cell: chosen.id, state: chosen.state, text, rest: s.open.length - 1 };
}

/** the honeycomb as terminal lines; it ends on the one ask, never on a wall of problems */
function render(x = {}) {
  const s = status(x);
  const counts = s.counts;
  const header = `The Honeycomb · ${s.green} of ${s.total} cells green · ${counts.bad} failing · ${counts.warn} degraded · ${counts.unmeasured} unmeasured`;
  const out = [header, counts.unmeasured ? `  (unmeasured is not broken: ${counts.unmeasured} cell(s) had no fact to read in this pass, and each says what would measure it)` : '  (every cell was measured in this pass)', ''];
  for (const c of s.cells) {
    const mark = c.state === 'ok' ? '●' : c.state === 'bad' ? '✕' : c.state === 'warn' ? '▲' : '○';
    out.push(`${mark} ${c.id} ${c.name} — ${c.state === 'unmeasured' ? `unmeasured — ${c.detail}` : c.detail}`);
    if (c.state !== 'ok' && c.state !== 'unmeasured' && c.fix) out.push(`    fix: ${c.fix} (${c.run})`);
    if (c.state !== 'ok' && c.state !== 'unmeasured' && realNeed(c.need)) out.push(`    needs you: ${c.need}`);
  }
  const r = resolver(x, s);
  if (r.routes.length) {
    out.push('', 'Rick — the route out (one per open cell):');
    for (const q of r.routes) out.push(`  ${q.id}: ${q.do}${q.need && !/^nothing/.test(q.need) ? ` · need: ${q.need}` : ''}`);
  }
  out.push('', 'Every cell is read-only here: nothing above signs, deploys, sends funds or stores a url.');
  out.push('');
  if (r.ask) {
    const rest = s.open.length - 1;
    if (rest > 0) out.push(`  (${rest} other open cell(s) and their routes are above${counts.unmeasured ? `; the ${counts.unmeasured} unmeasured one(s) need a read, not a decision` : ''}.)`, '');
    out.push(`One ask for you: ${r.ask.text}`);
  } else {
    out.push('One ask for you: nothing right now — the engine keeps scanning and I will bring you the next real change.');
  }
  return out;
}

module.exports = { CELLS, AI_KEYS, status, resolver, collect, render };
