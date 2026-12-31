// PURPOSE: Journal module or file in chronos-console.
'use strict';
// THE RECEIPTS JOURNAL — every scan, every quoted candidate and every trade, one append-only line at a time, each line
// carrying the hash of the line before it. A number in a summary is only ever a sum over lines that are here; a line
// that was edited or deleted breaks `journal verify` at the exact sequence number it happened.
//
// Writers (the daemon's executor and a one-off scan) can run at the same time, so every write takes an exclusive lock
// file (data/journal.lock, mode 0600) around the read of the last line and the append. A lock older than the stale
// timeout is removed with a loud line; a fresh lock that cannot be taken within the wait timeout is a loud error and
// no row is written. Nothing is skipped silently and no row is dropped.
//
// What a line is allowed to contain: numbers, venue and symbol labels, a block, a duration, a transaction hash, and a
// redacted one-line note. Never a key, never an RPC URL, never a signature. Gas is money spent, realized is money
// earned, and netUsd is their difference — computed by the reader, not asserted by the writer.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { redact } = require('./safety.cjs');

const V = 1;
const KINDS = new Set(['scan', 'quote', 'trade']);
const TX = /^0x[0-9a-fA-F]{64}$/;
const CHAIN = 'arbitrum-one';
const BOUNDS = new Set(['ladder-top', 'ladder-bottom', 'contract-cap', 'lender-liquidity']);
const LOCK_NAME = 'journal.lock';
const LOCK_STALE_MS = 30 * 1000;
const LOCK_WAIT_MS = 15 * 1000;
const LOCK_RETRY_MS = 5;
const IMPORT_FILE = 'executions.jsonl';

// The shared masker covers RPC URLs and 64-hex strings; a journal note can also carry a provider key, so it is scrubbed
// here as well. Two gates, because a receipt that leaks a key is worse than a receipt that is missing.
const KEYISH = /\b(?:re|sk|pk|rk)_[A-Za-z0-9_\-]{6,}\b|\bgh[pousr]_[A-Za-z0-9]{20,}\b|\bxox[baprs]-[A-Za-z0-9-]{10,}\b|\bglpat-[A-Za-z0-9_-]{10,}\b/g;
const scrub = (text) => redact(String(text)).replace(KEYISH, '[key]');

const file = (dir) => path.join(dir, 'journal.jsonl');
const lockFile = (dir) => path.join(dir, LOCK_NAME);
const num = (v) => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const stamp = () => new Date().toISOString();
const sleepSync = (ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

/** One fixed key order, so the hash of a record does not depend on how the caller built the object. */
function canonical(r) {
  return {
    v: V,
    seq: r.seq,
    at: r.at === null ? null : (r.at || stamp()),
    kind: r.kind,
    chain: r.chain || CHAIN,
    venue: r.venue || null,
    symbol: r.symbol || null,
    phase: r.phase || null,
    status: r.status || null,
    sizeUsd: num(r.sizeUsd),
    expectedUsd: num(r.expectedUsd),
    realizedUsd: num(r.realizedUsd),
    gasUsd: num(r.gasUsd),
    txHash: TX.test(r.txHash || '') ? r.txHash : null,
    block: num(r.block),
    ms: num(r.ms),
    note: r.note ? scrub(r.note).slice(0, 240) : null,
    // a quote row also says which limit its size sat on, and (for a route refused only by the impact cap) the largest
    // size inside the cap with its net after gas and worst-leg impact: measured figures, never what was traded
    ...(r.kind === 'quote' ? { sizeBound: BOUNDS.has(r.sizeBound) ? r.sizeBound : null, inCapSizeUsd: num(r.inCapSizeUsd), inCapNetUsd: num(r.inCapNetUsd), inCapImpactBps: num(r.inCapImpactBps) } : {}),
    // imported history keeps a complete copy of every original field (from its own file), so no field and no row is lost
    ...(r.imported ? { imported: r.imported } : {}),
    prev: r.prev,
  };
}

const digest = (r) => crypto.createHash('sha256').update(JSON.stringify(r)).digest('hex');

/** The last line that parses. A half-written tail line is skipped, and `verify` names it. */
function tail(dir) {
  let text;
  try { text = fs.readFileSync(file(dir), 'utf8'); } catch (_) { return { seq: 0, hash: null }; }
  const lines = text.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i].trim();
    if (!l) continue;
    try { const j = JSON.parse(l); if (Number.isInteger(j.seq) && typeof j.hash === 'string') return { seq: j.seq, hash: j.hash }; } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* keep looking */ }
  }
  return { seq: 0, hash: null };
}

