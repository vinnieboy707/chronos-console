'use strict';
// Allowlist watcher (read-only, never sends): what your deployed contract allows versus what your
// executable venues need. The Dromos flip waits on exactly this diff: setRouter + setFactory (+ setV3Lookup
// for CL venues) must read back true before `executable: true` is honest. Run `chronos watch-allow` after
// signing; `--loop 300` re-checks until the diff is empty (cron-friendly exit codes: 0 = all allowed).
// INPUT: provider, contract address, executable venues (id, kind, factory, router).
// OUTPUT: { ok, missing[], detail } — names and booleans only, never a key.
// OWNER: ops. REVIEWER: auditor (re-runs the read-back, compares figures).
const { isAddress } = require('./addr.cjs');
const { ethers } = require('ethers');

const READ_ABI = ['function allowedRouters(address) view returns (bool)', 'function allowedFactories(address) view returns (bool)', 'function v2FeeBps(address) view returns (uint16)', 'function v3Lookup(address) view returns (uint8)'];

/** What one executable venue needs on-chain: its router, its factory (fee 0 for V3/CL pool-direct, fee > 0 for V2 pairs), and lookup mode 1 for CL kinds. */
function wantsFor(v) {
  const out = [];
  const addr = (x) => (isAddress(x || '') ? ethers.getAddress(x.toLowerCase()) : null);
  const router = addr(v.router), factory = addr(v.factory);
  // a router the contract cannot call (Camelot's swap needs a referrer) is not a want: its pairs are pair-direct
  if (router && v.routerUsable !== false) out.push({ kind: 'router', id: v.id, address: router });
  if (factory) {
    // V2 pairs trade with their measured swap fee on-chain (contractinfo.legMode needs v2FeeBps > 0); V3/CL trade fee 0.
    if (v.kind === 'v2') out.push({ kind: 'factory', id: v.id, address: factory, fee: 'v2', venueKind: 'v2' });
    else out.push({ kind: 'factory', id: v.id, address: factory, fee: 0, venueKind: v.kind || 'v3' });
    if (v.kind === 'dromos' || v.kind === 'ramses') out.push({ kind: 'lookup', id: v.id, address: factory, mode: 1 });
  }
  return out;
}

/** Read the contract's current state for each want (one batched blockTag read each; pass blockTag to pin).
 *  A read that throws is `unreadable` (the node did not answer), never `missing`: a dead RPC must not look like a
 *  permission the owner still has to grant. Addresses are normalised (lowercase) because a pasted address with a wrong
 *  EIP-55 checksum made every read throw "bad address checksum" and watch-allow reported the whole allowlist as missing. */
async function check(contract, wants, { blockTag = 'latest' } = {}) {
  const missing = [];
  const unreadable = [];
  const seen = new Map(); // address+fn -> value (one read per unique check)
  const read = (fn, address) => { return new Promise(($resolveAsync) => { $resolveAsync((() => {
    const norm = ethers.getAddress(address.toLowerCase());
    const k = `${fn}:${norm.toLowerCase()}`;
    if (!seen.has(k)) seen.set(k, Promise.resolve(contract[fn](norm, { blockTag })).catch(() => undefined));
    return seen.get(k);
  })()); }); };
  for (const w of wants) {
    if (w.kind === 'router') {
      const ok = await read('allowedRouters', w.address);
      if (ok === undefined) unreadable.push({ ...w });
      else if (ok !== true) missing.push({ ...w, have: !!ok });
    } else if (w.kind === 'factory') {
      const [ok, fee] = await Promise.all([read('allowedFactories', w.address), read('v2FeeBps', w.address)]);
      if (ok === undefined || fee === undefined) { unreadable.push({ ...w }); continue; }
      const isV2 = w.fee === 'v2' || w.venueKind === 'v2';
      const feeOk = fee === null ? false : (isV2 ? Number(fee) > 0 : Number(fee) === 0);
      if (ok !== true || !feeOk) missing.push({ ...w, have: !!ok, haveFee: fee === null ? null : Number(fee) });
    } else if (w.kind === 'lookup') {
      const mode = await read('v3Lookup', w.address);
      if (mode === undefined) unreadable.push({ ...w });
      else if (mode === null || Number(mode) !== w.mode) missing.push({ ...w, have: mode === null ? null : Number(mode) });
    }
  }
  const detail = unreadable.length
    ? `${unreadable.length} allowlist item(s) could not be read from the chain${missing.length ? ` · ${missing.length} missing` : ''}`
    : missing.length ? `${missing.length} allowlist item(s) missing` : 'every executable venue is allowlisted';
  return { ok: missing.length === 0 && unreadable.length === 0, missing, unreadable, detail };
}

module.exports = { wantsFor, check, READ_ABI };
