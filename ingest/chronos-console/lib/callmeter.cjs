// PURPOSE: Callmeter module or file in chronos-console.
'use strict';
// CALL METER: how many external calls this process really makes, per provider host. RPC posts come from lib/chain.cjs
// meter(), every other request from a counter wrapped once around globalThis.fetch (install()). A minute rollup is
// written to data/live/calls.json (the last 60 minutes and the last 24 hours per host) and one telemetry gauge event per
// host per hour. Hosts only: a URL path or query can carry an API key, so neither is ever stored. The meter never throws
// into its caller: a counting or writing failure is logged once and the call it was measuring goes on unchanged.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const MINUTE_MS = 60 * 1000;
const HOUR_MIN = 60;
const DAY_MIN = 24 * 60;
const FILE_NAME = 'calls.json';
const MARK = Symbol.for('chronos.callmeter.fetch');

const dataDirOf = (opts) => opts.dataDir || process.env.CHRONOS_DATA_DIR || path.join(ROOT, 'data');
const fileOf = (opts = {}) => opts.file || path.join(dataDirOf(opts), 'live', FILE_NAME);

// a hostname label that is long and carries digits reads as a token, not a name: it is masked rather than stored
const TOKEN_LABEL = /^(?=[a-z0-9-]*\d)[a-z0-9-]{24,}$/;
const BARE_HOST = /^[a-z0-9.-]+(?::\d{1,5})?$/i;

/**
 * The host of a URL string, URL object, Request or bare host name, and nothing else: no scheme, user, path, query or
 * fragment. Anything that cannot be read as a host is 'unknown', never the raw input.
 */
function hostOf(input) {
  let raw = input;
  if (raw && typeof raw === 'object') raw = raw.href || raw.url || '';
  raw = String(raw || '').trim();
  if (!raw) return 'unknown';
  let host = '';
  try {
    host = new URL(raw).host;
  } catch (_) {
    // not an absolute URL: accept it only when the whole string is a host name with an optional port
    host = BARE_HOST.test(raw) ? raw : '';
  }
  host = host.toLowerCase();
  if (!host || !BARE_HOST.test(host.replace(/^\[[0-9a-f:.]+\]/, 'ipv6'))) return 'unknown';
  return host.split('.').map((l) => (TOKEN_LABEL.test(l) ? '*' : l)).join('.');
}

const blank = () => ({ posts: 0, calls: 0, credits: 0 });
const add = (into, from) => { into.posts += from.posts; into.calls += from.calls; into.credits += from.credits; return into; };
const num = (v, d) => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? n : d; };

/**
 * One meter. The process-wide one is below; tests make their own with a fake clock.
 *   opts.now()        clock in ms (default Date.now)
 *   opts.dataDir      where data/live/calls.json and telemetry.jsonl go (default CHRONOS_DATA_DIR or ./data)
 *   opts.name         which process wrote the record (engine, console); one record per name in the file
 *   opts.telemetry    the telemetry module (default lib/telemetry.cjs)
 *   opts.log          where the one failure line goes (default console.error)
 */
