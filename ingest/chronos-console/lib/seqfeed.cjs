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
    return tx.to ? { to: String(tx.to).toLowerCase(), selector: tx.data.slice(0, 10), hash: tx.hash } : null;
  } catch (_) { return null; }
}

/** one entry of a batch: [kind][payload] */
function decodeEntry(e, out = [], depth = 0) {
  if (!e || !e.length || depth > 3) return out;
  const kind = e[0];
  if (kind === 4) { const tx = txFrom(e.subarray(1)); if (tx) out.push(tx); }
  else if (kind === 5) { try { const tx = txFrom(zlib.brotliDecompressSync(e.subarray(1))); if (tx) out.push(tx); } catch (_) { /* not ours */ } }
  else if (kind === 3) {
    try {
      const h = e[1];
      const body = h === 1 ? zlib.brotliDecompressSync(e.subarray(2)) : h === 2 ? zlib.brotliDecompressSync(e.subarray(2), { dictionary: zlib.constants.BROTLI_SHARED_DICTIONARY_RAW }) : e.subarray(h === 0 ? 2 : 1);
      for (const x of splitEntries(body)) decodeEntry(x, out, depth + 1);
    } catch (_) { /* not ours */ }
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
  /** url: the feed · pools: addresses whose swaps start a scan · onBlock(n) · onSwap(pool, block, tx) · connect(url) → socket */
  constructor({ url = DEFAULT_URL, pools = [], onBlock = () => {}, onSwap = () => {}, log = () => {}, connect = null, maxBackoffMs = 30000 } = {}) {
    Object.assign(this, { url, onBlock, onSwap, log, maxBackoffMs, connect: connect || socketFor });
    this.pools = new Set((pools || []).map((a) => String(a).toLowerCase()));
    this.sock = null; this.sockUp = false; this.stopped = false; this.retrying = false;
    this.frames = 0; this.txs = 0; this.matched = 0; this.kicks = 0; this.fails = 0; this.decodeFails = 0;
    this.lastFrameAt = 0; this.lastBlock = 0; this.openMs = null; this.why = null; this.latency = null;
  }

  start() { this._open(); return this; }
  stop() { this.stopped = true; try { if (this.sock) this.sock.close(); } catch (_) { /* closing */ } this.sock = null; this.sockUp = false; }
  /** reconnect now (the allowlisted restart-feed action) */
  restart() {
    try { if (this.sock) this.sock.close(); } catch (_) { /* closing */ }
    this.sock = null; this.sockUp = false; this.fails = 0; this.retrying = false; this.stopped = false;
    this._open();
    return 'sequencer feed reconnecting';
  }
  /** the scanner rediscovered pools */
  setPools(pools) { this.pools = new Set((pools || []).map((a) => String(a).toLowerCase())); }

  /** what the System tab and the portal show: never the url's path, only the host it is the official feed of */
  status() {
    const silentSec = this.lastFrameAt ? Math.round((Date.now() - this.lastFrameAt) / 1000) : null;
    return {
      source: 'arbitrum sequencer feed', feeds: 1, up: this.sockUp ? 1 : 0, lastBlock: this.lastBlock || null,
      watchingPools: this.pools.size, swaps: this.matched, frames: this.frames, txs: this.txs, kicks: this.kicks,
      silentSec, openMs: this.openMs, why: this.why, failed: this.fails, decodeFails: this.decodeFails, latency: this.latency,
      detail: [{ feed: 'sequencer', up: this.sockUp, frames: this.frames, txs: this.txs, matched: this.matched, silentSec, why: this.why }],
    };
  }

  _open() {
    if (this.stopped) return;
    const t0 = Date.now();
    let s;
    try { s = this.connect(this.url); } catch (e) { return this._retry(e); }
    this.sock = s;
    try { s.binaryType = 'arraybuffer'; } catch (_) { /* the ws package hands Buffers already */ }
    s.onopen = () => {
      if (this.sock !== s) return;
      this.sockUp = true; this.fails = 0; this.why = null; this.openMs = Date.now() - t0; this.lastFrameAt = Date.now();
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
      if (b.block && b.block > this.lastBlock) { this.lastBlock = b.block; try { this.onBlock(b.block); } catch (_) { /* the engine handles its own errors */ } }
      for (const tx of b.txs) {
        if (!this.pools.has(tx.to)) continue;
        this.matched++; this.kicks++;
        try { this.onSwap(tx.to, b.block || this.lastBlock, tx); } catch (_) { /* the engine handles its own errors */ }
      }
    }
  }

  _retry(e) {
    if (this.stopped || this.retrying) return;
    this.sockUp = false; this.fails++; this.why = redact(String((e && (e.shortMessage || e.message)) || e)).slice(0, 80);
    try { if (this.sock) this.sock.close(); } catch (_) { /* closing */ }
    this.sock = null; this.retrying = true;
    const wait = Math.min(this.maxBackoffMs, 1000 * 2 ** Math.min(this.fails - 1, 5));
    this.log(`sequencer feed down (${this.why}); retry in ${Math.round(wait / 1000)} s — the RPC block poll carries the scans meanwhile`);
    setTimeout(() => { this.retrying = false; this._open(); }, wait).unref?.();
  }
}

/** p50 / p95 of the trigger-to-scan samples the daemon keeps */
function latencyStats(samples) {
  const ms = (samples || []).map((s) => Number(s.ms)).filter((n) => Number.isFinite(n) && n >= 0).sort((a, b) => a - b);
  if (!ms.length) return null;
  const q = (p) => ms[Math.min(ms.length - 1, Math.floor(p * ms.length))];
  return { n: ms.length, p50: q(0.5), p95: q(0.95), last: ms[ms.length - 1], max: ms[ms.length - 1] };
}

module.exports = { SeqFeed, parseL2Msg, parseFrame, decodeEntry, splitEntries, latencyStats, socketFor, available, asText, DEFAULT_URL };
