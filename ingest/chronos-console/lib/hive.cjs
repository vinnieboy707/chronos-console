'use strict';
// The Honeycomb: Chronos as a mesh of hexagonal cells instead of one monolith. Every cell has one duty, one health
// signal, one command that fixes it and one thing it needs from you; the mesh is healthy only when every cell is.
// HEX-08-PICKLE-RICK is the resolver cell: it never reports a problem without a route out — an automatic fix, a
// command, or an explicit ask — and it names every route when the first one fails. Read-only: it reads the same
// briefing, findings and live facts the rest of the console reads, and it never sends anything.
const CELLS = [
  { id: 'HEX-01-ENGINE', name: 'Reactor (engine)', duty: 'scan every interval, 24/7, and publish signed state', run: 'chronos phone', store: 'data/live/state.json',
    signal: (x) => { const s = sec(x, 'engine'); return s ? { state: s.state === 'ok' ? 'ok' : s.state === 'bad' ? 'bad' : 'warn', detail: s.line, fix: s.state === 'ok' ? null : 'start or resume the reactor', need: s.state === 'ok' ? null : 'run chronos phone and leave the terminal open' } : unknown('no signed engine state'); } },
  { id: 'HEX-02-NODES', name: 'Pulse (nodes)', duty: 'answer as Arbitrum One, current, inside each plan', run: 'chronos nodes', store: 'data/live/realcheck.json',
    signal: (x) => { const n = (x.facts && x.facts.nodes) || []; if (!n.length) return unknown('no node checked in this read'); const ok = n.filter((v) => v.ok).length; return { state: ok === n.length ? 'ok' : ok ? 'warn' : 'bad', detail: `${ok} of ${n.length} node(s) answering as Arbitrum One`, fix: ok === n.length ? null : 'fail over to the next node', need: ok === n.length ? null : 'a second provider url in ARB_RPC_URL_2 (chronos set ARB_RPC_URL_2 …)' }; } },
  { id: 'HEX-03-MARKET', name: 'Comb (market)', duty: 'discover pools and keep only honest ones', run: 'chronos scan', store: 'data/market.json',
    signal: (x) => { const m = x.facts && x.facts.markets; if (!Number.isFinite(m)) return unknown('market list not loaded in this read'); return { state: m > 0 ? 'ok' : 'warn', detail: `${m} pool(s) in the market list`, fix: m > 0 ? null : 'rebuild the pool list', need: null }; } },
  { id: 'HEX-04-QUOTES', name: 'Lens (quotes)', duty: 'quote every executable route without wasting calls', run: 'chronos scan', store: 'data/live/state.json',
    signal: (x) => { const q = (x.facts && x.facts.quotes) || (x.brief && x.brief.lastQuotes); if (!q || !Number.isFinite(q.n) || !q.n) return unknown('no quote round in this read'); const fail = Number(q.fail) || 0; const pct = fail / q.n; return { state: pct === 0 ? 'ok' : pct < 0.2 ? 'warn' : 'bad', detail: `${fail} of ${q.n} quote(s) failed`, fix: pct > 0.2 ? 'reduce quote load and rebuild route cache' : null, need: null }; } },
  { id: 'HEX-05-EXECUTION', name: 'Hand (executor)', duty: 'sign and send only simulated, profitable, allowed routes', run: 'chronos mainnet', store: 'data/live/state.json',
    signal: (x) => { const r = sec(x, 'risk'); if (!r) return unknown('executor not read in this turn'); const ready = /executor ready/.test(r.line); return { state: ready ? 'ok' : r.state === 'bad' ? 'bad' : 'warn', detail: r.line, fix: ready ? null : 'unlock the key agent or fund the executor', need: ready ? null : 'unlock: chronos executor unlock · fund: chronos mainnet shows the cost' }; } },
  { id: 'HEX-06-RISK', name: 'Guard (risk)', duty: 'hold every policy; nothing is sent that breaks one', run: 'chronos policies', store: 'data/policies.json',
    signal: (x) => { const f = (x.findings || []).filter((y) => /policy|executor|integrity|revert/i.test(y.id + ' ' + y.title)); return f.length ? { state: 'bad', detail: f.map((y) => y.title).join('; '), fix: 'shadow only until the policy passes again', need: null } : { state: 'ok', detail: 'no policy failing in this read', fix: null, need: null }; } },
  { id: 'HEX-07-TREASURY', name: 'Vault (treasury)', duty: 'keep gas for the executor, reserve 30% tax, pay out only receipts', run: 'chronos treasury', store: 'Supabase revenue_entries + payouts',
    signal: (x) => { const c = sec(x, 'cash'); if (!c) return unknown('cash not read in this turn'); return { state: c.state === 'ok' ? 'ok' : 'warn', detail: c.line, fix: null, need: c.state === 'ok' ? null : 'nothing to do until a verified receipt exists' }; } },
  { id: 'HEX-08-PICKLE-RICK', name: 'Rick (resolver)', duty: 'turn every open cell into a route out: auto-fix, command, or a named ask', run: 'chronos genie hive', store: 'computed', signal: () => ({ state: 'ok', detail: 'the resolver always has the next route', fix: null, need: null }) },
  { id: 'HEX-09-BRAIN', name: 'Cortex (AI brain)', duty: 'answer with every key in turn; never invent a number', run: 'chronos keys', store: 'data/live/agent-model.json',
    signal: (x) => { const k = x.facts && x.facts.aiKeys; if (k === undefined) return unknown('no AI key read in this turn'); return k > 0 ? { state: 'ok', detail: `${k} AI key(s) in the rotation`, fix: null, need: null } : { state: 'warn', detail: 'no AI key: answers come from engine facts only', fix: null, need: 'add one: chronos keys → OPENAI_API_KEY, GEMINI_API_KEY, OPENROUTER_API_KEY or ANTHROPIC_API_KEY (hidden prompt)' }; } },
  { id: 'HEX-10-PORTAL', name: 'Window (portal/data)', duty: 'every row reaches the portal; a signed-out visitor reads none of it', run: 'chronos verify-real --only portal-backend', store: 'Supabase public schema',
    signal: (x) => { const p = x.facts && x.facts.portal; if (p === undefined) return unknown('portal not probed in this turn'); return p ? { state: 'ok', detail: 'portal database reachable and closed to strangers', fix: null, need: null } : { state: 'warn', detail: 'portal not configured or not reachable', fix: 'set the project url and publishable key', need: 'SUPABASE_URL and CHRONOS_PORTAL_PUBLISHABLE_KEY (chronos set …)' }; } },
  { id: 'HEX-11-RELEASE', name: 'Seal (release)', duty: 'code matches its seal; the gate passes before anything ships', run: 'chronos release-check', store: 'SEAL.json',
    signal: (x) => { const b = sec(x, 'build'); return b ? { state: b.state === 'ok' ? 'ok' : 'warn', detail: b.line, fix: null, need: b.state === 'ok' ? null : 'run chronos update' } : unknown('build not read'); } },
  { id: 'HEX-12-MEMORY', name: 'Thread (memory)', duty: 'remember every exchange and connect this one to the last', run: 'chronos genie memory', store: 'data/genie/memory.jsonl',
    signal: (x) => { const m = x.facts && x.facts.memory; if (!m || !m.turns) return { state: 'warn', detail: 'no conversation recorded yet', fix: null, need: null }; return { state: 'ok', detail: `${m.turns} turn(s) remembered${m.lastAt ? ` · last ${ago(Date.now() - m.lastAt)} ago` : ''}`, fix: null, need: null }; } },
  { id: 'HEX-13-KNOWLEDGE', name: 'Library (knowledge)', duty: 'answer from the shipped docs and the files you named, with citations', run: 'chronos genie learn <path>', store: 'docs/ + ~/.chronos/archive',
    signal: (x) => { const k = x.facts && x.facts.knowledge; if (!k || !k.sections) return unknown('archive not loaded in this read'); return { state: 'ok', detail: `${k.sections} section(s) searchable`, fix: null, need: null }; } },
  { id: 'HEX-14-MONEY-MODELS', name: 'Compass (money models)', duty: 'know every way this stack can earn, what each needs, and which are untapped', run: 'chronos genie money', store: 'lib/moneypolicy.cjs',
    signal: (x) => { const m = x.facts && x.facts.money; if (!m) return unknown('models not audited in this read'); const ready = m.ready || 0, total = m.total || 0; return { state: ready > 0 ? 'ok' : 'warn', detail: `${ready} of ${total} model(s) live · ${m.untapped || 0} untapped lead(s)`, fix: null, need: ready ? null : 'one live model is enough to measure; see chronos genie money' }; } },
  { id: 'HEX-15-MESH', name: 'Mesh (external systems)', duty: 'the Honeycomb cells outside Chronos (Drive, Docs, MCP) feed one brain', run: 'chronos genie learn --drive', store: '~/.chronos/archive',
    signal: (x) => { const k = x.facts && x.facts.knowledge; const own = k && k.ownSections; if (!own) return unknown('mesh not measured in this read'); return { state: own > 0 ? 'ok' : 'warn', detail: `${own} section(s) from your own systems`, fix: null, need: own ? null : 'chronos genie learn --drive (or name a folder)' }; } },
];

