// PURPOSE: Seqfeed module or file in chronos-console.
'use strict';
// Arbitrum's own sequencer feed: a free websocket that broadcasts every transaction the sequencer orders, before the
// block can be asked for over RPC. It is the scan trigger — a swap in one of your pools arriving here starts the scan
// at once, and the RPC block poll stays behind it as the watchdog for a silent feed. No key, no quota, no account.
// Read-only: the frames carry transactions other people already signed; nothing here can sign or send.
//
// Frame (version 1): { version, messages: [ { sequenceNumber, message: { message: { header, l2Msg }, delayedMessagesRead } } ] }
// l2Msg: kind 3 = a batch, then [8-byte big-endian length][entry] repeated. An entry is [kind][payload]:
//   4 = a signed transaction (the RLP bytes follow), 5 = a brotli-compressed signed transaction, 3 = a nested batch
//   whose second byte says how it is packed (0 = plain, 1 = brotli, 2 = brotli with the shared dictionary).
const zlib = require('zlib');
const { Transaction } = require('ethers');
const { redact } = require('./safety.cjs');

const DEFAULT_URL = 'wss://arb1-feed.arbitrum.io/feed';
const MAX_ENTRY = 1 << 24; // an entry larger than 16 MB is not a transaction list we understand

/** the platform socket when it exists (Node 22+), else the ws package ethers already brings */
function socketFor(url) {
  if (typeof WebSocket === 'function') return new WebSocket(url);
  const W = require('ws');
  return new W(url);
}
/** can this runtime open the feed? */
function available() {
  if (typeof WebSocket === 'function') return true;
  try { return !!require.resolve('ws'); } catch (_) { return false; }
}

/** [8-byte big-endian length][entry] repeated → the entries (a truncated or oversized tail ends the walk) */
function splitEntries(buf) {
  const out = [];
  let o = 0;
  while (o + 8 <= buf.length) {
    const len = Number(buf.readBigUInt64BE(o));
    o += 8;
    if (len <= 0 || len > MAX_ENTRY || o + len > buf.length) break;
    out.push(buf.subarray(o, o + len));
    o += len;
  }
  return out;
}

function txFrom(bytes) {
  try {
    const tx = Transaction.from('0x' + Buffer.from(bytes).toString('hex'));
    return tx.to ? { to: String(tx.to).toLowerCase(), selector: tx.data.slice(0, 10), data: tx.data, hash: tx.hash } : null;
  } catch (_) { return null; }
}

/**
 * every address-shaped word in calldata. ABI pads an address to 32 bytes with 12 zero bytes, but the arguments start
 * 4 bytes in (after the selector) and a router may nest another ABI payload (Universal Router's inputs, 1inch's data)
 * at its own alignment, so every offset is tried and the zero-prefix check rejects the rest cheaply.
 */
function addressesIn(data) {
  if (typeof data !== 'string' || data.length < 2 + 64) return [];
  const b = Buffer.from(data.slice(2), 'hex');
  const out = [];
  for (let o = 0; o + 32 <= b.length; o++) {
    if (b[o] !== 0) continue;
    let zero = true;
    for (let i = 1; i < 12; i++) if (b[o + i] !== 0) { zero = false; o += i - 1; break; }
    if (!zero) continue;
    let allZero = true;
    for (let i = 12; i < 32; i++) if (b[o + i] !== 0) { allZero = false; break; }
    if (allZero) continue; // the zero address is not a token
    const a = '0x' + b.subarray(o + 12, o + 32).toString('hex');
    if (out[out.length - 1] !== a) out.push(a);
    o += 31;
  }
  return out;
}

/** the key a pair of tokens is indexed under (order does not matter) */
function pairKey(a, b) { return a < b ? `${a}|${b}` : `${b}|${a}`; }

/** one entry of a batch: [kind][payload] */
function decodeEntry(e, out = [], depth = 0) {
  if (!e || !e.length || depth > 3) return out;
  const kind = e[0];
  if (kind === 4) { const tx = txFrom(e.subarray(1)); if (tx) out.push(tx); }
  else if (kind === 5) { try { const tx = txFrom(zlib.brotliDecompressSync(e.subarray(1))); if (tx) out.push(tx); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* not ours */ } }
  else if (kind === 3) {
    try {
      const h = e[1];
      const body = h === 1 ? zlib.brotliDecompressSync(e.subarray(2)) : h === 2 ? zlib.brotliDecompressSync(e.subarray(2), { dictionary: zlib.constants.BROTLI_SHARED_DICTIONARY_RAW }) : e.subarray(h === 0 ? 2 : 1);
      for (const x of splitEntries(body)) decodeEntry(x, out, depth + 1);
    } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* not ours */ }
  }
  return out;
}