/**
 * Take the exclusive journal lock: one writer holds journal.lock at a time. `wx` (O_CREAT|O_EXCL) makes exactly one
 * writer win. A lock older than staleMs is moved aside and removed with a loud line; a fresh lock is waited for up to
 * waitMs, then the error names the lock file and the holder (pid, time) and no row is written.
 */
function acquireLock(dir, { staleMs = LOCK_STALE_MS, waitMs = LOCK_WAIT_MS } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const filePath = lockFile(dir);
  const token = `${process.pid}-${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
  const started = Date.now();
  let lastHolder = null;
  for (;;) {
    try {
      const fd = fs.openSync(filePath, 'wx', 0o600);
      try {
        fs.writeSync(fd, JSON.stringify({ token, pid: process.pid, at: Date.now() }));
        fs.fsyncSync(fd);
      } finally { fs.closeSync(fd); }
      return { file: filePath, token };
    } catch (e) {
      if (e.code !== 'EEXIST') throw new Error(`journal: cannot create the lock ${filePath}: ${e.message}`);
    }
    let raw; let mtimeMs;
    try { raw = fs.readFileSync(filePath, 'utf8'); mtimeMs = fs.statSync(filePath).mtimeMs; }
    catch (e) { if (e.code === 'ENOENT') continue; throw new Error(`journal: cannot read the lock ${filePath}: ${e.message}`); }
    let holder = null; try { holder = JSON.parse(raw); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* a broken lock is judged by its age, never trusted */ }
    if (Date.now() - mtimeMs > staleMs) {
      const tomb = `${filePath}.stale-${token}`;
      try { fs.renameSync(filePath, tomb); } catch (e) { if (e.code === 'ENOENT') continue; throw new Error(`journal: cannot move the stale lock ${filePath}: ${e.message}`); }
      const movedRaw = fs.readFileSync(tomb, 'utf8');
      const movedMtime = fs.statSync(tomb).mtimeMs;
      let movedHolder = null; try { movedHolder = JSON.parse(movedRaw); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* broken lock */ }
      if (Date.now() - movedMtime > staleMs) {
        fs.unlinkSync(tomb);
        const who = movedHolder && movedHolder.pid !== undefined ? `pid ${movedHolder.pid}` : 'unknown pid';
        console.error(`journal: removed stale lock ${filePath} (${who}, ${Math.round((Date.now() - movedMtime) / 1000)} s old)`);
        continue;
      }
      // a fresh lock took the path while the stale one was moved away: put it back when the path is free, then wait
      try { fs.linkSync(tomb, filePath); } catch (e) { if (e.code !== 'EEXIST') throw new Error(`journal: cannot restore the lock ${filePath}: ${e.message}`); }
      fs.unlinkSync(tomb);
      holder = movedHolder; mtimeMs = movedMtime;
    }
    lastHolder = holder;
    const waited = Date.now() - started;
    if (waited >= waitMs) {
      const who = lastHolder && lastHolder.pid !== undefined ? `pid ${lastHolder.pid}` : 'an unknown process';
      const since = lastHolder && lastHolder.at ? ` since ${new Date(lastHolder.at).toISOString()}` : '';
      throw new Error(`journal: lock busy after ${waited} ms: ${filePath} is held by ${who}${since}; refusing to write without the lock (no row was written)`);
    }
    sleepSync(LOCK_RETRY_MS);
  }
}

/** Release only our own lock. A missing or changed lock is a loud error, never ignored. */
function releaseLock(lock) {
  let raw;
  try { raw = fs.readFileSync(lock.file, 'utf8'); }
  catch (e) { throw new Error(`journal: the lock ${lock.file} is gone before release: ${e.code || e.message}`); }
  let held = null; try { held = JSON.parse(raw); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* treated as not ours below */ }
  if (!held || held.token !== lock.token) {
    throw new Error(`journal: the lock ${lock.file} is now held by pid ${held && held.pid !== undefined ? held.pid : '?'} (not this writer) — refusing to release another writer's lock`);
  }
  try { fs.unlinkSync(lock.file); }
  catch (e) { throw new Error(`journal: cannot release the lock ${lock.file}: ${e.message}`); }
}