const ago = (ms) => (ms < 60000 ? `${Math.round(ms / 1000)} s` : ms < 3600000 ? `${Math.round(ms / 60000)} min` : `${(ms / 3600000).toFixed(1)} h`);
const sec = (x, id) => ((x.brief && x.brief.sections) || []).find((s) => s.id === id) || null;
const unknown = (detail) => ({ state: 'unknown', detail, fix: null, need: null });

/** every cell with its health, its fix and what it needs → { cells, open, green, state } */
function status(x = {}) {
  const cells = CELLS.map((c) => {
    let r; try { r = c.signal(x) || unknown('no signal'); } catch (e) { r = unknown('signal failed: ' + e.message); }
    return { id: c.id, name: c.name, duty: c.duty, run: c.run, store: c.store, ...r };
  });
  const open = cells.filter((c) => c.state !== 'ok');
  const bad = cells.some((c) => c.state === 'bad');
  return { cells, open, green: cells.length - open.length, total: cells.length, state: bad ? 'bad' : open.length ? 'warn' : 'ok' };
}

/** the Pickle Rick rule: every open cell must carry a route out, or it is not allowed to be reported */
function resolver(x = {}) {
  const s = status(x);
  const routes = s.open.map((c) => {
    const r = c.state === 'unknown'
      ? { id: c.id, why: c.detail, do: `measure it: ${c.run}`, need: c.need || 'nothing: this is a measurement, not a fault' }
      : { id: c.id, why: c.detail, do: c.fix ? `${c.fix} — ${c.run}` : `run: ${c.run}`, need: c.need || 'nothing else from you' };
    return { ...r, blocked: !r.do };
  });
  return { state: s.state, routes, stuck: routes.filter((r) => r.blocked) };
}

/** the honeycomb as terminal lines */
function render(x = {}) {
  const s = status(x);
  const out = [`The Honeycomb · ${s.green}/${s.total} cells green${s.open.length ? ` · ${s.open.length} need attention` : ' · every cell healthy'}`, ''];
  for (const c of s.cells) {
    const mark = c.state === 'ok' ? '●' : c.state === 'bad' ? '✕' : c.state === 'warn' ? '▲' : '○';
    out.push(`${mark} ${c.id} ${c.name} — ${c.detail}`);
    if (c.state !== 'ok' && c.fix) out.push(`    fix: ${c.fix} (${c.run})`);
    if (c.state !== 'ok' && c.need) out.push(`    needs you: ${c.need}`);
  }
  const r = resolver(x);
  if (r.routes.length) {
    out.push('', 'Rick — the route out (one per open cell):');
    for (const q of r.routes) out.push(`  ${q.id}: ${q.do}${q.need && q.need !== 'nothing else from you' ? ` · need: ${q.need}` : ''}`);
  }
  out.push('', 'Every cell is read-only here: nothing above signs, deploys, sends funds or stores a url.');
  return out;
}

module.exports = { CELLS, status, resolver, render };
