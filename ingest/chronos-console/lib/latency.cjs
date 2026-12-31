// PURPOSE: Latency module or file in chronos-console.
'use strict';
// chronos latency — how fast this device reaches the chain, read-only (speed pack). It measures, from where it runs:
//   · each Arbitrum node you set: one eth_chainId (must be 42161), then N eth_blockNumber round trips;
//   · Arbitrum's public RPC (https://arb1.arbitrum.io/rpc) the same way;
//   · the direct sequencer endpoint (https://arb1-sequencer.arbitrum.io/rpc): N eth_chainId round trips. It takes only
//     eth_sendRawTransaction(Conditional), so a JSON-RPC refusal is the expected answer and still a round trip;
//   · the sequencer feed (wss://arb1-feed.arbitrum.io/feed): time to open, time to the first frame, the gap between
//     frames (one per block: 250 ms nominal), and each frame's age against its own header timestamp (whole seconds,
//     so that age carries up to 1 s of rounding);
//   · and, when the engine runs on this device, its own feed → scan delay from data/live (lib/daemon.cjs).
// Sources (read 2026-12-18): https://docs.arbitrum.io/for-devs/dev-tools-and-resources/chain-info (RPC, sequencer
// endpoint and feed urls), https://docs.arbitrum.io/run-arbitrum-node/sequencer/read-sequencer-feed (frame format),
// https://docs.arbitrum.io/how-arbitrum-works/timeboost/gentle-introduction (250 ms blocks, 125 ms PGA rounds).
// It sends no transaction, signs nothing and writes nothing. Urls are never printed: a node is named by its setting and
// its domain only (a path or query can hold a key). Cost: (1 + N) calls per node you set, N to each public endpoint.
const { redact } = require('./safety.cjs');
const SQ = require('./seqsubmit.cjs');

const PUBLIC_RPC = 'https://arb1.arbitrum.io/rpc';
const FEED_URL = 'wss://arb1-feed.arbitrum.io/feed';
const NODE_KEYS = ['ARB_RPC_URL', 'ARBITRUM_RPC_URL', 'RPC_URL', 'ALCHEMY_RPC_URL', 'ARB_PRIVATE_RPC', 'ARB_RPC_URL_2', 'ARB_RPC_URL_3', 'ARB_RPC_URL_4', 'ARB_RPC_URL_5'];
const N_DEFAULT = 5, N_MAX = 20, FEED_SEC_DEFAULT = 5, FEED_SEC_MAX = 30, TIMEOUT_MS = 5000;

/** the domain only (last two labels): never a path, a query or an account subdomain */
const domainOf = (url) => { try { return new URL(url).hostname.split('.').slice(-2).join('.'); } catch (_) { return '?'; } };
const pctl = (xs, p) => { const s = xs.filter(Number.isFinite).sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : null; };
const summary = (ms) => (ms.length ? { n: ms.length, p50: pctl(ms, 0.5), p90: pctl(ms, 0.9), min: Math.min(...ms), max: Math.max(...ms) } : { n: 0, p50: null, p90: null, min: null, max: null });

/** the nodes you set, each once → [{ key, url }] (urls stay in memory, never printed) */
function nodeTargets(get) {
  const seen = new Set(); const out = [];
  for (const key of NODE_KEYS) {
    const url = String((get && get(key)) || '').trim();
    if (!/^https?:\/\//.test(url) || seen.has(url)) continue;
    seen.add(url); out.push({ key, url });
  }
  return out;
}

async function rpc(url, method, { fetchFn, timeoutMs }) {
  const res = await fetchFn(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: [] }), signal: AbortSignal.timeout(timeoutMs) });
  let j = null; try { j = await res.json(); } catch (_) { j = null; } // judged by the caller: no JSON is no answer
  return { status: res.status, body: j };
}

/** one node: eth_chainId must be 0xa4b1, then n × eth_blockNumber → { ok, chain, rtt, why } */
async function measureNode(url, { n = N_DEFAULT, fetchFn = globalThis.fetch, timeoutMs = TIMEOUT_MS, now = () => Date.now() } = {}) {
  let first;
  try { first = await rpc(url, 'eth_chainId', { fetchFn, timeoutMs }); } catch (e) { return { ok: false, rtt: summary([]), why: 'not reachable: ' + redact(String(e && e.message || e)).slice(0, 60) }; }
  let chain = null; try { chain = first.body && typeof first.body.result === 'string' ? BigInt(first.body.result) : null; } catch (_) { chain = null; } // unreadable: reported below
  if (chain !== 42161n) return { ok: false, rtt: summary([]), why: chain === null ? `no chain id (HTTP ${first.status})` : `chain ${chain}, not Arbitrum One` };
  const ms = []; let fails = 0;
  for (let i = 0; i < n; i++) {
    const t0 = now();
    try { const r = await rpc(url, 'eth_blockNumber', { fetchFn, timeoutMs }); if (r.body && typeof r.body.result === 'string') ms.push(now() - t0); else fails++; } catch (_) { fails++; } // a failed round trip is counted, never timed
  }
  return { ok: ms.length > 0, rtt: summary(ms), fails, why: ms.length ? null : 'no eth_blockNumber answered' };
}

/** the sequencer endpoint: n × eth_chainId (refused as documented, or 42161) → { ok, rtt, detail } */
async function measureSequencer({ n = N_DEFAULT, fetchFn = globalThis.fetch, timeoutMs = TIMEOUT_MS, now = () => Date.now(), url = SQ.SEQUENCER_URL } = {}) {
  const ms = []; let last = null;
  for (let i = 0; i < n; i++) {
    last = await SQ.probe({ url, fetchFn, timeoutMs, now });
    if (last.reachable) ms.push(last.ms);
    else if (last.chainId !== null) return { ok: false, rtt: summary(ms), detail: last.detail }; // another chain: stop at once
  }
  return { ok: ms.length > 0, rtt: summary(ms), detail: last ? last.detail : 'not measured' };
}

/** the frames of one feed message → [{ seq, ts }] (ts: the header's own timestamp in seconds, or null) */
function frameInfo(text) {
  let j; try { j = JSON.parse(text); } catch (_) { return null; } // not a feed frame: counted by the caller
  if (!j || !Array.isArray(j.messages)) return null;
  return j.messages.map((m) => {
    const h = m && m.message && m.message.message && m.message.message.header;
    const ts = h && Number.isFinite(Number(h.timestamp)) ? Number(h.timestamp) : null;
    return { seq: m && Number.isSafeInteger(Number(m.sequenceNumber)) ? Number(m.sequenceNumber) : null, ts };
  });
}

/** platform WebSocket (Node 22+), else the ws package the engine already brings */
function socketFor(url) { if (typeof WebSocket === 'function') return new WebSocket(url); const W = require('ws'); return new W(url); }

/**
 * listen to the feed for `seconds` → { ok, openMs, firstFrameMs, frames, badFrames, intervalMs, ageMs, why }.
 * Listen only: nothing is ever written to the socket.
 */
function measureFeed({ url = FEED_URL, seconds = FEED_SEC_DEFAULT, connect = socketFor, now = () => Date.now() } = {}) {
  return new Promise((resolve) => {
    const t0 = now(); let openAt = null, firstAt = null, prev = null, frames = 0, badFrames = 0, why = null, s = null, done = false;
    const gaps = [], ages = [];
    const finish = () => {
      if (done) return; done = true; clearTimeout(timer);
      try { if (s) s.close(); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* closing a socket we are done with */ }
      resolve({ ok: frames > 0, openMs: openAt === null ? null : openAt - t0, firstFrameMs: firstAt === null || openAt === null ? null : firstAt - openAt, frames, badFrames, intervalMs: summary(gaps), ageMs: summary(ages), why: frames ? null : why || `no frame in ${seconds} s` });
    };
    const timer = setTimeout(finish, seconds * 1000);
    try { s = connect(url); } catch (e) { why = 'could not open: ' + redact(String(e && e.message || e)).slice(0, 60); finish(); return; }
    const text = async (d) => (typeof d === 'string' ? d : d && typeof d.text === 'function' ? d.text() : Buffer.from(d instanceof ArrayBuffer ? new Uint8Array(d) : d || []).toString('utf8'));
    s.onopen = () => { openAt = now(); };
    s.onmessage = async (ev) => {
      const at = now();
      const info = frameInfo(await text(ev && ev.data));
      if (!info) { badFrames++; return; }
      if (!info.length) return; // a keep-alive with no messages
      frames++; if (firstAt === null) firstAt = at;
      if (prev !== null) gaps.push(at - prev); prev = at;
      for (const f of info) if (f.ts !== null) ages.push(at - f.ts * 1000);
    };
    s.onerror = (e) => { why = 'feed error: ' + redact(String((e && (e.message || (e.error && e.error.message))) || 'error')).slice(0, 60); };
    s.onclose = () => { if (!why) why = 'feed closed'; finish(); };
  });
}

/** the engine's own feed → scan delay, when it runs here (null otherwise) */
function engineLatency(dataDir) {
  try { const st = require('./livestate.cjs').read(dataDir); return (st && st.blockFeed && st.blockFeed.latency) || null; } catch (_) { return null; } // no engine state on this device: nothing to show
}

/** every measurement → { nodes, publicRpc, sequencer, feed, engine } */
async function measure({ get, n = N_DEFAULT, feedSeconds = FEED_SEC_DEFAULT, fetchFn = globalThis.fetch, connect = socketFor, dataDir = null, skipFeed = false, now = () => Date.now() } = {}) {
  const nn = Math.min(Math.max(1, Math.floor(n) || N_DEFAULT), N_MAX);
  const feedSec = Math.min(Math.max(1, Math.floor(feedSeconds) || FEED_SEC_DEFAULT), FEED_SEC_MAX);
  const nodes = [];
  for (const t of nodeTargets(get)) nodes.push({ key: t.key, domain: domainOf(t.url), ...(await measureNode(t.url, { n: nn, fetchFn, now })) });
  const publicRpc = { key: 'public RPC', domain: domainOf(PUBLIC_RPC), ...(await measureNode(PUBLIC_RPC, { n: nn, fetchFn, now })) };
  const sequencer = await measureSequencer({ n: nn, fetchFn, now });
  const feedUrl = String((get && get('CHRONOS_FEED_URL')) || '').trim() || FEED_URL;
  const feed = skipFeed ? null : await measureFeed({ url: feedUrl, seconds: feedSec, connect, now });
  return { at: new Date(now()).toISOString(), n: nn, nodes, publicRpc, sequencer, feed, engine: dataDir ? engineLatency(dataDir) : null };
}

const ms = (v) => (v === null || v === undefined ? '—' : `${Math.round(v)} ms`);
function lines(r) {
  const out = [`Round trips from this device (${r.n} each; read-only, nothing sent):`];
  const row = (name, x) => (x.ok ? `  ✓ ${name}: p50 ${ms(x.rtt.p50)} · p90 ${ms(x.rtt.p90)} · min ${ms(x.rtt.min)} · max ${ms(x.rtt.max)}${x.fails ? ` · ${x.fails} failed` : ''}` : `  ✗ ${name}: ${x.why || x.detail}`);
  if (!r.nodes.length) out.push('  ! no node set (ARB_RPC_URL …): chronos setup');
  for (const x of r.nodes) out.push(row(`${x.key} (${x.domain})`, x));
  out.push(row('Arbitrum public RPC (arbitrum.io)', r.publicRpc));
  out.push(row('sequencer endpoint (arb1-sequencer.arbitrum.io, eth_chainId only)', r.sequencer));
  if (r.feed) {
    const f = r.feed;
    out.push(f.ok ? `  ✓ sequencer feed: opened in ${ms(f.openMs)} · first frame ${ms(f.firstFrameMs)} later · ${f.frames} frames · gap p50 ${ms(f.intervalMs.p50)} (250 ms blocks) · age p50 ${ms(f.ageMs.p50)} (whole-second header time: up to 1 s of rounding)` : `  ✗ sequencer feed: ${f.why}`);
  }
  if (r.engine) out.push(`  ◆ engine (this device): feed → scan p50 ${ms(r.engine.p50)} · p95 ${ms(r.engine.p95)} over ${r.engine.n} scans`);
  out.push('Under PGA each 125 ms round is ordered by priority fee, ties by first arrival: a lane that is faster by more than a few ms can win a tie (EXEC_SEQUENCER_SUBMIT).');
  return out;
}

/** bin/chronos.cjs: chronos latency [N] [--feed-sec S] [--no-feed] [--json] → exit 0 when anything answered, 1 when nothing did */
async function main(args = []) {
  const live = require('./live.cjs');
  const f = live.findEnvFile();
  const fileEnv = f ? require('./config.cjs').parseEnvFile(f) : {};
  const get = (k) => (process.env[k] !== undefined ? process.env[k] : fileEnv[k]);
  const num = args.find((x) => /^\d{1,2}$/.test(x));
  const fi = args.indexOf('--feed-sec');
  const r = await measure({ get, n: num ? Number(num) : N_DEFAULT, feedSeconds: fi >= 0 ? Number(args[fi + 1]) : FEED_SEC_DEFAULT, skipFeed: args.includes('--no-feed'), dataDir: live.DATA });
  if (args.includes('--json')) console.log(JSON.stringify(r, null, 2));
  else for (const l of lines(r)) console.log(l);
  const any = r.nodes.some((x) => x.ok) || r.publicRpc.ok || r.sequencer.ok || (r.feed && r.feed.ok);
  return any ? 0 : 1;
}

module.exports = { PUBLIC_RPC, FEED_URL, NODE_KEYS, nodeTargets, domainOf, measureNode, measureSequencer, measureFeed, frameInfo, measure, lines, main, summary };