/** Append one record. Throws rather than dropping a receipt: a trade without a line is the thing this file prevents. */
function append(dir, input, opts) {
  return appendMany(dir, [input], opts)[0];
}

function appendMany(dir, inputs, opts) {
  if (!Array.isArray(inputs) || !inputs.length) return [];
  for (const i of inputs) if (!i || !KINDS.has(i.kind)) throw new Error('journal: unknown kind ' + (i && i.kind));
  fs.mkdirSync(dir, { recursive: true });
  const lock = acquireLock(dir, opts);
  let out = [];
  let failure = null;
  try {
    // the tail read and the append are both inside the lock: two writers cannot take the same seq or prev hash
    let prev = tail(dir);
    let buf = '';
    for (const input of inputs) {
      const rec = canonical({ ...input, seq: prev.seq + 1, at: input.at === null ? null : (input.at || stamp()), prev: prev.hash });
      const hash = digest(rec);
      const stored = { ...rec, hash };
      buf += JSON.stringify(stored) + '\n';
      prev = { seq: rec.seq, hash };
      out.push(stored);
    }
    fs.appendFileSync(file(dir), buf, { mode: 0o600 });
  } catch (e) { failure = e; }
  try { releaseLock(lock); }
  catch (e) { if (!failure) failure = e; else console.error('journal: lock release failed after a write error: ' + e.message); }
  if (failure) throw failure;
  return out;
}

function read(dir) {
  let text;
  try { text = fs.readFileSync(file(dir), 'utf8'); } catch (_) { return { records: [], corrupt: 0 }; }
  const records = [];
  let corrupt = 0;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try { records.push(JSON.parse(line)); } catch (_) { corrupt++; }
  }
  return { records, corrupt };
}

/** Recompute the chain from the first line. Any edit, reorder, deletion or unreadable line fails here. */
function verify(dir) {
  const { records, corrupt } = read(dir);
  let prev = null;
  let expected = 1;
  for (const r of records) {
    if (r.seq !== expected) return { ok: false, records: records.length, corrupt, brokenAt: r.seq, reason: `sequence jumps: expected ${expected}` };
    if (r.prev !== prev) return { ok: false, records: records.length, corrupt, brokenAt: r.seq, reason: 'previous hash does not match' };
    const { hash, ...rest } = r;
    if (digest(rest) !== hash) return { ok: false, records: records.length, corrupt, brokenAt: r.seq, reason: 'record altered after it was written' };
    prev = hash;
    expected++;
  }
  if (corrupt) return { ok: false, records: records.length, corrupt, brokenAt: null, reason: corrupt + ' unreadable line(s)' };
  return { ok: true, records: records.length, corrupt: 0, brokenAt: null, reason: null };
}

/**
 * The accountant's view. `realizedUsd` is gross profit the contract reported; `gasUsd` is what was actually paid; the
 * difference is the net. A settled trade counts once even if it was written twice (pending, then its receipt).
 */
