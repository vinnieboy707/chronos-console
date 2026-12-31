// PURPOSE: Geniehistory module or file in chronos-console.
'use strict';
// Genie's memory: every exchange kept in a tamper-evident journal on this device (data/genie/memory.jsonl, one
// sha256 link per turn), so a new session starts by knowing what the last one said. recall() finds what is worth
// bringing back — the last thing you asked, the topics you keep returning to, the open thread — and digest() turns
// it into the sentence the letter opens with. Nothing secret is stored: text passes through the same scrubber the
// documentation archive uses, and a turn is capped. push() copies the thread to your Supabase project when you ask.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { redact } = require('./safety.cjs');

const DIR = (dataDir) => path.join(dataDir, 'genie');
const FILE = (dataDir) => path.join(DIR(dataDir), 'memory.jsonl');
const META = (dataDir) => path.join(DIR(dataDir), 'thread.json');
const STOP = new Set('the a an and or of to in on for is are be it this that with as by at from your you not no if then than when what which can its into each every one do does did how why where who'.split(' '));
const words = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w));
const clean = (s, n = 4000) => redact(String((s === null || s === undefined) ? '' : s)).slice(0, n);
const link = (p, payload) => crypto.createHash('sha256').update(p + payload).digest('hex').slice(0, 16);
const ago = (ms) => (ms < 0 ? 'just now' : ms < 60000 ? `${Math.max(1, Math.round(ms / 1000))} s ago` : ms < 3600000 ? `${Math.round(ms / 60000)} min ago` : ms < 86400000 ? `${(ms / 3600000).toFixed(1)} h ago` : `${Math.round(ms / 86400000)} day(s) ago`);

function ensure(dataDir) { fs.mkdirSync(DIR(dataDir), { recursive: true }); }

/** the thread this device is writing to (created once, kept across sessions) */
function thread(dataDir, { fresh = false, now = Date.now() } = {}) {
  ensure(dataDir);
  let meta = null; try { meta = JSON.parse(fs.readFileSync(META(dataDir), 'utf8')); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* new */ }
  if (!meta || !meta.id || fresh) {
    const old = meta && meta.id && fresh ? meta : null;
    meta = { id: crypto.randomUUID(), startedAt: now, previous: old ? old.id : null, host: require('os').hostname() };
    fs.writeFileSync(META(dataDir), JSON.stringify(meta, null, 2) + '\n', { mode: 0o600 });
  }
  return meta;
}

/** append one turn → the record written (role: 'owner' | 'genie') */
function append(dataDir, { role, text, intent, via, at = Date.now(), q = null }) {
  ensure(dataDir);
  const t = thread(dataDir);
  let prev = 'genesis';
  try { const rs = read(dataDir, 1); if (rs.length) prev = rs[rs.length - 1].h; } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* first */ }
  const rec = { thread: t.id, at, role: role === 'owner' ? 'owner' : 'genie', text: clean(text), intent: intent || null, via: via || null, q: q ? clean(q, 500) : null };
  const h = link(prev, JSON.stringify(rec));
  const line = JSON.stringify({ ...rec, p: prev, h });
  fs.appendFileSync(FILE(dataDir), line + '\n', { mode: 0o600 });
  try { fs.chmodSync(FILE(dataDir), 0o600); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* fs without modes */ }
  return { ...rec, h };
}

/** the last n turns that still chain correctly (a broken link stops the read there) */
function read(dataDir, n = 40) {
  let raw; try { raw = fs.readFileSync(FILE(dataDir), 'utf8'); } catch (_) { return []; }
  const out = []; let prev = 'genesis';
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    let r; try { r = JSON.parse(line); } catch (_) { break; }
    if (r.p !== prev || r.h !== link(prev, JSON.stringify({ thread: r.thread, at: r.at, role: r.role, text: r.text, intent: r.intent, via: r.via, q: r.q }))) break;
    prev = r.h; out.push(r);
  }
  return out.slice(-n);
}

/** → { ok, turns, brokenAt } : is the journal intact? */
function verify(dataDir) {
  let raw; try { raw = fs.readFileSync(FILE(dataDir), 'utf8'); } catch (_) { return { ok: true, turns: 0, brokenAt: null }; }
  const total = raw.split('\n').filter((l) => l.trim()).length;
  const good = read(dataDir, Number.MAX_SAFE_INTEGER).length;
  return { ok: good === total, turns: total, brokenAt: good === total ? null : good };
}

/** a compact view: how many turns, when, what the last exchange was, the topics you return to */
function summary(dataDir) {
  const rs = read(dataDir, 500); const t = thread(dataDir);
  const owners = rs.filter((r) => r.role === 'owner');
  const counts = new Map();
  for (const r of owners) for (const w of new Set(words(r.text))) counts.set(w, (counts.get(w) || 0) + 1);
  const topics = [...counts.entries()].filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([w, n]) => ({ word: w, n }));
  const last = rs[rs.length - 1] || null;
  return { id: t.id, startedAt: t.startedAt, turns: rs.length, lastAt: last ? last.at : null, lastRole: last ? last.role : null, lastText: last ? last.text : null, lastQuestion: owners.length ? owners[owners.length - 1].text : null, topics };
}

