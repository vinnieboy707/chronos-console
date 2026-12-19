'use strict';
// DAY CAP — a per-host limit on calls a UTC day to the data APIs that publish a daily allowance but are not chain nodes.
//
// The node providers already have their limits applied before a plan is spent (lib/providers.cjs, lib/cubudget.cjs),
// and lib/apipace.cjs keeps every host inside its per-second rate. Neither counts calls across a day, so the indexers
// (Etherscan V2, Blockscout) had no daily limit at all: a loop that kept asking would run the key into the provider's
// own cut-off, and every witness that depends on it would go quiet until the provider reset.
//
// This is not a second budget: it reuses the conventions that are already here. The day is the UTC day and rolls over
// at 00:00 UTC exactly like lib/spend.cjs; the cap is the provider's published daily figure times the same HEADROOM
// lib/providers.cjs applies to node plans (never plan past 80% of a limit); the file sits beside the other live state
// with mode 600. What it adds is the one thing those modules do not count: calls to one host on one UTC day.
//
// take(url) is called once per outbound call, before the call. Under the cap it counts the call and returns. At the cap
// it throws a DayCapError (code DAY_CAP, retry false) that names the host, the count, the cap, the day and the setting
// that changes it, records it once in the telemetry record and once in the log, and makes no call. It does not wait,
// back off or retry: the refusal lasts until 00:00 UTC, and the caller's next witness answers in its place.
//
// Nothing here prints or stores a secret: it keeps host names and counts. Read-only towards every provider.
const fs = require('fs');
const path = require('path');
const { HEADROOM } = require('./providers.cjs');

const ROOT = path.join(__dirname, '..');
const utcDay = (t) => new Date(t).toISOString().slice(0, 10);
const headroom = (n) => Math.floor(n * HEADROOM);

// One row per host (or host suffix). `published` is the provider's own daily figure as this repository records it,
// with the place it is recorded; `judgment` says where a number is a choice rather than a published fact. `read` is the
// setting that overrides the cap; it is written out literally so test/envkeys.test.cjs sees every name read here.
const TABLE = {
  'api.etherscan.io': {
    published: 100000, cap: headroom(100000), env: 'CHRONOS_ETHERSCAN_DAY_CAP', read: (get) => get('CHRONOS_ETHERSCAN_DAY_CAP'),
    source: 'lib/etherscan.cjs: Etherscan API V2 terms, free tier 3 calls/s and 100k calls/day cumulative',
    judgment: null,
  },
  'api.blockscout.com': {
    published: 100000, cap: headroom(100000), env: 'CHRONOS_BLOCKSCOUT_DAY_CAP', read: (get) => get('CHRONOS_BLOCKSCOUT_DAY_CAP'),
    source: 'lib/blockscout.cjs: the keyed multichain API, free tier 5 req/s and 100k credits/day',
    judgment: 'one credit per request is assumed: the repository records the daily credit total, not the credit price of one call',
  },
  'api.routescan.io': {
    published: 10000, cap: headroom(10000), env: 'CHRONOS_ROUTESCAN_DAY_CAP', read: (get) => get('CHRONOS_ROUTESCAN_DAY_CAP'),
    source: 'lib/explorers.cjs: Routescan keyless free tier, 2 req/s and 10,000 calls/day per IP (docs.routescan.io/plans-and-limits/rate-limits)',
    judgment: null,
  },
  // 2.17.x free endpoints (lib/endpoints.cjs): a monthly figure is spread over 31 days, then the same 80% headroom
  'www.oklink.com': {
    published: Math.floor(1000000 / 31), cap: headroom(1000000 / 31), env: 'CHRONOS_OKLINK_DAY_CAP', read: (get) => get('CHRONOS_OKLINK_DAY_CAP'),
    source: 'lib/explorers.cjs: OKLink free plan, 1,000,000 calls at 3 calls/s (oklink.com/docs/en, read 2026-12-19)',
    judgment: 'the part of the docs read gives no period for the 1,000,000 calls: it is spread as if monthly (32,258 a day); lower CHRONOS_OKLINK_DAY_CAP if your dashboard shows a smaller allowance',
  },
  'helius-rpc.com': {
    published: Math.floor(1000000 / 31), cap: headroom(1000000 / 31), env: 'CHRONOS_HELIUS_DAY_CAP', read: (get) => get('CHRONOS_HELIUS_DAY_CAP'),
    source: 'lib/explorers.cjs: Helius free plan, 1M credits a month, 1 credit per standard RPC call (helius.dev/docs/billing, read 2026-12-19)',
    judgment: '1M credits a month spread over 31 days; a 100-credit Enhanced API call is never made by Chronos',
  },
  '1rpc.io': {
    published: 200, cap: headroom(200), env: 'CHRONOS_1RPC_DAY_CAP', read: (get) => get('CHRONOS_1RPC_DAY_CAP'),
    source: 'lib/networks.cjs PUBLIC_RPCS[1]: 1RPC public tier, 200 requests a day (chainstack.com/learn/compare/free-ethereum-rpc, read 2026-12-19)',
    judgment: null,
  },
  // the per-instance hosts (arbitrum., eth., base., optimism.blockscout.com) publish no daily figure that this repository
  // records; they serve keyless and challenge non-browser clients. A self-hosted CHRONOS_BLOCKSCOUT_URL is not capped.
  'blockscout.com': {
    published: null, cap: 10000, env: 'CHRONOS_BLOCKSCOUT_INSTANCE_DAY_CAP', read: (get) => get('CHRONOS_BLOCKSCOUT_INSTANCE_DAY_CAP'),
    source: 'none recorded: lib/blockscout.cjs documents the per-instance hosts as keyless with no daily allowance',
    judgment: '10,000 calls a day is a conservative choice (one call every 8.6 s around the clock), not a published limit',
  },
};

