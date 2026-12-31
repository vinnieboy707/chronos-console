// PURPOSE: Poolstate module or file in chronos-console.
'use strict';
// POOL STATES: the fast lane re-reads only pools whose Swap/Sync logs moved, and keeps the last-read state of the rest.
// Through 2.9.99 every fast-lane tick (live.snapshot) re-read all ~421 pools' price state (slot0, getReserves, get_dy …) although the websocket log subscription (lib/blockfeed.cjs)
// already reports, pool by pool, every Swap and Sync. This keeps, per pool, the block its state was last read at, and
// tells the next snapshot which pools to read and which last-read states to keep. Read-only: nothing here can sign or send.
//
// A kept state is a claim: "this pool's state at the snapshot's block is the state read at block R, because the log
// stream reported no Swap/Sync for it since R". So a pool is kept only when that claim has a source:
//   · its kind changes state only by an event the subscription carries (ELIGIBLE: Uniswap-V3-style pools move their
//     price only by Swap; V2 pairs change their reserves only with Sync). Curve, V4, Algebra, Dromos and Ramses pools are
//     read every tick: their events are not in the subscription, or their topic is not verified here.
//   · the log stream is up (at least one connection with the subscription), has delivered a log in the last
//     silentMs, and has not reconnected since the last full read (a websocket log subscription does not replay what
//     it missed while down). The sequencer feed and the relay are hints only: a swap they report is read again, but they
//     never prove a pool did NOT move (the sequencer feed sees calldata; a swap made inside another contract's call
//     names none of our tokens). With no log stream every tick reads every pool, exactly as before.
// Every pool is read again (a full read) when any of these hold, and the reason is counted:
//   first · off (CHRONOS_POOLSTATE=off) · scan (a full scan) · approve (a route the scan would approve: see freshIfApproved)
//   markets (the pool list changed) · no log stream · silent (no log for silentMs) · reconnect (a log connection, the
//   sequencer feed or the relay dropped or reconnected) · blocks (fullBlocks since the last full read) · age (fullMs) ·
//   behind (this snapshot's node is behind a block already read: a kept state would be newer than the quotes) ·
//   late (a log arrived for a block at or below one where its pool was kept: the stream lagged the node)
// The quotes are untouched: every quote still comes from the chain at the snapshot's block (lib/batch.cjs pins each
// batcher to one block). A kept state feeds the cycle screen, the indicators and the V2 pair-direct leg arithmetic; and a
// route the scan would approve is never acted on from a tick that kept anything: freshIfApproved re-reads every pool at
// one new block and runs the scan again, and only that scan's approvals reach the shadow simulation and the executor.

const ELIGIBLE = new Set(['v3', 'v2']);
const DEFAULTS = { fullBlocks: 120, fullMs: 30000, silentMs: 20000 }; // judgment values (docs/CONFIGURATION.md)
const num = (v, d, lo, hi) => { const n = Number(v); return Number.isFinite(n) && n >= lo ? Math.min(hi, n) : d; };

/** the settings: CHRONOS_POOLSTATE (on|off), _FULL_BLOCKS (default 120), _FULL_SEC (30), _SILENT_SEC (20) */
function fromEnv(get = () => undefined) {
  const safe = (f) => { try { return f(); } catch (_) { return undefined; } }; // a settings reader that throws counts as unset
  return {
    enabled: String(safe(() => get('CHRONOS_POOLSTATE')) || 'on').toLowerCase() !== 'off',
    fullBlocks: num(safe(() => get('CHRONOS_POOLSTATE_FULL_BLOCKS')), DEFAULTS.fullBlocks, 1, 14400),
    fullMs: num(safe(() => get('CHRONOS_POOLSTATE_FULL_SEC')), DEFAULTS.fullMs / 1000, 1, 3600) * 1000,
    silentMs: num(safe(() => get('CHRONOS_POOLSTATE_SILENT_SEC')), DEFAULTS.silentMs / 1000, 1, 3600) * 1000,
  };
}

const lc = (a) => String(a || '').toLowerCase();
const MKEY = new WeakMap();
function marketsKey(markets) {
  if (!Array.isArray(markets)) return '';
  const memo = MKEY.get(markets);
  if (memo && memo.n === markets.length) return memo.key;
  const key = markets.map((m) => `${m.id}@${lc(m.address)}`).sort().join(',');
  MKEY.set(markets, { n: markets.length, key });
  return key;
}