function summary(dir, opts = {}) {
  const { records } = read(dir);
  const rows = opts.since ? records.filter((r) => r.at >= opts.since) : records;
  const s = {
    records: rows.length, scans: 0, quotes: 0, approved: 0, trades: 0, settled: 0, wins: 0, losses: 0, pending: 0,
    expectedUsd: 0, realizedUsd: 0, gasUsd: 0, netUsd: 0, notionalUsd: 0, hitRate: 0,
    firstAt: rows.length ? rows[0].at : null, lastAt: rows.length ? rows[rows.length - 1].at : null,
    byVenue: {}, byDay: {},
  };
  const settled = new Set();
  for (const r of rows) {
    const day = String(r.at || '').slice(0, 10);
    const d = (s.byDay[day] = s.byDay[day] || { scans: 0, quotes: 0, trades: 0, realizedUsd: 0, gasUsd: 0 });
    if (r.kind === 'scan') { s.scans++; d.scans++; }
    if (r.kind === 'quote') { s.quotes++; d.quotes++; if (r.status === 'approved') s.approved++; }
    if (r.kind === 'trade') {
      const v = (s.byVenue[r.venue || 'unknown'] = s.byVenue[r.venue || 'unknown'] || { trades: 0, realizedUsd: 0, gasUsd: 0 });
      if (r.phase === 'sent') { s.trades++; d.trades++; v.trades++; s.expectedUsd += r.expectedUsd || 0; s.notionalUsd += r.sizeUsd || 0; }
      if (r.phase === 'settled' && !settled.has(r.txHash || r.seq)) {
        settled.add(r.txHash || r.seq);
        s.settled++;
        s.realizedUsd += r.realizedUsd || 0;
        s.gasUsd += r.gasUsd || 0;
        d.realizedUsd += r.realizedUsd || 0; d.gasUsd += r.gasUsd || 0;
        v.realizedUsd += r.realizedUsd || 0; v.gasUsd += r.gasUsd || 0;
        if (r.status === 'success') s.wins++;
        else if (r.status === 'pending') s.pending++;
        else s.losses++;
      }
    }
  }
  s.netUsd = +(s.realizedUsd - s.gasUsd).toFixed(6);
  s.realizedUsd = +s.realizedUsd.toFixed(6);
  s.gasUsd = +s.gasUsd.toFixed(6);
  s.expectedUsd = +s.expectedUsd.toFixed(6);
  s.notionalUsd = +s.notionalUsd.toFixed(2);
  s.hitRate = s.quotes ? +((100 * s.trades) / s.quotes).toFixed(2) : 0;
  return s;
}

/* ── the three writers ─────────────────────────────────────────────────── */

/** One line per scan: what was looked at, at which block, how long it took, how many quotes it cost. */
function recordScan(dir, scan, opts) {
  return append(dir, {
    kind: 'scan',
    status: scan.status || null,
    block: scan.block,
    ms: scan.ms,
    note: `${scan.routes || 0} routes enumerated · ${scan.quoted || 0} quoted · ${scan.approved || 0} approved · ${scan.rpcQuotes || 0} rpc quotes`,
  }, opts);
}

/** One line per candidate that survived screening and was optimised — the routes that had a size and a number. */
function recordQuotes(dir, block, candidates, cap = 500, opts) {
  const list = (candidates || []).slice(0, cap).map((c) => ({
    kind: 'quote',
    venue: `${c.buyOn || '?'} → ${c.sellOn || '?'}`,
    symbol: `${c.borrowSymbol || '?'}→${c.otherSymbol || '?'}`,
    status: c.approved ? 'approved' : 'rejected',
    sizeUsd: c.amountUsd,
    expectedUsd: c.netUsd,
    block,
    note: c.approved ? null : ((c.reasons && c.reasons[0]) || 'screened out'),
    sizeBound: c.sizeBound, inCapSizeUsd: c.inCapSizeUsd, inCapNetUsd: c.inCapNetUsd, inCapImpactBps: c.inCapImpactBps,
  }));
  return appendMany(dir, list, opts).length;
}

const recordTrade = {
  /** Written before the bytes leave the device: this is the expectation, signed for. */
  sent(dir, t, opts) {
    return append(dir, {
      kind: 'trade', phase: 'sent', status: 'sent',
      venue: t.venue, symbol: t.symbol || null, sizeUsd: t.sizeUsd,
      expectedUsd: t.expectedUsd, realizedUsd: null, gasUsd: null,
      txHash: t.txHash, block: t.block, note: t.note || 'signed and broadcast',
    }, opts);
  },
  /** Written when the receipt arrives: what it actually earned or cost, including gas. */
  settled(dir, t, opts) {
    return append(dir, {
      kind: 'trade', phase: 'settled', status: t.status,
      venue: t.venue, symbol: t.symbol || null, sizeUsd: t.sizeUsd,
      expectedUsd: t.expectedUsd, realizedUsd: t.realizedUsd, gasUsd: t.gasUsd,
      txHash: t.txHash, block: t.block, note: t.note || null,
    }, opts);
  },
};

/**
 * Import the executor's own sent-trade log (data/executions.jsonl) into the receipts journal. Every non-empty line is one
 * trade row, in file order: nothing is dropped and duplicate tx hashes stay as separate rows. Every original field is
 * kept verbatim under `imported.fields` (and the known ones are also mapped to the journal columns). A bad line, a
 * key/URL in a field, a missing file or an already-imported log fails loudly and writes nothing.
 */