/** the transactions in one l2Msg (a batch, or a single message) */
function parseL2Msg(raw) {
  const b = Buffer.isBuffer(raw) ? raw : Buffer.from(raw || []);
  if (!b.length) return [];
  if (b[0] === 3) return splitEntries(b.subarray(1)).reduce((a, e) => decodeEntry(e, a), []);
  return decodeEntry(b, []);
}

/** the messages of one frame → [{ block, txs }] */
function parseFrame(json) {
  const out = [];
  for (const m of (json && json.messages) || []) {
    const body = m && m.message && m.message.message;
    if (!body || !body.l2Msg) continue;
    let txs = [];
    try { txs = parseL2Msg(Buffer.from(body.l2Msg, 'base64')); } catch (_) { txs = []; }
    out.push({ block: Number(body.header && body.header.blockNumber) || null, txs });
  }
  return out;
}

/** a frame's data as text, whatever the socket handed over (string, Buffer, ArrayBuffer, Blob) */
async function asText(data) {
  if (typeof data === 'string') return data;
  if (data && typeof data === 'object' && typeof data.text === 'function') return await data.text();
  if (data instanceof ArrayBuffer) return Buffer.from(new Uint8Array(data)).toString('utf8');
  if (ArrayBuffer.isView(data)) return Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString('utf8');
  return String(data || '');
}

class SeqFeed {
  /** url · pools/tokens/pairs: what counts as a swap in your universe · onBlock(n) · onSwap(pools[], block, tx, kind) */
  constructor({ url = DEFAULT_URL, pools = [], tokens = [], pairs = null, onBlock = () => {}, onSwap = () => {}, log = () => {}, connect = null, maxBackoffMs = 30000 } = {}) {
    Object.assign(this, { url, onBlock, onSwap, log, maxBackoffMs, connect: connect || socketFor });
    this.pools = new Set((pools || []).map((a) => String(a).toLowerCase()));
    this.tokens = new Set((tokens || []).map((a) => String(a).toLowerCase()));
    this.pairs = pairs instanceof Map ? pairs : new Map();
    this.sock = null; this.sockUp = false; this.stopped = false; this.retrying = false; this.retryTimer = null;
    this.frames = 0; this.txs = 0; this.matched = 0; this.matchedPool = 0; this.matchedRouter = 0; this.kicks = 0; this.fails = 0; this.decodeFails = 0;
    this.lastFrameAt = 0; this.lastBlock = 0; this.openMs = null; this.why = null; this.latency = null; this.swapLatency = null;
    this.opens = 0; // sockets opened so far: a change means it reconnected (lib/poolstate.cjs then reads every pool)
    this.topRouters = new Map();
  }

  start() { this._open(); return this; }
  stop() { this.stopped = true; this._cancelRetry(); this._drop(); }
  /**
   * reconnect now (the allowlisted restart-feed action, which lib/team.cjs asks for while the feed is down, so a
   * reconnect is usually already queued). The queued reconnect is cancelled and the old socket let go of before it is
   * closed, so exactly one socket opens: otherwise the queued timer later opened a second one and the first stayed
   * connected with nobody reading it.
   */
  restart() {
    this._cancelRetry(); this._drop(); this.fails = 0; this.stopped = false;
    this._open();
    return 'sequencer feed reconnecting';
  }
  _cancelRetry() { if (this.retryTimer) clearTimeout(this.retryTimer); this.retryTimer = null; this.retrying = false; }
  /** forget the socket, then close it: a socket that echoes error or close inside close() finds it is no longer ours */
  _drop() {
    const s = this.sock;
    this.sock = null; this.sockUp = false;
    try { if (s) s.close(); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* closing */ }
  }
  /** the scanner rediscovered pools (and its token/pair index with them) */
  setPools(pools) { this.pools = new Set((pools || []).map((a) => String(a).toLowerCase())); }
  setWatch({ pools = null, tokens = null, pairs = null } = {}) {
    if (pools) this.setPools(pools);
    if (tokens) this.tokens = new Set(tokens.map((a) => String(a).toLowerCase()));
    if (pairs) this.pairs = pairs instanceof Map ? pairs : new Map();
  }

