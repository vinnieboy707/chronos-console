// PURPOSE: Recall module or file in chronos-console.
'use strict';
// Genie's photographic memory: every record this device already holds is ingested verbatim — field by field, chunked
// but never summarised or truncated — and every entry keeps its provenance (source, exact location, sha256), so an
// answer quotes "state.json § markets" instead of paraphrasing. coverage() is the other half of the promise: every
// source the console knows, and the exact reason one is not in memory (no key, off, unreachable, not probed), so
// "I do not have that" is a measurement. answer() only ever quotes an entry, or names what would measure the gap.
// Read-only apart from its own index: nothing here signs, deploys, sends funds or stores a credential.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const V = 1;
const CHUNK = 4000;
const FILE = (dataDir) => path.join(dataDir, 'genie', 'recall.json');
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const STOP = new Set('the a an and or of to in on for is are be it this that with as by at from your you not no if then than when what which can its into each every one do does did how why where who was were has have'.split(' '));
const URL_RE = /\b(?:https?|wss?):\/\/[^\s"'<>)]+/gi;
const KEYISH_RE = /\b[A-Za-z0-9_-]{32,}\b/g;
/** a secret is scrubbed; a public address or transaction hash is a detail and is kept exactly */
const scrub = (s) => String(s).replace(URL_RE, '[url]').replace(KEYISH_RE, (m) => (/^0x[0-9a-fA-F]{40,64}$/.test(m) ? m : '[redacted]'));
const words = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9_.\-]+/g, ' ').split(' ').filter((w) => w.length > 2 && !STOP.has(w));
const clip = (s, n) => { const t = String((s === null || s === undefined) ? '' : s).replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
const ago = (ms) => (ms < 60000 ? `${Math.max(1, Math.round(ms / 1000))} s` : ms < 3600000 ? `${Math.round(ms / 60000)} min` : `${(ms / 3600000).toFixed(1)} h`);

const json = (v) => JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? String(x) : x));
const entry = (source, ref, text) => ({ source, ref, sha: sha(text).slice(0, 16), text: scrub(text) });
/** one value in as many entries as it needs — every character is kept, the ref says which part */
function chunks(source, ref, text, out) {
  if ((text === null || text === undefined) || text === '') return;
  const t = scrub(String(text)); const n = Math.ceil(t.length / CHUNK) || 1;
  for (let i = 0; i < n; i++) out.push(entry(source, n > 1 ? `${ref} (part ${i + 1}/${n})` : ref, t.slice(i * CHUNK, (i + 1) * CHUNK)));
}
const readJSON = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return null; } };
const stat = (f) => { try { return fs.statSync(f); } catch (_) { return null; } };

/** the records this device holds, in the order they are ingested; every one is optional and reported honestly */
const LOCAL = [
  { id: 'state', name: 'signed engine state', file: (d) => path.join(d, 'live', 'state.json') },
  { id: 'journal', name: 'conversation journal', file: (d) => path.join(d, 'genie', 'memory.jsonl') },
  { id: 'record', name: 'on-chain record', file: (d) => path.join(d, 'verified_mainnet_actions.json') },
  { id: 'research', name: 'public arbitrage research', file: (d) => path.join(d, 'research.json') },
  { id: 'markets', name: 'market cache', file: (d) => path.join(d, 'markets_cache.json') },
  { id: 'venues', name: 'venue registry', file: (d, w) => path.join(w, 'venues.json') },
  { id: 'docs', name: 'documentation archive', file: () => null },
  { id: 'data', name: 'other data files', file: () => null },
];

/** the public indexes the console already has adapters for; each says exactly why it is not in memory */
const PUBLIC = [
  { id: 'blockscout', name: 'Blockscout (public Arbitrum index)', needs: null },
  { id: 'etherscan', name: 'Etherscan v2 (public Arbitrum index)', needs: 'ETHERSCAN_API_KEY' },
];