function hostOf(url) {
  try { return new URL(String(url)).hostname.toLowerCase(); } catch (e) { return String(url || '').toLowerCase(); }
}

/** the table row for a host: an exact host first, then the longest suffix; null when the host is not capped */
function rowFor(host, table = TABLE) {
  const h = String(host || '').toLowerCase();
  if (table[h]) return { key: h, ...table[h] };
  const hit = Object.keys(table).filter((k) => h.endsWith('.' + k)).sort((a, b) => b.length - a.length)[0];
  return hit ? { key: hit, ...table[hit] } : null;
}

// The setting is read from the shell first, then from the .env the engine uses. The .env is parsed at most once a
// minute; a lookup that fails leaves the default in force and says why in status().
let envCache = { at: 0, vals: null, why: null };
function defaultGet(k) {
  if (process.env[k] !== undefined) return process.env[k];
  const t = Date.now();
  if (!envCache.vals || t - envCache.at > 60000) {
    try {
      const f = require('./live.cjs').findEnvFile();
      // only the day-cap settings are kept: nothing else in the .env is held by this module
      const all = f ? require('./config.cjs').parseEnvFile(f) : {};
      const vals = {};
      for (const name of Object.keys(all)) if (/_DAY_CAP$/.test(name)) vals[name] = all[name];
      envCache = { at: t, vals, why: null };
    } catch (e) {
      envCache = { at: t, vals: {}, why: `the .env could not be read (${String(e.message || e).slice(0, 80)}): defaults apply` };
    }
  }
  return envCache.vals[k];
}

class DayCapError extends Error {
  constructor({ host, used, cap, day, env }) {
    super(`${host} day cap: ${used} of ${cap} calls used on ${day} (UTC); no further call goes out until 00:00 UTC. Change it: set ${env} in your .env`);
    this.name = 'DayCapError'; this.code = 'DAY_CAP'; this.retry = false;
    this.host = host; this.used = used; this.cap = cap; this.day = day; this.env = env;
  }
}

class DayCap {
  /**
   * get: setting reader · file: where the day's counts are kept (null: memory only) · now: clock (tests)
   * log(line): where the refusal is said, once per host per day · note(ev): the telemetry record · table: the hosts
   */
  constructor({ get = defaultGet, file = path.join(process.env.CHRONOS_DATA_DIR || path.join(ROOT, 'data'), 'live', 'daycap.json'),
    now = () => Date.now(), log = (m) => console.error(m), note = null, table = TABLE } = {}) {
    this.get = get; this.file = file; this.now = now; this.log = log; this.table = table;
    this.note = note || ((ev) => require('./telemetry.cjs').note(ev));
    this.mem = { day: utcDay(now()), hosts: {} };
    this.told = new Set();       // `${day}|${host}` already said this process
    this.ioError = null;         // why the counts could not be read or written, if they could not
  }