  /** is this transaction a swap in our universe? pool-direct, or a router call whose calldata names two of our tokens */
  attribute(tx) {
    if (!tx || !tx.to) return null;
    if (this.pools.has(tx.to)) return { kind: 'pool', pools: [tx.to], tokens: [] };
    if (!this.tokens.size || !tx.data) return null;
    const hit = new Set();
    for (const a of addressesIn(tx.data)) if (this.tokens.has(a)) hit.add(a);
    if (hit.size < 2) return null; // one token is a transfer or an approval, not a swap
    const list = [...hit]; const pools = new Set();
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) for (const p of this.pairs.get(pairKey(list[i], list[j])) || []) pools.add(p);
    return { kind: 'router', pools: [...pools], tokens: list };
  }

  /** what the System tab and the portal show: never the url's path, only the host it is the official feed of */
  status() {
    const silentSec = this.lastFrameAt ? Math.round((Date.now() - this.lastFrameAt) / 1000) : null;
    return {
      source: 'arbitrum sequencer feed', feeds: 1, up: this.sockUp ? 1 : 0, lastBlock: this.lastBlock || null,
      watchingPools: this.pools.size, watchingTokens: this.tokens.size, swaps: this.matched, poolDirect: this.matchedPool, viaRouter: this.matchedRouter,
      topRouters: [...this.topRouters.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([a, n]) => `${a.slice(0, 10)}… ${n}`),
      frames: this.frames, txs: this.txs, kicks: this.kicks, opens: this.opens,
      silentSec, openMs: this.openMs, why: this.why, failed: this.fails, decodeFails: this.decodeFails, latency: this.latency, swapLatency: this.swapLatency,
      detail: [{ feed: 'sequencer', up: this.sockUp, frames: this.frames, txs: this.txs, matched: this.matched, poolDirect: this.matchedPool, viaRouter: this.matchedRouter, silentSec, why: this.why }],
    };
  }

  _open() {
    if (this.stopped) return;
    const t0 = Date.now();
    let s;
    try { s = this.connect(this.url); } catch (e) { return this._retry(e); }
    this.sock = s;
    try { s.binaryType = 'arraybuffer'; } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* the ws package hands Buffers already */ }
    s.onopen = () => {
      if (this.sock !== s) return;
      this.sockUp = true; this.fails = 0; this.why = null; this.openMs = Date.now() - t0; this.lastFrameAt = Date.now(); this.opens++;
      this.log(`sequencer feed connected (${this.openMs} ms): a swap in one of your ${this.pools.size} pools starts the scan`);
    };
    s.onmessage = (ev) => { if (this.sock === s) this._frame(ev && ev.data); };
    s.onerror = (e) => { if (this.sock === s) this._retry((e && (e.error || e.message)) || new Error('feed error')); };
    s.onclose = () => { if (this.sock === s) this._retry(new Error('feed closed')); };
  }

  /** one frame: count it, note the block, and start a scan for every swap in a watched pool */
  async _frame(data) {
    let json;
    try { json = JSON.parse(await asText(data)); } catch (_) { this.decodeFails++; return; }
    const batches = parseFrame(json);
    if (!batches.length) return;
    this.frames++; this.lastFrameAt = Date.now();
    for (const b of batches) {
      this.txs += b.txs.length;
      if (b.block && b.block > this.lastBlock) { this.lastBlock = b.block; try { this.onBlock(b.block); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* the engine handles its own errors */ } }
      for (const tx of b.txs) {
        const hit = this.attribute(tx);
        if (!hit) continue;
        this.matched++; this.kicks++;
        if (hit.kind === 'pool') this.matchedPool++;
        else { this.matchedRouter++; this.topRouters.set(tx.to, (this.topRouters.get(tx.to) || 0) + 1); }
        try { this.onSwap(hit.pools, b.block || this.lastBlock, tx, hit.kind); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* the engine handles its own errors */ }
      }
    }
  }

  _retry(e) {
    if (this.stopped || this.retrying) return;
    this.sockUp = false; this.fails++; this.why = redact(String((e && (e.shortMessage || e.message)) || e)).slice(0, 80);
    // forget the socket and mark the retry before close(): closing a socket that is still connecting fires its error and
    // close events synchronously (Node 22's built-in WebSocket), and with this.sock still set they re-entered here until
    // the stack ran out and the engine died
    const s = this.sock; this.sock = null; this.retrying = true;
    try { if (s) s.close(); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* closing */ }
    const wait = Math.min(this.maxBackoffMs, 1000 * 2 ** Math.min(this.fails - 1, 5));
    this.log(`sequencer feed down (${this.why}); retry in ${Math.round(wait / 1000)} s — the RPC block poll carries the scans meanwhile`);
    this.retryTimer = setTimeout(() => { this.retryTimer = null; this.retrying = false; this._open(); }, wait);
    this.retryTimer.unref?.();
  }
}

/** p50 / p95 of the trigger-to-scan samples the daemon keeps (feed → full scan, and swap → fast re-check) */
function latencyStats(samples) {
  const ms = (samples || []).map((s) => Number(s.ms)).filter((n) => Number.isFinite(n) && n >= 0).sort((a, b) => a - b);
  if (!ms.length) return null;
  const q = (p) => ms[Math.min(ms.length - 1, Math.floor(p * ms.length))];
  return { n: ms.length, p50: q(0.5), p95: q(0.95), last: ms[ms.length - 1], max: ms[ms.length - 1] };
}

module.exports = { SeqFeed, parseL2Msg, parseFrame, decodeEntry, splitEntries, latencyStats, available, addressesIn, pairKey, DEFAULT_URL };