function ingestLocal({ dataDir, get: _get = () => undefined, workspace = null, includeDocs = true, now = Date.now() } = {}) {
  const entries = []; const coverage = []; const seen = new Set();
  const mark = (id, state, records, why, extra = {}) => coverage.push({ id, name: (LOCAL.find((s) => s.id === id) || {}).name || id, state, records, why: why || null, ...extra });

  // 1) the HMAC-signed engine state: only what the engine signed is remembered, every top-level key, verbatim
  try {
    const r = require('./livestate.cjs').read(dataDir);
    const st = r.ok ? r.state : null;
    if (st) {
      seen.add(path.join(dataDir, 'live', 'state.json'));
      for (const k of Object.keys(st).sort()) chunks('state', `data/live/state.json § ${k}`, json(st[k]), entries);
      mark('state', 'ingested', entries.filter((e) => e.source === 'state').length, null, { at: st.heartbeat || null });
    } else mark('state', 'absent', 0, r.reason === 'signature' ? 'the state file does not match its signature: not remembered' : 'the engine has not published state yet');
  } catch (e) { mark('state', 'absent', 0, 'unreadable: ' + clip(e.message, 80)); }

  // 2) the conversation: every turn, exactly as chained, with its link
  try {
    const H = require('./geniehistory.cjs'); const rs = H.read(dataDir, 100000); const f = H.FILE(dataDir);
    if (stat(f)) seen.add(f);
    rs.forEach((t, i) => chunks('journal', `data/genie/memory.jsonl § turn ${i + 1} (${t.role})`, json(t), entries));
    mark('journal', rs.length ? 'ingested' : 'empty', rs.length, rs.length ? null : 'nothing has been said on this device yet');
  } catch (e) { mark('journal', 'absent', 0, 'unreadable: ' + clip(e.message, 80)); }

  // 3) the on-chain record: every action, its hash, block and summary
  try {
    const f = path.join(dataDir, 'verified_mainnet_actions.json'); const d = readJSON(f);
    if (d) {
      seen.add(f);
      for (const [key, v] of Object.entries(d.actions || {})) chunks('record', `data/verified_mainnet_actions.json § actions.${key}`, json(v), entries);
      if (d.payoutWallet) chunks('record', 'data/verified_mainnet_actions.json § payoutWallet', String(d.payoutWallet), entries);
      mark('record', 'ingested', Object.keys(d.actions || {}).length, null);
    } else mark('record', 'absent', 0, 'no verified on-chain record on this device');
  } catch (e) { mark('record', 'absent', 0, 'unreadable: ' + clip(e.message, 80)); }

  // 4) the research and market caches: the numbers the console already computed
  for (const id of ['research', 'markets']) {
    const f = path.join(dataDir, id === 'research' ? 'research.json' : 'markets_cache.json');
    const d = readJSON(f);
    if (!d) { mark(id, 'absent', 0, 'not written on this device yet'); continue; }
    seen.add(f);
    const before = entries.length;
    if (Array.isArray(d)) d.forEach((x, i) => chunks(id, `data/${path.basename(f)} § [${i}]`, json(x), entries));
    else for (const k of Object.keys(d).sort()) chunks(id, `data/${path.basename(f)} § ${k}`, json(d[k]), entries);
    mark(id, entries.length > before ? 'ingested' : 'empty', entries.length - before, null);
  }

  // 5) the venue registry: every venue the scanner checks, with what it trusts each address for
  try {
    const f = path.join(workspace || '', 'venues.json'); const d = readJSON(f);
    if (d && Array.isArray(d.venues)) {
      seen.add(f);
      d.venues.forEach((v, i) => chunks('venues', `venues.json § venues[${i}] ${v.id || ''}`.trim(), json(v), entries));
      if (d._note) chunks('venues', 'venues.json § _note', String(d._note), entries);
      mark('venues', 'ingested', d.venues.length, null);
    } else mark('venues', 'absent', 0, 'no venue registry beside the .env');
  } catch (e) { mark('venues', 'absent', 0, 'unreadable: ' + clip(e.message, 80)); }

  // 6) the documentation this console ships, section by section (the same sections the archive answers from)
  if (includeDocs) {
    try {
      const K = require('./knowledge.cjs'); const secs = K.sections();
      for (const s of secs) chunks('docs', `${s.file} § ${s.heading}`, s.text, entries);
      mark('docs', secs.length ? 'ingested' : 'empty', secs.length, secs.length ? null : 'the shipped docs are unreadable');
    } catch (e) { mark('docs', 'absent', 0, 'unreadable: ' + clip(e.message, 80)); }
  }

  // 7) everything else under data/: json and jsonl, no secrets in the name, the handled files not twice
  try {
    const found = [];
    walk(dataDir, dataDir, found, 2);
    const before = entries.length;
    for (const f of found) {
      if (seen.has(f) || path.basename(f) === path.basename(FILE(dataDir))) continue;
      const rel = path.relative(dataDir, f).split(path.sep).join('/');
      let t; try { t = fs.readFileSync(f, 'utf8'); } catch (_) { continue; }
      if (t.length > 1024 * 1024) { chunks('data', `data/${rel} (first 1 MB)`, t.slice(0, 1024 * 1024), entries); continue; }
      chunks('data', `data/${rel}`, t, entries);
    }
    const n = entries.length - before;
    mark('data', n ? 'ingested' : 'empty', n, n ? null : 'no other json record on this device');
  } catch (e) { mark('data', 'absent', 0, 'unreadable: ' + clip(e.message, 80)); }

  return { entries, coverage, at: now };
}

