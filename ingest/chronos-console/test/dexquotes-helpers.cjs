// PURPOSE: Dexquotes helpers module or file in chronos-console.
'use strict';
// Test-only reader for test/fixtures/dexquotes-arbitrum-42161-2026-11-27.json: raw eth_call replies recorded on
// Arbitrum One (chain 42161) on 2026-11-27, each next to the exact calldata that was sent. It answers ONLY calldata
// that was actually sent on chain. Anything else is recorded as a miss and throws (not a revert), so a wrong token
// order, fee tier, amount, path or address in the engine's quoter has no recorded answer and cannot quietly pass.
// The real counterpart is test/dexquotes.real.test.cjs (the same calldata against a live node, ARB_RPC_URL) and the
// realcheck checks real-quote and venues-real (chronos verify-real).
const FX = require('./fixtures/dexquotes-arbitrum-42161-2026-11-27.json');
const V = require('../lib/venues.cjs');

// The three tokens the recording uses. The calldata tests prove these are the addresses that were sent.
const T = Object.freeze({
  WETH: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1',
  USDC: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', // native USDC
  WBTC: '0x2f2a2543B76A4166549F7aaB2e75Bef0aefC5B0f',
});
const AGGREGATE3 = '0x82ad56cb'; // aggregate3((address,bool,bytes)[])

const key = (to, data) => `${String(to).toLowerCase()}|${String(data).toLowerCase()}`;
const allEntries = () => [...FX.sameBlock.entries, ...FX.v2.entries, ...FX.factories, ...FX.pools, ...FX.reverted, FX.sameBlock.aggregate3];

/** aggregate3 calldata -> [{ target, allowFailure, data }] (read independently of ethers and of lib/batch.cjs) */
function decodeAggregate3Calldata(hex) {
  const h = hex.slice(10); const W = (o) => BigInt('0x' + h.slice(o * 2, o * 2 + 64));
  const arr = Number(W(0)); const n = Number(W(arr)); const base = arr + 32; const out = [];
  for (let i = 0; i < n; i++) {
    const el = base + Number(W(base + i * 32));
    const bo = el + Number(W(el + 64)); const len = Number(W(bo));
    out.push({ target: '0x' + h.slice((el + 12) * 2, (el + 32) * 2), allowFailure: W(el + 32) === 1n, data: '0x' + h.slice((bo + 32) * 2, (bo + 32 + len) * 2) });
  }
  return out;
}

/** the aggregate3 return value (bool success, bytes returnData)[] */
function encodeAggregate3Result(results) {
  const w = (n) => BigInt(n).toString(16).padStart(64, '0');
  const n = results.length; const heads = []; const tails = []; let off = n * 32;
  for (const r of results) {
    const d = r.returnData.slice(2); const len = d.length / 2; const padded = d.padEnd(Math.ceil(len / 32) * 64, '0');
    const t = w(r.success ? 1 : 0) + w(0x40) + w(len) + padded; heads.push(w(off)); tails.push(t); off += t.length / 2;
  }
  return '0x' + w(0x20) + w(n) + heads.join('') + tails.join('');
}

/**
 * A provider for lib/batch.cjs's Batcher: call({ to, data, blockTag }) answers from the recording only. A Multicall3
 * aggregate3 is unpacked and each sub-call answered from its own recorded reply (success flag included). `misses`
 * lists every call the recording does not hold; `posts` counts eth_calls; `blockTags` keeps the pin each one used.
 */
function recordedProvider() {
  const map = new Map(allEntries().map((e) => [key(e.to, e.data), e]));
  const misses = []; const blockTags = [];
  const one = (to, data) => {
    const e = map.get(key(to, data));
    if (!e) { misses.push(`${to} ${String(data).slice(0, 10)}`); const err = new Error(`no recorded response for ${to} ${String(data).slice(0, 10)}`); err.code = 'NO_FIXTURE'; throw err; }
    return e;
  };
  const p = {
    misses, blockTags, posts: 0,
    async call({ to, data, blockTag }) {
      p.posts++; blockTags.push(blockTag);
      if (data.startsWith(AGGREGATE3) && !map.has(key(to, data))) {
        const subs = decodeAggregate3Calldata(data);
        return encodeAggregate3Result(subs.map((s) => { const e = one(s.target, s.data); return { success: e.success, returnData: e.result }; }));
      }
      const e = one(to, data);
      if (e.success === false) { const err = new Error('execution reverted'); err.code = 'CALL_EXCEPTION'; err.data = e.result; throw err; }
      return e.result;
    },
  };
  return p;
}

/** The engine's own venue entries (venues.json) for the four venues the recording covers. */
function venue(id) { const v = V.loadList().find((x) => x.id === id); if (!v) throw new Error(`venues.json has no ${id}`); return v; }

/** A market shaped like lib/chain.cjs discoverMarkets builds it, from venues.json, for one recorded quote. */
function marketOf(e) {
  const v = venue(e.venue);
  const pair = [T[e.tokenIn].toLowerCase(), T[e.tokenOut].toLowerCase()].sort();
  if (v.kind === 'v3') return { id: `${v.id}:${e.fee}:rec`, venueId: v.id, kind: 'v3', fee: e.fee, pair, executable: v.executable, router: v.router, quoter: v.quoter, factory: v.factory };
  return { id: `${v.id}:rec`, venueId: v.id, kind: 'v2', fee: 0, pair, executable: v.executable, router: v.router, factory: v.factory };
}
const legOf = (e) => ({ tokenIn: T[e.tokenIn], tokenOut: T[e.tokenOut], amountIn: BigInt(e.amountIn) });

module.exports = { FX, T, recordedProvider, decodeAggregate3Calldata, encodeAggregate3Result, venue, marketOf, legOf };
