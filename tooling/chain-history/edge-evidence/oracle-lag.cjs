// PURPOSE: Oracle lag module or file in chronos-console.
'use strict';
// EDGE EVIDENCE — did the winning trades follow a Chainlink price update, or not?
//
// For every block that carried a candidate arbitrage (a multi-venue flash loan) and for a matched set of control
// blocks with no flash loan, find the number of blocks since the ETH/USD feed last answered. A feed that updates
// and a bot that trades on the update show up as a spike at small lags.
//
// INPUT:  tooling/chain-history/edge-evidence/csv/flashloans.csv; keyless Arbitrum One RPC
// OUTPUT: tooling/chain-history/edge-evidence/csv/oracle.csv and a printed comparison
// OWNER: scout. REVIEWER: auditor (re-derive one lag from the AnswerUpdated blockNumber).
// POLICY: read-only eth_getLogs. Nothing can sign or send.

const fs = require('fs');
const path = require('path');
const { ethers } = require(path.join(__dirname, '../../../ingest/chronos-console/node_modules/ethers'));

const CSV = path.join(__dirname, 'csv');
const WINDOW = { from: 530719000, to: 531079000 };
const RPC = 'https://arb1.arbitrum.io/rpc';
const ETH_USD = '0x639Fe6ab55C921f74e7fac1ee960C0B6293ba612';
const ANSWER = ethers.id('AnswerUpdated(int256,uint256,uint256)');
const hx = (n) => '0x' + Number(n).toString(16);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function rpc(method, params) {
  for (let i = 0; i < 5; i++) {
    try {
      const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(30000) });
      const j = JSON.parse(await r.text());
      if (j.error) { if (/rate|limit|429/i.test(String(j.error.message))) { await sleep(1500 * 2 ** i); continue; } throw new Error(j.error.message); }
      return j.result;
    } catch (e) { if (i === 4) throw e; await sleep(800 * 2 ** i); }
  }
}
function parse(text) {
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true; else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; } else if (c !== '\r') f += c;
  }
  const hdr = rows.shift();
  return rows.filter((r) => r.length === hdr.length).map((r) => Object.fromEntries(hdr.map((h, i) => [h, r[i]])));
}
const quantiles = (v) => {
  const a = v.filter((x) => Number.isFinite(x)).sort((x, y) => x - y);
  if (!a.length) return null;
  const at = (p) => { const h = (a.length - 1) * p, lo = Math.floor(h), hi = Math.ceil(h); return +(a[lo] + (a[hi] - a[lo]) * (h - lo)).toFixed(2); };
  return { n: a.length, p25: at(0.25), median: at(0.5), p75: at(0.75), p90: at(0.9) };
};

(async () => {
  const rows = parse(fs.readFileSync(path.join(CSV, 'flashloans.csv'), 'utf8'));
  const venueCount = (t) => t.venues.split(' ').filter(Boolean).length;
  const winners = [...new Set(rows.filter((t) => venueCount(t) >= 2).map((t) => Number(t.block)))];
  const flashBlocks = new Set(rows.map((t) => Number(t.block)));
  const controls = [];
  for (let i = 0; i < 1000 && controls.length < winners.length; i++) {
    const b = WINDOW.from + Math.floor(Math.random() * (WINDOW.to - WINDOW.from));
    if (!flashBlocks.has(b)) controls.push(b);
  }

  // The proxy in front of the feed does not emit AnswerUpdated; the aggregator behind it does. Ask for both and
  // merge, so a change in that layout cannot turn this measurement into a silent zero.
  const AGG = new ethers.Interface(['function aggregator() view returns (address)']);
  const targets = [ETH_USD.toLowerCase()];
  try {
    const agg = AGG.decodeFunctionResult('aggregator', await rpc('eth_call', [{ to: ETH_USD, data: AGG.encodeFunctionData('aggregator') }, 'latest']))[0];
    targets.push(String(agg).toLowerCase());
    console.log(`feed proxy ${ETH_USD} -> aggregator ${agg}`);
  } catch (e) { console.log('aggregator() unavailable:', String(e.message).slice(0, 80)); }

  const updates = [];
  for (const addr of targets) {
    for (let from = WINDOW.from - 5000; from <= WINDOW.to; from += 30000) {
      const to = Math.min(WINDOW.to, from + 29999);
      const logs = await rpc('eth_getLogs', [{ address: addr, topics: [ANSWER], fromBlock: hx(from), toBlock: hx(to) }]);
      for (const l of logs) updates.push(parseInt(l.blockNumber, 16));
      await sleep(120);
    }
    console.log(`  ${addr}: ${updates.length} answers so far`);
  }
  updates.sort((a, b) => a - b);
  console.log(`ETH/USD answered ${updates.length} times across the window and the 5,000 blocks before it`);
  const lag = (b) => {
    let lo = 0, hi = updates.length - 1, best = null;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (updates[m] <= b) { best = updates[m]; lo = m + 1; } else hi = m - 1; }
    return (best === null || best === undefined) ? null : b - best;
  };
  const W = winners.map((b) => ({ block: b, kind: 'winner', blocks_since_update: lag(b) }));
  const C = controls.map((b) => ({ block: b, kind: 'control', blocks_since_update: lag(b) }));
  fs.writeFileSync(path.join(CSV, 'oracle.csv'), ['block,kind,blocks_since_update', ...[...W, ...C].map((r) => `${r.block},${r.kind},${r.blocks_since_update ?? ''}`)].join('\n') + '\n');
  const wl = W.map((r) => r.blocks_since_update), cl = C.map((r) => r.blocks_since_update);
  const fire = (set, k) => `${set.filter((x) => (x !== null && x !== undefined) && x <= k).length} of ${set.length} (${((100 * set.filter((x) => (x !== null && x !== undefined) && x <= k).length) / set.length).toFixed(0)}%)`;
  console.log(`blocks since the last ETH/USD answer: winner ${JSON.stringify(quantiles(wl))}`);
  console.log(`                                       control ${JSON.stringify(quantiles(cl))}`);
  for (const k of [1, 5, 25, 100]) console.log(`  fired within ${k} block(s): winner ${fire(wl, k)} | control ${fire(cl, k)}`);
})().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });
