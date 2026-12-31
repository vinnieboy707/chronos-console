// PURPOSE: Sync module or file in chronos-console.
'use strict';
// Engine -> Supabase sync. One-way, signed, and never in the way of trading: a failure here is logged and
// retried, it can never block a scan or a send. Only real engine records are written (policy P0).
// Auth: every request is signed with THIS DEVICE's Ed25519 key (lib/device.cjs, ~/.chronos/device.key, mode 600) over
// `${ts}.${body}`. Supabase accepts it only while you have the device approved in the portal. There is no shared
// secret to copy anywhere. The address defaults to your project's ingest function; CHRONOS_SYNC_URL overrides it.
const { ADDR_LOWER } = require('./addr.cjs');
const fs = require('fs');
const path = require('path');
const DV = require('./device.cjs');
const { redact } = require('./safety.cjs');

const urlOk = (u) => /^https:\/\/[a-z0-9-]+\.supabase\.co\/functions\/v1\/ingest$/i.test(u || '') || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/.*ingest$/.test(u || '');
const iso = (ms) => new Date(ms).toISOString();
const defaultUrl = () => DV.BASE.replace(/\/release\/?$/, '/ingest');
/** Headers that prove this request comes from this device (approved or not is decided by the server). */
function signedHeaders(body) {
  const k = DV.key(); const ts = String(Date.now());
  return { 'content-type': 'application/json', 'x-device-pub': k.pub, 'x-chronos-ts': ts, 'x-chronos-sig': k.sign(`${ts}.${body}`) };
}

// Row mappers: engine record -> table columns. Anything not measured stays null; nothing is invented.
const MAP = {
  opportunity: (c, block, at) => c.runParams && Number.isFinite(c.netUsd) ? { scanned_at: iso(at), block, route_key: c.routeKey, asset: c.runParams.asset, amount_raw: String(c.runParams.amount), legs: c.runParams.legs || null, gross_usd: c.grossUsd, gas_usd: c.gasUsdAssumed, premium_usd: c.premiumUsd, net_usd: c.netUsd } : null,
  shadow: (s) => s.route && Number.isFinite(s.block) ? { ts: iso(s.at), block: s.block, route_key: s.route, stage: s.stage, win: !!s.win, net_usd: s.netUsd ?? null, profit_usd: s.profitUsd ?? null, gas_usd: s.gasUsd ?? null, failed: s.failed || null, error: s.error || null } : null,
  execution: (x, now, meta = {}) => x.txHash ? { tx_hash: x.txHash, sent_at: meta.at || null, route_key: meta.route || 'unknown', status: x.status || 'success', receipt_block: x.block ?? null, gas_used: null, gas_usd: x.gasUsd ?? null, profit_usd: x.profitUsd ?? null, net_usd: x.netUsd ?? null, tax_reserve_usd: Number.isFinite(x.taxUsd) ? x.taxUsd : null, updated_at: iso(now) } : null,
  // a flash-loan transaction from chronos research (lib/research.cjs analyze rows): chain facts only
  chainTrade: (r) => (/^0x[0-9a-f]{64}$/.test(String(r.tx || '').toLowerCase()) && ADDR_LOWER.test(r.contract || '')) ? {
    tx_hash: r.tx.toLowerCase(), block: r.block, contract: r.contract, sender: r.sender || null, lender: r.source || 'unknown', assets: r.assets || [],
    success: !!r.ok, legs: Math.min(30, r.legs | 0), venues: (r.venues || []).slice(0, 40), gas_used: Number.isFinite(r.gas) ? r.gas : null,
    gas_price_gwei: Number.isFinite(r.gasPriceGwei) ? r.gasPriceGwei : null, gas_usd: Number.isFinite(r.gasUsd) ? r.gasUsd : null,
    kept_usd: Number.isFinite(r.keptUsd) ? r.keptUsd : null, net_usd: Number.isFinite(r.keptUsd) && Number.isFinite(r.gasUsd) ? r.keptUsd - r.gasUsd : null, priced: r.keptUsd !== null && r.keptUsd !== undefined,
  } : null,
  // only values a second source confirmed are ever sent
  balances: (b, block, at) => {
    const out = [];
    for (const r of b.rows || []) {
      if (r.eth && r.eth.verified) out.push({ label: r.label, token: 'ETH', address: r.address, amount: String(r.eth.amount), verified: true, block, ts: iso(at) });
      for (const t of r.tokens || []) if (t.verified) out.push({ label: r.label, token: t.symbol, address: r.address, amount: String(t.amount), verified: true, block, ts: iso(at) });
    }
    return out;
  },
};