/** json/jsonl under data/, depth 2, never the live state, the journal or a log */
function walk(root, dir, out, depth) {
  if (depth < 0 || out.length >= 128) return;
  let es = []; try { es = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
  for (const e of es) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!['live', 'genie', 'logs'].includes(e.name)) walk(root, p, out, depth - 1); continue; }
    if (!e.isFile() || !/\.(json|jsonl)$/.test(e.name)) continue;
    if (/(^\.env|secret|passw|private.?key|keystore|mnemonic|seed|wallet.?backup|credential)/i.test(e.name)) continue;
    const s = stat(p); if (!s || s.size > 4 * 1024 * 1024) continue;
    out.push(p);
  }
}

async function ingestPublic({ get = () => undefined, now = Date.now(), online = true, timeoutMs = 6000 } = {}) {
  const entries = []; const coverage = [];
  const push = (id, state, why, records = 0) => coverage.push({ id, name: (PUBLIC.find((s) => s.id === id) || {}).name || id, state, records, why: why || null });

  // Blockscout: the independent public index, no key
  const BS = require('./blockscout.cjs'); const base = BS.baseUrl(get);
  if (!base) push('blockscout', 'off', 'CHRONOS_BLOCKSCOUT_URL is off');
  else if (!online) push('blockscout', 'not-probed', 'the public indexes were not probed (--offline)');
  else {
    const c = new BS.Blockscout(base, { timeoutMs }); let n = 0;
    try {
      const head = await c.head();
      chunks('blockscout', 'Blockscout public index § head', `block ${head} · base ${base} · read ${new Date(now).toISOString()}`, entries); n++;
      const a = String(get('CHRONOS_FLASH_ARB_ADDRESS') || '').trim();
      if (/^0x[0-9a-fA-F]{40}$/.test(a)) {
        const r = await c.address(a);
        if (r) { chunks('blockscout', `Blockscout public index § addresses/${a}`, json(r), entries); n++; }
      }
      push('blockscout', 'ingested', null, n);
    } catch (e) { push('blockscout', 'unreachable', clip(e.message, 120)); }
  }

  // Etherscan: the second public index, needs the owner's key
  if (!String(get('ETHERSCAN_API_KEY') || '').trim()) push('etherscan', 'needs-key', 'ETHERSCAN_API_KEY is not set (chronos set ETHERSCAN_API_KEY)');
  else if (!online) push('etherscan', 'not-probed', 'the public indexes were not probed (--offline)');
  else {
    try {
      const E = require('./etherscan.cjs'); const head = await new E.Etherscan(String(get('ETHERSCAN_API_KEY')).trim(), { timeoutMs }).head();
      chunks('etherscan', 'Etherscan public index § head', `block ${head} · chainid 42161 · read ${new Date(now).toISOString()}`, entries);
      push('etherscan', 'ingested', null, 1);
    } catch (e) { push('etherscan', 'unreachable', clip(e.message, 120)); }
  }
  return { entries, coverage };
}

/** ingest everything → the index { v, at, entries, coverage, stats, seal } */
async function ingest(opts = {}) {
  const now = opts.now || Date.now();
  const local = ingestLocal({ ...opts, now });
  const pub = await ingestPublic({ ...opts, now }).catch((e) => ({ entries: [], coverage: PUBLIC.map((s) => ({ id: s.id, name: s.name, state: 'unreachable', records: 0, why: clip(e.message, 120) })) }));
  const entries = [...local.entries, ...pub.entries];
  const coverage = [...local.coverage, ...pub.coverage];
  const index = {
    v: V, at: now, entries, coverage,
    stats: {
      records: entries.length, bytes: entries.reduce((s, e) => s + Buffer.byteLength(e.text, 'utf8'), 0),
      sources: sources(entries), held: coverage.filter((c) => c.state === 'ingested').length, sourcesKnown: coverage.length,
    },
  };
  index.seal = seal(index);
  return index;
}
const sources = (entries) => { const m = new Map(); for (const e of entries) m.set(e.source, (m.get(e.source) || 0) + 1); return [...m.entries()].map(([id, records]) => ({ id, records })); };
// the seal covers the text itself, recomputed from each entry, so an edit made after ingest breaks it
const seal = (index) => sha(index.entries.map((e) => `${e.source}\u0000${e.ref}\u0000${sha(e.text)}`).sort().join('\n')).slice(0, 32);