class PoolStates {
  /**
   * sources(): { logs: { up, gen, lastLogAt } | null, seq: { up, opens } | null, relay: { fails } | null } — read at each plan
   * o.enabled / fullBlocks / fullMs / silentMs (fromEnv) · o.now() clock (tests) · o.log(line)
   */
  constructor({ sources = () => ({}), enabled = true, fullBlocks = DEFAULTS.fullBlocks, fullMs = DEFAULTS.fullMs, silentMs = DEFAULTS.silentMs, now = Date.now, log = () => {} } = {}) {
    Object.assign(this, { sources, enabled, fullBlocks, fullMs, silentMs, now, log });
    this.reset();
  }
  /** forget everything: the next plan reads every pool */
  reset() {
    this.lastRead = new Map(); // pool address → block its state was last read at
    this.keptAt = new Map();   // pool address → the newest block its state was kept (not read) for
    this.dirty = new Map();    // pool address → newest block a Swap/Sync log or a hint named it at
    this.full = null;          // { block, at, sig, markets } of the last full read
    this.forced = null; this.late = 0; this.lastLogAt = 0; this.head = 0; this.maxRead = 0;
    this.stats = { plans: 0, full: 0, partial: 0, reasons: {}, read: 0, kept: 0, logs: 0, hints: 0, lateLogs: 0, last: null };
  }
  /** a Swap/Sync log from the websocket log subscription (the coverage source) */
  noteLog(address, block) {
    const a = lc(address); if (!a) return;
    const b = Number.isInteger(block) ? block : null;
    this.stats.logs++; this.lastLogAt = this.now();
    if (b !== null) {
      this.head = Math.max(this.head, b);
      // the stream lagged the node: this pool was kept for a block at or past this log's block, but not read since it
      const kept = this.keptAt.get(a); const read = this.lastRead.has(a) ? this.lastRead.get(a) : -1;
      if (kept !== undefined && kept >= b && read < b) { this.late++; this.stats.lateLogs++; }
    }
    this._dirty(a, b);
  }
  /** a pool another source says moved (sequencer feed, relay): read again; never proof that the others did not move */
  noteHint(addresses, block) {
    const b = Number.isInteger(block) ? block : null;
    for (const x of [].concat(addresses || [])) { const a = lc(x); if (a) { this.stats.hints++; this._dirty(a, b); } }
  }
  _dirty(a, b) {
    // an unknown block counts as the newest one seen, so the next read at or past it clears the mark
    const at = b !== null ? b : this.head;
    this.dirty.set(a, Math.max(this.dirty.has(a) ? this.dirty.get(a) : -1, at));
  }
  /** the next plan reads every pool (why: a short word kept in the counts) */
  force(why = 'asked') { this.forced = String(why).slice(0, 24); }