// Batching (2.9.x): the engine called flush() every pass (~0.5 s), so most rows left as single-row Edge Function
// invocations (up to ~1,830 an hour with the price-move relay, A-polling-inventory S2-S4). Rows now wait for a window
// (windowMs; the daemon passes CHRONOS_SYNC_BATCH_SEC, default 10 s, a judgment value) and leave as ONE request: every
// table's rows in one body { batch: [{ table, rows }, ...], batch_id }, tables in the order they were first queued and
// rows in the order they were queued. An ingest function that predates batches answers 400 "unknown table" with no
// segment number: the engine then sends one request per table for the rest of the run (still one window).
// A batch, once built, is held until it is delivered or refused: a retry sends the same body with the same batch_id,
// so the server applies a redelivered batch once (server/migrations/2026-12-14-supabase-triggers.sql). A retryable
// failure waits a capped exponential backoff with jitter (lib/backoff.cjs, CHRONOS_SYNC_BACKOFF_SEC doubling to
// CHRONOS_SYNC_BACKOFF_MAX_SEC); a forced flush (stop, restart, the flush-sync action) passes a later clock and goes now.
const BATCH_SEC = 10;
const ROWS_PER_TABLE = 200, ROWS_PER_TABLE_CAP = { pool_moves: 20 }, ROWS_PER_BATCH = 1000, BYTES_PER_BATCH = 800000;
/** the batch window in ms from the settings (seconds), else the default; 0 turns batching off (every pass, one request per table, as before) */
function batchMs(get) {
  let v; try { v = get('CHRONOS_SYNC_BATCH_SEC'); } catch (_) { v = undefined; }
  const n = Number(v);
  return (v === undefined || v === null || v === '' || !Number.isFinite(n) || n < 0 ? BATCH_SEC : Math.min(n, 300)) * 1000;
}