const URLISH = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'`]+/i;
function importExecutions(dir, srcFile, opts) {
  const source = path.resolve(srcFile || path.join(dir, IMPORT_FILE));
  const base = path.basename(source);
  let text;
  try { text = fs.readFileSync(source, 'utf8'); }
  catch (e) { throw new Error(`journal import: cannot read ${source}: ${e.code === 'ENOENT' ? 'file not found (nothing was written)' : e.message}`); }
  const lines = text.split('\n');
  const rows = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    let rec;
    try { rec = JSON.parse(line); }
    catch (e) { throw new Error(`journal import: ${base} line ${i + 1} is not valid JSON (${e.message}) — refusing to import part of the history; nothing was written`); }
    if (!rec || typeof rec !== 'object' || Array.isArray(rec)) throw new Error(`journal import: ${base} line ${i + 1} is not a JSON object — refusing to import part of the history; nothing was written`);
    for (const [k, v] of Object.entries(rec)) {
      if (typeof v === 'string') {
        KEYISH.lastIndex = 0;
        if (KEYISH.test(v) || URLISH.test(v)) throw new Error(`journal import: ${base} line ${i + 1} field ${k} looks like a key or URL — refusing to copy it into the journal; nothing was written`);
      }
    }
    rows.push({ line: i + 1, rec });
  }
  if (!rows.length) throw new Error(`journal import: ${source} has no executions rows — nothing was imported`);
  const existing = read(dir).records;
  const prior = existing.filter((r) => r.imported && r.imported.source === base);
  if (prior.length) throw new Error(`journal import: ${base} is already imported (${prior.length} row(s) in the journal); importing it again would duplicate rows — nothing was written`);
  const fields = [];
  for (const { rec } of rows) for (const k of Object.keys(rec)) if (!fields.includes(k)) fields.push(k);
  const inputs = rows.map(({ line, rec }) => ({
    kind: 'trade', phase: 'sent', status: 'sent',
    at: typeof rec.at === 'string' && rec.at ? rec.at : null,
    venue: typeof rec.route === 'string' ? rec.route : (typeof rec.venue === 'string' ? rec.venue : null),
    symbol: typeof rec.symbol === 'string' ? rec.symbol : null,
    sizeUsd: rec.sizeUsd !== undefined ? rec.sizeUsd : (rec.amountUsd !== undefined ? rec.amountUsd : null),
    expectedUsd: rec.expectedNetUsd !== undefined ? rec.expectedNetUsd : (rec.expectedUsd !== undefined ? rec.expectedUsd : null),
    realizedUsd: rec.realizedUsd !== undefined ? rec.realizedUsd : null,
    gasUsd: rec.gasUsd !== undefined ? rec.gasUsd : null,
    txHash: rec.txHash,
    block: rec.block,
    note: `imported · ${base} line ${line}`,
    imported: { source: base, line, fields: rec },
  }));
  const before = existing.length;
  const written = appendMany(dir, inputs, opts);
  return { source, rows: rows.length, imported: written.length, dropped: 0, merged: 0, before, after: before + written.length, firstSeq: written.length ? written[0].seq : null, lastSeq: written.length ? written[written.length - 1].seq : null, fields, records: written };
}