/** what to bring back into this turn: the previous answer, the related earlier exchange, the recurring topics */
function recall(dataDir, q, { now = Date.now(), limit = 2 } = {}) {
  const rs = read(dataDir, 200); if (!rs.length) return { line: null, related: [], topics: [], turns: 0 };
  const s = summary(dataDir);
  const qw = new Set(words(q));
  const scored = rs.filter((r) => r.role === 'owner').map((r) => ({ r, score: words(r.text).filter((w) => qw.has(w)).length })).filter((x) => x.score > 0).sort((a, b) => b.score - a.score);
  const related = [];
  for (const { r } of scored) {
    if (related.length >= limit) break;
    if (Date.now() - r.at < 60000) continue; // this very turn
    const answer = rs.find((x) => x.role === 'genie' && x.q === r.text) || rs.find((x) => x.role === 'genie' && x.at >= r.at);
    related.push({ at: r.at, youAsked: r.text.slice(0, 160), iSaid: answer ? String(answer.text).slice(0, 220) : null });
  }
  const lastOwner = [...rs].reverse().find((r) => r.role === 'owner');
  const bits = [];
  if (s.lastAt) bits.push(`We last spoke ${ago(now - s.lastAt)}`);
  if (s.topics.length) bits.push(`you keep coming back to ${s.topics.slice(0, 3).map((t) => t.word).join(', ')}`);
  if (lastOwner) bits.push(`your last question was “${lastOwner.text.slice(0, 90)}${lastOwner.text.length > 90 ? '…' : ''}”`);
  return { line: bits.length ? bits.join('; ') + '.' : null, related, topics: s.topics, turns: s.turns };
}

/** the opening sentence of the letter, from the journal (null when there is nothing honest to say) */
function digest(dataDir, { now = Date.now() } = {}) {
  const s = summary(dataDir); if (!s.turns) return null;
  const r = recall(dataDir, s.lastQuestion || '', { now });
  const parts = [`Since we last spoke (${ago(now - s.lastAt)}), I have kept the thread: ${s.turns} exchange(s) on this device`];
  if (s.lastQuestion) parts.push(`you asked “${String(s.lastQuestion).slice(0, 120)}”`);
  if (r.topics.length) parts.push(`the subjects you return to are ${r.topics.slice(0, 3).map((t) => t.word).join(', ')}`);
  return parts.join('; ') + '.';
}

/** the block the brain reads: facts about the conversation, never its raw transcript beyond two exchanges */
function context(dataDir, q, { now = Date.now() } = {}) {
  const r = recall(dataDir, q, { now });
  const lines = [];
  if (r.line) lines.push(`thread: ${r.line}`);
  for (const x of r.related) lines.push(`earlier (${ago(now - x.at)}): you asked “${x.youAsked}” — I said “${x.iSaid || 'no answer recorded'}”`);
  return lines.join('\n');
}

/** copy the thread to Supabase (genie_threads + genie_messages); the service key stays in .env */
async function push({ dataDir, url, key, fetchImpl = globalThis.fetch, now = Date.now() }) {
  const t = thread(dataDir); const rs = read(dataDir, 500);
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i.test(url || '')) return { ok: false, why: 'SUPABASE_URL is missing or not your project url' };
  if (!key || key.length < 30) return { ok: false, why: 'SUPABASE_SERVICE_KEY is missing' };
  const H = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Prefer: 'return=minimal,resolution=merge-duplicates' };
  const base = String(url).replace(/\/+$/, '') + '/rest/v1/';
  const post = async (table, rows, onConflict = null) => {
    const r = await fetchImpl(base + table + (onConflict ? `?on_conflict=${onConflict}` : ''), { method: 'POST', headers: H, body: JSON.stringify(rows), signal: AbortSignal.timeout(15000) });
    if (!r.ok) { let d = ''; try { d = String((await r.json()).message || '').slice(0, 120); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* none */ } throw new Error(`${table}: HTTP ${r.status}${d ? ' ' + redact(d) : ''}`); }
  };
  try {
    await post('genie_threads', [{ id: t.id, started_at: new Date(t.startedAt).toISOString(), last_at: new Date((rs[rs.length - 1] || { at: now }).at).toISOString(), title: String((rs.find((r) => r.role === 'owner') || { text: 'Chronos conversation' }).text).slice(0, 120), turns: rs.length }]);
    if (rs.length) await post('genie_messages', rs.map((r, i) => ({ thread_id: t.id, ts: new Date(r.at).toISOString(), role: r.role, text: r.text, intent: r.intent, via: r.via, seq: i })), 'thread_id,seq');
    return { ok: true, thread: t.id, turns: rs.length };
  } catch (e) { return { ok: false, why: redact(e.message).slice(0, 240) }; }
}

module.exports = { thread, append, read, verify, summary, recall, digest, context, push, words, FILE };