function create(opts = {}) {
  const now = opts.now || Date.now;
  const log = opts.log || ((m) => console.error(m));
  const clean = (n) => String(n || 'process').replace(/[^a-z0-9_-]/gi, '').slice(0, 32) || 'process';
  let name = clean(opts.name);
  const minutes = new Map(); // minute index -> Map(host -> {posts, calls, credits})
  const kinds = new Map(); // host -> Set(kind)
  const startedAt = now();
  let lastGaugeAt = startedAt;
  let timer = null;
  const logged = new Set();
  const failures = { count: 0, write: 0, gauge: 0 };
  const once = (what, e) => {
    if (logged.has(what)) return;
    logged.add(what);
    try { log(`callmeter: ${what} failed (${String((e && e.message) || e).slice(0, 160)}); counting goes on, this is logged once`); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* the logger itself failed: nothing else can be told */ }
  };

  const minuteOf = (t) => Math.floor(t / MINUTE_MS);
  const prune = (cur) => { for (const k of minutes.keys()) if (k <= cur - DAY_MIN) minutes.delete(k); };

  /** add one post (and its calls) for a host. Never throws. */
  function count(host, o = {}) {
    try {
      const h = hostOf(host);
      const cur = minuteOf(now());
      let row = minutes.get(cur);
      if (!row) { row = new Map(); minutes.set(cur, row); prune(cur); }
      const c = row.get(h) || blank();
      add(c, { posts: num(o.posts, 1), calls: num(o.calls, 1), credits: num(o.credits, 0) });
      row.set(h, c);
      const k = kinds.get(h) || new Set();
      k.add(String(o.kind || 'fetch').slice(0, 16));
      kinds.set(h, k);
      return true;
    } catch (e) {
      failures.count += 1;
      once('count', e);
      return false;
    }
  }

  /** per-host totals over the last `span` minutes (the current minute included), and how many minutes that covers */
  function window(span, at = now()) {
    const cur = minuteOf(at);
    const hosts = {};
    for (const [m, row] of minutes) {
      if (m <= cur - span || m > cur) continue;
      for (const [h, c] of row) add(hosts[h] || (hosts[h] = blank()), c);
    }
    const coveredMin = Math.min(span, cur - minuteOf(startedAt) + 1);
    return { minutes: span, coveredMin, hosts };
  }

  /** the record this process writes: both windows, the kinds seen per host, and when it started */
  function snapshot(at = now()) {
    const hour = window(HOUR_MIN, at); const day = window(DAY_MIN, at);
    const all = new Set([...Object.keys(day.hosts), ...Object.keys(hour.hosts)]);
    const hosts = [...all].sort().map((h) => ({
      host: h, kinds: [...(kinds.get(h) || [])].sort(),
      lastHour: hour.hosts[h] || blank(), last24h: day.hosts[h] || blank(),
    })).sort((a, b) => b.lastHour.calls - a.lastHour.calls || b.last24h.calls - a.last24h.calls);
    return {
      name, pid: process.pid, at: new Date(at).toISOString(), since: new Date(startedAt).toISOString(),
      lastHourCoveredMin: hour.coveredMin, last24hCoveredMin: day.coveredMin, hosts,
    };
  }

  /** write this process's record into data/live/calls.json (atomic, 0600). Never throws; returns whether it wrote. */
  function flush(at = now()) {
    const f = fileOf({ ...opts, dataDir: dataDirOf(opts) });
    try {
      let doc = { version: 1, processes: {} };
      try {
        const prev = JSON.parse(fs.readFileSync(f, 'utf8'));
        if (prev && typeof prev === 'object' && prev.processes && typeof prev.processes === 'object') doc = { version: 1, processes: prev.processes };
      } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* no file yet, or an unreadable one: this write replaces it with a readable record */ }
      doc.processes[name] = snapshot(at);
      doc.at = new Date(at).toISOString();
      fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 });
      const tmp = `${f}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(doc, null, 2) + '\n', { mode: 0o600 });
      fs.chmodSync(tmp, 0o600);
      fs.renameSync(tmp, f);
      return true;
    } catch (e) {
      failures.write += 1;
      once(`write ${f}`, e);
      return false;
    }
  }

  /** one telemetry gauge event per host for the last hour. Never throws; returns the events written. */
  function gauge(at = now()) {
    const out = [];
    try {
      const T = opts.telemetry || require('./telemetry.cjs');
      for (const h of snapshot(at).hosts) {
        if (!h.lastHour.posts && !h.lastHour.calls) continue;
        out.push(T.note({ kind: 'gauge', host: h.host, calls: h.lastHour.calls, note: `call meter: ${h.lastHour.posts} post(s), ${h.lastHour.calls} call(s) in the last hour from ${name} (${h.kinds.join(', ')})` }, { dataDir: dataDirOf(opts) }));
      }
    } catch (e) {
      failures.gauge += 1;
      once('telemetry gauge', e);
    }
    lastGaugeAt = at;
    return out;
  }

  /** the minute rollup: write the file, and once an hour has passed since the last gauge, the gauge events */
  function tick(at = now()) {
    const wrote = flush(at);
    const gauges = at - lastGaugeAt >= HOUR_MIN * MINUTE_MS ? gauge(at) : [];
    return { wrote, gauges: gauges.length };
  }

  /** start the minute timer (unref'd: it never keeps a process alive). Idempotent. */
  function start() {
    if (timer) return false;
    timer = setInterval(() => tick(), MINUTE_MS);
    if (timer.unref) timer.unref();
    return true;
  }
  function stop() { if (timer) clearInterval(timer); timer = null; }

  const totals = () => {
    const out = {};
    for (const row of minutes.values()) for (const [h, c] of row) add(out[h] || (out[h] = blank()), c);
    return out;
  };

  const rename = (n) => { name = clean(n); return name; };
  return { count, window, snapshot, flush, gauge, tick, start, stop, totals, rename, failures, get name() { return name; }, get running() { return !!timer; } };
}

/**
 * Wrap globalThis.fetch once so every request is counted by host. Idempotent: a second call (or a second copy of this
 * module) sees the mark and leaves the wrapper alone. The wrapper passes the arguments and the result through
 * unchanged; counting cannot fail the request.
 */
function installOn(meter, opts = {}) {
  const g = opts.global || globalThis;
  if (!g || typeof g.fetch !== 'function') return false;
  if (g.fetch[MARK]) return false;
  const orig = g.fetch;
  const counted = function (input, init) {
    meter.count(input, { kind: 'fetch' });
    return orig.call(this, input, init);
  };
  counted[MARK] = true;
  counted.original = orig;
  g.fetch = counted;
  return true;
}

/** read data/live/calls.json and add the processes together per host. A missing file is said, not invented. */
function read(opts = {}) {
  const f = fileOf(opts);
  let doc;
  try { doc = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) {
    if (e.code === 'ENOENT') return { file: f, missing: true, processes: [], hosts: [] };
    return { file: f, missing: false, unreadable: String(e.message).slice(0, 160), processes: [], hosts: [] };
  }
  const nowMs = Number(opts.nowMs) || Date.now();
  const processes = Object.values((doc && doc.processes) || {}).map((p) => ({
    name: p.name, at: p.at, ageMin: Math.max(0, Math.round((nowMs - Date.parse(p.at)) / MINUTE_MS)),
    lastHourCoveredMin: p.lastHourCoveredMin, last24hCoveredMin: p.last24hCoveredMin, hosts: p.hosts || [],
  }));
  const by = new Map();
  for (const p of processes) {
    for (const h of p.hosts) {
      const r = by.get(h.host) || { host: h.host, kinds: new Set(), lastHour: blank(), last24h: blank(), processes: [] };
      add(r.lastHour, h.lastHour || blank()); add(r.last24h, h.last24h || blank());
      for (const k of h.kinds || []) r.kinds.add(k);
      r.processes.push(p.name);
      by.set(h.host, r);
    }
  }
  const hosts = [...by.values()].map((r) => ({ ...r, kinds: [...r.kinds].sort() }))
    .sort((a, b) => b.lastHour.calls - a.lastHour.calls || b.last24h.calls - a.last24h.calls);
  return { file: f, missing: false, processes, hosts };
}

// the process-wide meter: lib/chain.cjs and the fetch wrapper both count into it
const meter = create({});
let exitHooked = false;

/** turn the meter on for a long-running process: wrap fetch, start the minute timer, flush once at exit */
function install(opts = {}) {
  let wrapped = false;
  try {
    if (opts.name) meter.rename(opts.name);
    wrapped = installOn(meter, opts);
    meter.start();
    if (!exitHooked && !opts.global) { exitHooked = true; process.once('exit', () => meter.flush()); }
  } catch (e) {
    meter.failures.count += 1;
    try { console.error(`callmeter: install failed (${String((e && e.message) || e).slice(0, 160)}); the process runs unmetered`); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* nothing else can be told */ }
  }
  return wrapped;
}

module.exports = {
  create, hostOf, installOn, install, read, file: fileOf, meter,
  count: (host, o) => meter.count(host, o), snapshot: (at) => meter.snapshot(at), flush: (at) => meter.flush(at),
  totals: () => meter.totals(), MARK, MINUTE_MS, HOUR_MIN, DAY_MIN,
};