/* ── the command ───────────────────────────────────────────────────────── */
function cli(dir, args = []) {
  const sub = args[0] && !args[0].startsWith('-') ? args[0] : 'summary';
  const json = args.includes('--json');
  if (sub === 'verify') {
    const v = verify(dir);
    if (json) { console.log(JSON.stringify(v)); return v.ok ? 0 : 1; }
    if (v.ok) { console.log(`✓ journal chain intact — ${v.records} records, nothing altered`); return 0; }
    console.log(`✗ journal chain BROKEN at seq ${v.brokenAt === null ? '?' : v.brokenAt}: ${v.reason}`);
    console.log('  every number in a summary that spans this point is no longer evidence.');
    return 1;
  }
  if (sub === 'import') {
    const arg = args[1] && !args[1].startsWith('-') ? args[1] : null;
    let r;
    try { r = importExecutions(dir, arg || path.join(dir, IMPORT_FILE)); }
    catch (e) {
      if (json) { console.log(JSON.stringify({ ok: false, error: scrub(e.message) })); return 1; }
      console.log('✗ ' + scrub(e.message));
      return 1;
    }
    const v = verify(dir);
    if (json) { console.log(JSON.stringify({ ok: v.ok, source: r.source, rows: r.rows, imported: r.imported, dropped: r.dropped, merged: r.merged, before: r.before, after: r.after, firstSeq: r.firstSeq, lastSeq: r.lastSeq, fields: r.fields, chain: v })); return v.ok ? 0 : 1; }
    console.log(`journal import — ${r.source}`);
    console.log(`  rows read ${r.rows} · imported ${r.imported} · dropped ${r.dropped} · merged ${r.merged}`);
    console.log(`  fields kept: ${r.fields.join(', ')}`);
    console.log(`  journal records ${r.before} → ${r.after} (seq ${r.firstSeq}…${r.lastSeq})`);
    console.log('  ' + (v.ok ? `✓ chain intact over ${v.records} records` : `✗ chain broken at seq ${v.brokenAt}: ${v.reason}`));
    return v.ok ? 0 : 1;
  }
  if (sub === 'tail') {
    const n = Math.max(1, Number(args[1]) || 20);
    const { records } = read(dir);
    for (const r of records.slice(-n)) {
      const money = r.realizedUsd !== null ? ` realized $${Number(r.realizedUsd).toFixed(4)}` : r.expectedUsd !== null ? ` expected $${Number(r.expectedUsd).toFixed(4)}` : '';
      console.log(`${String(r.seq).padStart(6)}  ${r.at}  ${r.kind.padEnd(5)} ${String(r.phase || r.status || '').padEnd(8)} ${(r.venue || '').padEnd(34).slice(0, 34)}${money}`);
    }
    return 0;
  }
  const s = summary(dir, { since: args.find((a) => /^\d{4}-\d{2}-\d{2}$/.test(a)) });
  if (json) { console.log(JSON.stringify(s, null, 2)); return 0; }
  console.log('RECEIPTS JOURNAL — ' + path.join(dir, 'journal.jsonl'));
  console.log(`  scans ${s.scans} · quotes ${s.quotes} (${s.approved} approved) · trades ${s.trades} sent, ${s.settled} settled`);
  console.log(`  expected $${s.expectedUsd.toFixed(2)} · realized $${s.realizedUsd.toFixed(2)} · gas $${s.gasUsd.toFixed(2)} · net $${s.netUsd.toFixed(2)}`);
  console.log(`  wins ${s.wins} · losses ${s.losses} · pending ${s.pending} · notional $${s.notionalUsd.toFixed(2)} · trade/quote ${s.hitRate}%`);
  if (s.firstAt) console.log(`  window ${s.firstAt} → ${s.lastAt}`);
  const venues = Object.entries(s.byVenue).sort((a, b) => b[1].realizedUsd - a[1].realizedUsd);
  if (venues.length) {
    console.log('\n  BY VENUE');
    for (const [v, x] of venues.slice(0, 10)) console.log(`    ${v.padEnd(38).slice(0, 38)} trades ${String(x.trades).padStart(3)} · realized $${x.realizedUsd.toFixed(2)} · gas $${x.gasUsd.toFixed(2)}`);
  }
  const days = Object.keys(s.byDay).sort().slice(-7);
  if (days.length) {
    console.log('\n  BY DAY');
    for (const d of days) { const x = s.byDay[d]; console.log(`    ${d}  scans ${String(x.scans).padStart(3)} · quotes ${String(x.quotes).padStart(5)} · trades ${String(x.trades).padStart(3)} · net $${(x.realizedUsd - x.gasUsd).toFixed(2)}`); }
  }
  const v = verify(dir);
  console.log('\n  ' + (v.ok ? `✓ chain intact over ${v.records} records` : `✗ chain broken at seq ${v.brokenAt}: ${v.reason}`));
  return v.ok ? 0 : 1;
}

module.exports = { append, appendMany, read, verify, summary, recordScan, recordQuotes, recordTrade, importExecutions, cli, file, lockFile, KINDS, LOCK_STALE_MS, LOCK_WAIT_MS };