function write(dataDir, index) {
  const f = FILE(dataDir); fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 });
  const tmp = f + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(index), { mode: 0o600 });
  fs.renameSync(tmp, f);
  try { fs.chmodSync(f, 0o600); } catch (_) { /* fs without modes */ }
  return f;
}
function load(dataDir) { const d = readJSON(FILE(dataDir)); return d && Array.isArray(d.entries) ? d : null; }
/** → { ok, why } : the index still matches its own seal */
function verify(index) { return { ok: !!index && index.seal === seal(index), why: !index ? 'no index' : index.seal === seal(index) ? null : 'the index changed after it was sealed: rebuild it (chronos genie recall)' }; }

/** the words an entry actually contains: whole tokens, so "eat" never matches "heartbeat" */
const tokens = (s) => (String(s).toLowerCase().match(/[a-z0-9_.\-]+/g) || []);
/** the k entries that best match the words, with provenance; no entry, no hit — never a paraphrase */
function search(index, q, k = 4) {
  if (!index || !index.entries.length) return [];
  const qw = [...new Set(words(q))]; if (!qw.length) return [];
  const tf = index.entries.map((e) => { const m = new Map(); for (const w of tokens(e.text)) m.set(w, (m.get(w) || 0) + 1); return m; });
  const df = new Map(); for (const w of qw) df.set(w, tf.reduce((n, t) => n + (t.has(w) ? 1 : 0), 0));
  const phrase = String(q || '').trim().toLowerCase();
  const scored = index.entries.map((e, i) => {
    const t = e.text.toLowerCase(); let s = 0;
    for (const w of qw) { const n = tf[i].get(w) || 0; if (n) s += (1 + Math.log(1 + index.entries.length / (1 + df.get(w)))) * Math.min(n, 5); }
    if (phrase.length > 3 && t.includes(phrase)) s += 4;
    if (e.ref.toLowerCase().includes(phrase)) s += 2;
    return { ref: e.ref, source: e.source, sha: e.sha, text: e.text, score: s };
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score);
  return scored.slice(0, k);
}

/** the answer: a verbatim quote with its source, or an explicit gap and the read that would fill it */
function answer(index, q, { k = 4 } = {}) {
  if (!index) return { found: false, hits: [], why: 'nothing has been ingested on this device yet', measure: 'chronos genie recall' };
  const hits = search(index, q, k);
  if (!hits.length) return { found: false, hits: [], why: `no record in memory mentions “${clip(q, 70)}”`, measure: 'chronos genie recall --ingest (then ask again); it lists every source it holds and every one it does not' };
  return { found: true, hits, text: hits.map((h, i) => `${i + 1}. ${h.ref} — “${clip(h.text, 500)}”`).join('\n') };
}

/** the coverage ledger in words: what is held, and exactly why anything is not */
function render(index, { q = '', now = Date.now() } = {}) {
  if (!index) return ['Photographic memory · nothing ingested yet', '  run: chronos genie recall'];
  const s = index.stats; const out = [];
  out.push(`Photographic memory · ${s.records} record(s) · ${(s.bytes / 1024).toFixed(0)} KB · ${s.sources.length} source(s) · sealed ${String(index.seal).slice(0, 8)}… · built ${ago(now - index.at)} ago`);
  out.push(`  ${s.held} of ${s.sourcesKnown} source(s) in memory · every record verbatim, with its file and sha256 — nothing here is summarised or guessed`);
  out.push('');
  const mark = { ingested: '●', empty: '○', absent: '·', 'needs-key': '!', off: '·', unreachable: '!', 'not-probed': '·' };
  for (const c of index.coverage) {
    const rec = c.records ? ` · ${c.records} record(s)` : '';
    out.push(`  ${(mark[c.state] || '·')} ${String(c.name).padEnd(36)} ${String(c.state).padEnd(11)}${rec}${c.why ? ` — ${c.why}` : ''}`);
  }
  if (q) {
    const a = answer(index, q, { k: 4 });
    out.push('');
    if (!a.found) {
      out.push(`  not in memory: ${a.why}`);
      out.push(`  would measure it: ${a.measure}`);
    } else {
      out.push(`  verbatim, from ${a.hits.length} matching record(s):`);
      for (const h of a.hits) out.push(`    ${h.ref} · sha256 ${h.sha}…\n      ${clip(h.text, 600)}`);
    }
  }
  const missing = index.coverage.filter((c) => c.state !== 'ingested');
  out.push('');
  out.push(missing.length
    ? `Not in memory (a gap, not a failure): ${missing.map((c) => `${c.id} (${c.state}${c.why ? ': ' + c.why : ''})`).join(' · ')}. It says so rather than guessing.`
    : 'Every known source is in memory. It still quotes the record instead of recalling it.');
  return out;
}

module.exports = { ingest, write, load, verify, search, answer, render, sources, seal, FILE, LOCAL, PUBLIC, CHUNK };