  /** the cap in force for a host: the setting when it is a whole number of calls (0 refuses every call), else the default */
  limitFor(host) {
    const h = hostOf(String(host).includes('/') ? String(host) : 'https://' + host);
    const row = rowFor(h, this.table);
    if (!row) return null;
    let raw;
    try { raw = row.read ? row.read(this.get) : undefined; } catch (e) { raw = undefined; this.ioError = `setting ${row.env} unreadable: ${e.message}`; }
    const s = raw === undefined || raw === null ? '' : String(raw).trim();
    const out = { host: h, key: row.key, cap: row.cap, from: 'default', env: row.env, published: row.published, source: row.source, judgment: row.judgment, why: null };
    if (s === '') return out;
    if (/^\d+$/.test(s)) return { ...out, cap: Number(s), from: 'env' };
    return { ...out, why: `${row.env}="${s.slice(0, 20)}" is not a whole number of calls: the default ${row.cap} applies` };
  }

  _read() {
    if (!this.file) return null;
    try { return JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch (e) {
      if (e.code !== 'ENOENT') this.ioError = `cannot read ${this.file}: ${e.message}`;
      return null;
    }
  }
  _write(st) {
    if (!this.file) return;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(st), { mode: 0o600 });
      fs.renameSync(tmp, this.file);
    } catch (e) {
      // the count still holds in memory for this process; the reason is kept and shown by status()
      this.ioError = `cannot write ${this.file}: ${e.message}`;
    }
  }
  /** today's counts: the file (other processes count there too) merged with this process's own, per host the larger */
  _today() {
    const day = utcDay(this.now());
    if (this.mem.day !== day) this.mem = { day, hosts: {} };
    const disk = this._read();
    if (disk && disk.day === day && disk.hosts && typeof disk.hosts === 'object') {
      for (const [h, r] of Object.entries(disk.hosts)) {
        const m = this.mem.hosts[h] || { used: 0, refused: 0 };
        this.mem.hosts[h] = { used: Math.max(m.used, Number(r.used) || 0), refused: Math.max(m.refused, Number(r.refused) || 0) };
      }
    }
    return this.mem;
  }

  /**
   * Count one call to url, or refuse it. Returns null for a host with no cap, { host, used, cap, left } otherwise.
   * Throws DayCapError at the cap: the call must not be made.
   */
  take(url) {
    const lim = this.limitFor(String(url));
    if (!lim) return null;
    const st = this._today();
    // counted per host: arbitrum.blockscout.com and base.blockscout.com share a table row, never a count
    const row = st.hosts[lim.host] || (st.hosts[lim.host] = { used: 0, refused: 0 });
    if (row.used >= lim.cap) {
      row.refused += 1;
      this._write(st);
      const err = new DayCapError({ host: lim.host, used: row.used, cap: lim.cap, day: st.day, env: lim.env });
      const once = `${st.day}|${lim.host}`;
      if (!this.told.has(once)) {
        this.told.add(once);
        try { this.log(`✗ ${err.message}`); } catch (e) { this.ioError = `log: ${e.message}`; }
        try { this.note({ kind: 'error', host: lim.host, status: err.message, note: 'day cap' }); } catch (e) { this.ioError = `telemetry: ${e.message}`; }
      }
      throw err;
    }
    row.used += 1;
    this._write(st);
    return { host: lim.host, used: row.used, cap: lim.cap, left: lim.cap - row.used };
  }

  /** every capped host (each table row, and each host counted today): today's count, the cap and where it came from */
  status() {
    const st = this._today();
    const hosts = [...new Set([...Object.keys(this.table), ...Object.keys(st.hosts)])];
    return hosts.map((k) => {
      const lim = this.limitFor(k);
      const r = st.hosts[k] || { used: 0, refused: 0 };
      return { host: k, row: lim.key, day: st.day, used: r.used, refused: r.refused, cap: lim.cap, left: Math.max(0, lim.cap - r.used), from: lim.from, env: lim.env,
        judgment: lim.judgment, why: lim.why || undefined, ioError: this.ioError || envCache.why || undefined };
    });
  }
}

// One counter per process, shared by every Etherscan and Blockscout client that is not handed its own: a client built
// without one (the daemon's witnesses, chronos recall) still counts against the same day.
// opts are used only by the first call (test/isolate.cjs points the count file at a temp folder, so a test run never
// spends this device's real day).
let SHARED = null;
function shared(opts = {}) { if (!SHARED) SHARED = new DayCap(opts); return SHARED; }

module.exports = { DayCap, DayCapError, TABLE, rowFor, hostOf, shared, utcDay };