  _sources() {
    let s = null; try { s = this.sources() || {}; } catch (_) { s = {}; }
    const logs = s.logs || null; const seq = s.seq || null; const relay = s.relay || null;
    // what changes on any reconnect: the log subscription's generation, the sequencer socket's open count, the relay's drops
    const sig = `${logs ? logs.gen : '-'}|${seq ? seq.opens : '-'}|${relay ? relay.fails : '-'}`;
    return { logs, sig };
  }
  /** why this snapshot must read every pool, or null */
  _fullWhy({ markets, block, full }) {
    if (!this.enabled) return 'off';
    if (full) return String(full).slice(0, 24);
    if (this.forced) return this.forced;
    if (!this.full) return 'first';
    if (marketsKey(markets) !== this.full.markets) return 'markets';
    const { logs, sig } = this._sources();
    if (!logs || !(Number(logs.up) >= 1)) return 'no log stream';
    if (sig !== this.full.sig) return 'reconnect';
    const lastLog = Math.max(this.lastLogAt, Number(logs.lastLogAt) || 0);
    if (!lastLog || this.now() - lastLog > this.silentMs) return 'silent';
    if (block - this.full.block >= this.fullBlocks) return 'blocks';
    if (this.now() - this.full.at >= this.fullMs) return 'age';
    if (block < this.maxRead) return 'behind';
    if (this.late) return 'late';
    return null;
  }
  /**
   * What the snapshot at `block` reads. markets: st.markets · prev: the last snapshot's states (id → state) · full: a
   * reason to read every pool (the full scan passes 'scan'). → { block, full, why, keep: Map(id → state), read, sig }
   */
  plan({ markets = [], block, prev = null, full = null } = {}) {
    this.stats.plans++;
    if (!Number.isInteger(block)) throw new Error(`pool states: the snapshot block is not a whole number (${block}); refused`);
    this.head = Math.max(this.head, block);
    const why = this._fullWhy({ markets, block, full });
    const out = { block, full: !!why, why, keep: new Map(), read: 0, sig: this._sources().sig, markets: marketsKey(markets) };
    if (why) { out.read = markets.length; return out; }
    for (const m of markets) {
      const a = lc(m.address); const st = prev && prev.get ? prev.get(m.id) : undefined;
      const r = this.lastRead.get(a);
      const keep = ELIGIBLE.has(m.kind) && st !== undefined && r !== undefined && r <= block && !(this.dirty.has(a) && this.dirty.get(a) > r);
      if (keep) out.keep.set(m.id, st); else out.read++;
    }
    return out;
  }
  /** after the read: plan from plan(), states: what the snapshot now holds (id → state) */
  commit(plan, states, markets = []) {
    if (!plan) return;
    const b = plan.block;
    for (const m of markets) {
      const a = lc(m.address);
      if (plan.keep.has(m.id)) { this.keptAt.set(a, Math.max(this.keptAt.get(a) || 0, b)); continue; }
      if (states && states.has && states.has(m.id)) this.lastRead.set(a, b); else this.lastRead.delete(a); // a failed read is never kept
      if (this.dirty.has(a) && this.dirty.get(a) <= b) this.dirty.delete(a);
    }
    this.maxRead = Math.max(this.maxRead, b);
    if (plan.full) { this.full = { block: b, at: this.now(), sig: plan.sig, markets: plan.markets }; this.forced = null; this.late = 0; this.stats.full++; }
    else this.stats.partial++;
    this.stats.read += plan.read; this.stats.kept += plan.keep.size;
    this.stats.reasons[plan.full ? plan.why : 'partial'] = (this.stats.reasons[plan.full ? plan.why : 'partial'] || 0) + 1;
    this.stats.last = { block: b, full: plan.full, why: plan.why, read: plan.read, kept: plan.keep.size };
  }
  /** what the System tab shows */
  status() {
    return { enabled: this.enabled, fullBlocks: this.fullBlocks, fullSec: this.fullMs / 1000, silentSec: this.silentMs / 1000,
      lastFullBlock: this.full ? this.full.block : null, pending: this.forced, dirty: this.dirty.size, ...this.stats, reasons: { ...this.stats.reasons } };
  }
}

/** the snapshot's own summary (deps.poolRead): full or partial, why, how many pools were read and kept, at which block */
function summary(plan) { return plan ? { block: plan.block, full: plan.full, why: plan.why, read: plan.read, kept: plan.keep.size } : null; }

/**
 * A route the scan would approve is decided on a full read. When the scan that approved it kept any pool state
 * (deps.poolRead.kept > 0), every pool is read again at one new block and the scan runs again (rerun → { deps, res });
 * only that result is returned, so only its approvals reach the shadow simulation and the executor. A rerun that did not
 * read every pool is refused (it throws): nothing is acted on.
 */
async function freshIfApproved({ res, deps, tracker = null, rerun }) {
  if (!res || !res.approved) return { res, deps, requoted: false };
  const pr = deps && deps.poolRead;
  if (!pr || pr.full || !pr.kept) return { res, deps, requoted: false }; // read in full at this block already
  if (tracker) tracker.force('approve');
  const out = await rerun();
  const pr2 = out && out.deps && out.deps.poolRead;
  if (!pr2 || !pr2.full || pr2.kept) throw new Error(`approved route not re-read in full (expected every pool read at one block, saw ${pr2 ? `${pr2.read} read, ${pr2.kept} kept` : 'no read summary'}): refused, nothing acted on`);
  return { res: out.res, deps: out.deps, requoted: true, was: { block: res.blockNumber, approved: res.approved } };
}

module.exports = { PoolStates, fromEnv, summary, freshIfApproved, marketsKey, ELIGIBLE, DEFAULTS };