function createSync({ url, dataDir, fetchImpl = globalThis.fetch, log = () => {}, maxQueue = 3000, windowMs = 0, backoff = null } = {}) {
  url = url || defaultUrl();
  const off = (why) => ({ enabled: false, why, enqueue() {}, flush: async () => ({ sent: 0 }), pending: () => 0, call: async () => { throw new Error(why); } });
  if (!urlOk(url)) return off('CHRONOS_SYNC_URL must be your Supabase function URL (https://<ref>.supabase.co/functions/v1/ingest)');
  // records queue in memory; a device that is not enrolled or approved yet is retried with backoff
  const q = new Map(); // table -> rows
  const bo = backoff || new (require('./backoff.cjs').Backoff)({ baseMs: 5000, maxMs: 300000 });
  let failures = 0, nextTry = 0, nextWindow = 0, lastOk = null, lastErr = null, total = 0, requests = 0, batches = 0;
  let held = null; // the batch being delivered: { id, segments: [{ table, rows, key }] }
  let multi = windowMs > 0; // false once the ingest function has said it does not take batches (and with batching off)
  const heldRows = () => (held ? held.segments.reduce((n, g) => n + g.rows.length, 0) : 0);
  const pending = () => [...q.values()].reduce((n, r) => n + r.length, 0) + heldRows();
  function enqueue(table, row) {
    if (!row) return;
    const rows = q.get(table) || []; rows.push(row); q.set(table, rows);
    while (pending() > maxQueue) { const t = [...q.keys()].find((k) => q.get(k).length); if (t === undefined) break; q.get(t).shift(); } // drop oldest queued (never the held batch), bounded memory
  }
  async function post(payload) {
    if (!fs.existsSync(DV.KEYFILE)) throw new Error('this device is not enrolled yet: chronos device');
    const body = JSON.stringify(payload);
    const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), 10000);
    requests++;
    try {
      const r = await fetchImpl(url, { method: 'POST', headers: signedHeaders(body), body, signal: ac.signal });
      if (!r.ok) { let j = {}; try { j = (await r.json()) || {}; } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* no body */ } const e = new Error(`HTTP ${r.status} ${j.error || ''}`.trim()); e.body = j; throw e; }
    } finally { clearTimeout(timer); }
  }
  // the database refusing rows (400/409/422) is permanent: retrying the same rows can never succeed and would hold up
  // everything queued behind them. Such a batch is split until the refused rows are found; those are set aside in
  // data/sync-rejected.jsonl (and counted in status), the rest is sent. Network errors and 5xx are retried with backoff.
  const permanent = (e) => /^HTTP (400|409|422)\b/.test(e.message || '');
  let rejected = 0;
  function setAside(table, rows, why) {
    rejected += rows.length;
    try { if (dataDir) { fs.mkdirSync(dataDir, { recursive: true }); fs.appendFileSync(path.join(dataDir, 'sync-rejected.jsonl'), rows.map((r) => JSON.stringify({ at: new Date().toISOString(), table, why, row: r })).join('\n') + '\n', { mode: 0o600 }); } } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* best effort */ }
    log(`sync: ${rows.length} ${table} row(s) refused by the database and set aside (${why})`);
  }
  async function sendRows(table, rows, key) { // → number sent; throws only on a retryable failure
    try { await post({ table, rows, batch_id: key }); return rows.length; }
    catch (e) {
      if (!permanent(e)) throw e;
      if (rows.length === 1) { setAside(table, rows, redact(e.message)); return 0; }
      const mid = Math.ceil(rows.length / 2);
      return (await sendRows(table, rows.slice(0, mid), key + 'a')) + (await sendRows(table, rows.slice(mid), key + 'b'));
    }
  }
  /** take the next batch off the queue: every table, oldest table first, within the row and byte limits */
  function take() {
    const id = require('crypto').randomBytes(12).toString('hex');
    const segments = []; let rows = 0, bytes = 0;
    for (const [table, all] of [...q.entries()]) {
      if (!all.length) { q.delete(table); continue; }
      if (rows >= ROWS_PER_BATCH || bytes >= BYTES_PER_BATCH) break;
      let n = Math.min(all.length, ROWS_PER_TABLE_CAP[table] || ROWS_PER_TABLE, ROWS_PER_BATCH - rows);
      let part = all.slice(0, n); let size = JSON.stringify(part).length;
      while (n > 1 && bytes + size > BYTES_PER_BATCH) { n = Math.ceil(n / 2); part = all.slice(0, n); size = JSON.stringify(part).length; }
      all.splice(0, n); if (!all.length) q.delete(table);
      segments.push({ table, rows: part, key: `${id}.${segments.length}` }); rows += n; bytes += size;
    }
    return segments.length ? { id, segments } : null;
  }
  /** deliver the held batch: one request when the function takes batches, else one per table; → rows sent */
  async function deliver() {
    let sent = 0;
    if (multi && held.segments.length > 1) {
      try {
        await post({ batch: held.segments.map((g) => ({ table: g.table, rows: g.rows })), batch_id: held.id });
        sent = heldRows(); held.segments = []; batches++; return sent;
      } catch (e) {
        if (!permanent(e)) throw e;
        const b = e.body || {};
        if (!Number.isInteger(b.segment) && !Number.isInteger(b.done)) { multi = false; log('sync: the ingest function does not take batches yet: one request per table until it is deployed'); }
        else if (Number.isInteger(b.done) && b.done > 0) { const ok = held.segments.splice(0, Math.min(b.done, held.segments.length)); sent += ok.reduce((n, g) => n + g.rows.length, 0); }
        // the rest goes table by table, where refused rows are found and set aside
      }
    }
    while (held.segments.length) {
      const g = held.segments[0];
      sent += await sendRows(g.table, g.rows, g.key);
      held.segments.shift();
    }
    return sent;
  }
  async function flush(now = Date.now()) {
    if (now < nextTry || now < nextWindow || !pending()) return { sent: 0 };
    nextWindow = now + windowMs;
    let sent = 0;
    while (held || pending()) {
      if (!held) held = take();
      if (!held) break;
      try { const n = await deliver(); sent += n; total += n; held = null; failures = 0; bo.reset(); lastOk = now; lastErr = null; }
      catch (e) {
        failures++; lastErr = redact(e.message || String(e)); nextTry = now + bo.next();
        log('sync failed (' + failures + '): ' + lastErr); return { sent, error: lastErr };
      }
    }
    return { sent };
  }
  // signed call to a sibling function (…/functions/v1/<name>); returns its JSON or throws
  async function call(name, payload) {
    if (!/^[a-z]+$/.test(name)) throw new Error('bad function name');
    if (!fs.existsSync(DV.KEYFILE)) throw new Error('this device is not enrolled yet: chronos device');
    const body = JSON.stringify(payload);
    const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), 10000);
    try {
      const r = await fetchImpl(url.replace(/ingest$/, name), { method: 'POST', headers: signedHeaders(body), body, signal: ac.signal });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(`HTTP ${r.status} ${j.error || ''}`.trim());
      return j;
    } finally { clearTimeout(timer); }
  }
  return { enabled: true, enqueue, flush, pending, call, status: () => ({ pending: pending(), total, lastOk, lastErr, failures, rejected, requests, batches, batching: multi, windowSec: windowMs / 1000 }) };
}
module.exports = { createSync, signedHeaders, defaultUrl, MAP, batchMs, BATCH_SEC, ROWS_PER_TABLE_CAP };
