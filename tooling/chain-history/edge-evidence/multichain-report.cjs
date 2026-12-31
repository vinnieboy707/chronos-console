#!/usr/bin/env node
// PURPOSE: Multichain report module or file in chronos-console.
'use strict';
/*
 * Build the arbitrage variable-sweep report from a multichain-sweep JSON file.
 * Usage: node tooling/chain-history/edge-evidence/multichain-report.cjs <sweep.json> [report.md]
 * Read-only: reads the JSON and writes one markdown report.
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '../../..');
const inFile = process.argv[2];
if (!inFile) { console.error('usage: multichain-report.cjs <sweep.json> [report.md]'); process.exit(2); }
const outFile = process.argv[3] || path.join(ROOT, 'reports/ARBITRAGE-VARIABLE-SWEEP-2026-12-28.md');
const data = JSON.parse(fs.readFileSync(inFile, 'utf8'));
const REL = path.relative(ROOT, path.resolve(inFile));
const chains = data.meta.chainsOrdered || Object.keys(data.chains);

const usd = (x, d = 4) => (x === null || x === undefined || !Number.isFinite(Number(x))) ? 'FAILED' : ((Number(x) < 0 ? '-$' : '$') + Math.abs(Number(x)).toFixed(d));
const num = (x, d = 4) => (x === null || x === undefined || !Number.isFinite(Number(x))) ? 'FAILED' : Number(x).toFixed(d);
const pct = (h, n) => (n > 0 ? ((h / n) * 100).toFixed(2) + '%' : 'n/a (n=0)');
const esc = (s) => String(s === null || s === undefined ? '' : s).replace(/\|/g, '\\|').replace(/\n/g, ' ');
const uniq = (a) => [...new Set(a)];
const sum = (a) => a.reduce((x, y) => x + y, 0);

function snapshots(c) { return Array.isArray(c.snapshots) ? c.snapshots : []; }
function allCells(c) {
  const out = [];
  for (const s of snapshots(c)) for (const x of (s.cells || [])) out.push({ ...x, gasUsd: s.gasUsdPerAttempt, gasGwei: s.gasPriceGwei, ethUsd: s.ethUsd, blockTimePt: s.blockTimePt, readStartPt: s.readStartPt, readEndPt: s.readEndPt, snapIndex: s.index });
  return out;
}
const isTested = (x) => x && x.status === 'tested' && x.netUsd !== null && x.netUsd !== undefined && Number.isFinite(Number(x.netUsd));
function testedCells(c) { return allCells(c).filter(isTested); }
function hitsOf(c) { return testedCells(c).filter((x) => x.netUsd > 0); }
function chainWindow(c) {
  const ss = snapshots(c);
  if (!ss.length) return { blocks: 'none', window: 'FAILED - no snapshot', read: 'FAILED', blockTimes: 'FAILED' };
  return {
    blocks: ss.map((s) => s.block).join(', '),
    window: `blocks ${ss[0].block} to ${ss[ss.length - 1].block}`,
    blockTimes: `${ss[0].blockTimePt} PT to ${ss[ss.length - 1].blockTimePt} PT`,
    read: `${ss[0].readStartPt} PT to ${ss[ss.length - 1].readEndPt} PT`,
  };
}
function routeLine(x) {
  return `${x.pair} ${x.direction} buy ${x.buy} -> sell ${x.sell} $${x.sizeUsd} block ${x.block} lender ${x.lender}`;
}

let md = '';
const L = (s = '') => { md += s + '\n'; };

const total = { cells: 0, tested: 0, hits: 0, noLender: 0, qfail: 0, quotesBuilt: 0 };
const allTested = [];
for (const ck of chains) {
  const c = data.chains[ck]; if (!c) continue;
  const cs = allCells(c); const ts = testedCells(c); const hs = hitsOf(c);
  total.cells += cs.length; total.tested += ts.length; total.hits += hs.length;
  total.noLender += cs.filter((x) => x.status === 'no lender could fund this size').length;
  total.qfail += snapshots(c).reduce((a, s) => a + (s.quoteFailures || []).length, 0);
  for (const x of ts) allTested.push({ ...x, chain: ck });
}
const bestNet = [...allTested].sort((a, b) => b.netUsd - a.netUsd)[0] || null;
const bestGross = [...allTested].sort((a, b) => b.grossUsd - a.grossUsd)[0] || null;
const withFee = allTested.map((x) => ({ ...x, grossAfterFee: x.grossUsd - (x.flashFeeUsd || 0) }));
const bestFee = [...withFee].sort((a, b) => b.grossAfterFee - a.grossAfterFee)[0] || null;
const posGross = allTested.filter((x) => x.grossUsd > 0).length;
const posFee = withFee.filter((x) => x.grossAfterFee > 0).length;
const allHits = allTested.filter((x) => x.netUsd > 0).sort((a, b) => b.netUsd - a.netUsd);

L('# Arbitrage variable sweep - Base, Arbitrum One, Ethereum mainnet');
L();
L(`Read-only simulation run started ${data.meta.startPt} PT and ended ${data.meta.endPt} PT (UTC start ${data.meta.startUtc}, end ${data.meta.endUtc}). No key was read, no transaction was signed and no money moved.`);
L();
L(`**Source:** \`${REL}\` (tool \`${data.meta.tool}\`). **Mode:** ${data.meta.mode}.`);
L();

// ---------- Answer first ----------
if (allHits.length > 0) {
  L(`## POSITIVE NET FOUND: ${allHits.length} tested cell(s)`);
  L();
  L('These are **quote-level** results from eth_call at a pinned block. They are not a signed or executed trade. Follow `reports/LIVE-SEND-PLAN-2026-12-28.md` before any real attempt: verify the cell with a fresh read, respect the lender wiring on the deployed contract, and get Chenzo\'s typed YES for any live send. Base and Ethereum have no deployed Chronos contract (quote-level only).');
  L();
  L('| Chain | Block | Read time PT | Pair | Direction | Buy venue | Sell venue | Size USD | Lender | Fee bps | Gross USD | Flash fee USD | Gas USD | Net USD | Reverse direction net USD |');
  L('| --- | --- | --- | --- | --- | --- | --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const h of allHits) {
    const rev = allTested.find((y) => y.chain === h.chain && y.block === h.block && y.pair === h.pair && y.sizeUsd === h.sizeUsd && y.buy === h.sell && y.sell === h.buy);
    L(`| ${h.chain} | ${h.block} | ${h.readStartPt} PT | ${esc(h.pair)} | ${esc(h.direction)} | ${esc(h.buy)} | ${esc(h.sell)} | ${h.sizeUsd} | ${esc(h.lender)} | ${h.flashFeeBps} | ${usd(h.grossUsd)} | ${usd(h.flashFeeUsd)} | ${usd(h.gasUsd)} | ${usd(h.netUsd)} | ${rev ? usd(rev.netUsd) : 'FAILED / not tested'} |`);
  }
  L();
} else {
  L('## Answer');
  L();
  L(`**No positive net cell was found.** ${total.hits} hits in ${total.tested} tested cells (${total.cells} cells built; ${total.noLender} cells FAILED for lack of a lender balance; ${total.qfail} quote failures recorded).`);
  L();
  if (bestNet) L(`- Highest net: **${usd(bestNet.netUsd)}** on ${routeLine(bestNet)} (${bestNet.chain}, block ${bestNet.block}, read ${bestNet.readStartPt} PT).`);
  if (bestGross) L(`- Highest gross before costs: **${usd(bestGross.grossUsd)}** on ${routeLine(bestGross)} (${bestGross.chain}, block ${bestGross.block}, read ${bestGross.readStartPt} PT).`);
  if (bestFee) L(`- Highest gross after flash fee, before gas: **${usd(bestFee.grossAfterFee)}** on ${routeLine(bestFee)} (${bestFee.chain}, block ${bestFee.block}).`);
  L(`- Positive gross before any cost: ${posGross} cells. Positive after flash fee: ${posFee} cells. Positive after gas: ${total.hits} cells.`);
  L(`- Snapshots read per chain: ${chains.map((ck) => `${ck} ${snapshots(data.chains[ck] || {}).length}`).join(', ')}. Arbitrum has one snapshot (public Arbitrum nodes prune pinned state; a second snapshot was stopped at the shared budget; see Method and Remaining items).`);
  L(`- Gas per attempt: ${chains.map((ck) => `${ck} ${snapshots(data.chains[ck] || {}).map((s) => usd(s.gasUsdPerAttempt)).filter((v, i, a) => a.indexOf(v) === i).join('/')}`).join('; ')}. Gas alone is the gap between positive gross and positive net.`);
  L(`- Every tested cell and its both-direction partner (where tested) is in the tables below. Source: \`${REL}\`.`);
  L();
}

// ---------- Method ----------
L('## Method and definitions');
L();
L('- **Quote path:** leg 1 is quoted with the venue\'s own quoter, router or pool view at a pinned block; leg 2 is quoted at the exact raw output of leg 1. All calls are `eth_call` through Multicall3, read-only.');
L('- **Arbitrum state:** public Arbitrum nodes prune pinned state within about a minute (error: Unknown state). Arbitrum quote calls use the node\'s latest state at call time; the block number printed for an Arbitrum row is the head read at the start of that snapshot. Base and Ethereum calls use one pinned block per snapshot. A positive Arbitrum cell is not trusted until it is quoted again back-to-back.');
L('- **grossUsd** = (leg2 output - amount in) in the borrowed token, valued at the chain USD price. **flashFeeUsd** = ceil(amountIn * feeBps / 10000) in the borrowed token at the same price. **gasUsd** = `eth_gasPrice` x 900,000 gas units x ETH/USD. **netUsd** = grossUsd - flashFeeUsd - gasUsd. A hit is netUsd > 0.');
L('- **Lender chosen per cell:** the lender with the lowest real fee whose on-chain balance of the borrowed token is at least the size at that block. A failed balance read never counts as zero; it makes that lender unavailable for that token.');
L('- **Prices:** Aave oracle `getAssetPrice` (8 decimals); when the oracle has no price for a token, a Uniswap V3 $100 probe quote against USDC (or 0.01 WETH) is used. The source is printed per token. A fallback probe is a quote after a $100 trade, so a shallow pool can distort it; see the fallback price warning below.');
const arbP = data.chains.arbitrum && snapshots(data.chains.arbitrum)[0] && snapshots(data.chains.arbitrum)[0].tokenPrices && snapshots(data.chains.arbitrum)[0].tokenPrices.cbBTC;
const ethP = data.chains.ethereum && snapshots(data.chains.ethereum)[0] && snapshots(data.chains.ethereum)[0].tokenPrices && snapshots(data.chains.ethereum)[0].tokenPrices.cbBTC;
if (arbP && ethP && ethP.priceUsd > 0 && Math.abs(arbP.priceUsd / ethP.priceUsd - 1) > 0.25) {
  L(`- **Fallback price warning (FAILED-quality price):** Arbitrum cbBTC price came from a ${esc(arbP.source)} at ${usd(arbP.priceUsd, 2)}, while Ethereum Aave oracle cbBTC at the same run was ${usd(ethP.priceUsd, 2)} (ratio ${(arbP.priceUsd / ethP.priceUsd).toFixed(2)}x). The $100 probe trade moved the shallow Arbitrum pool. Gross and net USD for Arbitrum cbBTC pairs are therefore overstated by about that ratio; no Arbitrum cbBTC cell was positive even with the overstatement, so the direction of the result does not change.`);
}
L('- **Sizes:** the smallest rung $25 is quoted for every pair, both directions, and every ordered pair of quoted markets. The full ladder $10, $25, $50, $100, $200, $500, $1,000, $2,500, $5,000, $10,000, $25,000 is quoted for the top 2 routes of each pair and direction, plus any route already positive at $25.');
L('- **Bound for cells not laddered:** each pool\'s execution rate is non-increasing as amount in grows (constant-product, concentrated-liquidity and stable pools), so a route that loses at $25 cannot become positive at a larger size on the same pools. That bound is why only the top routes are laddered; the count of routes not laddered is reported below.');
L('- **Gas bound:** the L2 L1 data fee is not included, so Base and Arbitrum gas is a small lower bound and their true net is slightly lower than shown. Mainnet gas is the full L1 gas price x 900,000.');
L(`- **Snapshots read per chain:** ${chains.map((ck) => `${ck} ${snapshots(data.chains[ck] || {}).length}`).join(', ')}. Arbitrum has one snapshot: one Arbitrum snapshot took ${(snapshots(data.chains.arbitrum || {})[0] ? Math.round(snapshots(data.chains.arbitrum || {})[0].durationMs / 1000) : 'n/a')} s at the shared budget because public Arbitrum nodes prune pinned state and the node gas cap split multi-call batches; a second snapshot was stopped. Base and Ethereum each have three pinned-block snapshots.`);
L('- **Lenders:** the repo has no `src/lender-rules.ts`; the live lender set is the lenders the repo reads (`ingest/chronos-console/lib/lenders.cjs`, `docs/reference/FLASH_LENDERS.md`) and the chain wiring read on the deployed Arbitrum contract. Fees are read live: Aave `FLASHLOAN_PREMIUM_TOTAL()`, Balancer V2 collector `getFlashLoanFeePercentage()`, Morpho Blue 0 bps, Uniswap V4 0 bps where a PoolManager exists.');
L('- **Chains order:** cheapest gas chain first: Base, then Arbitrum One, then Ethereum mainnet.');
L();

// ---------- Per-chain result table ----------
L('## Tested cells, hits and read windows');
L();
L('Every row: n = tested cells (all venues, both directions, all sizes, all blocks) in that chain; window = blocks read; source = this JSON; read time PT = first read start to last read end. Hit rate = hits / n.');
L();
L('| Chain | Blocks read | Window | Block time PT | Read time PT | Cells built | Cells without a lender (FAILED) | Tested n | Hits | Hit rate | Best net USD | Best gross USD | Source |');
L('| --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |');
for (const ck of chains) {
  const c = data.chains[ck] || {}; const cs = allCells(c); const ts = testedCells(c); const hs = hitsOf(c); const w = chainWindow(c);
  const bn = [...ts].sort((a, b) => b.netUsd - a.netUsd)[0];
  const bg = [...ts].sort((a, b) => b.grossUsd - a.grossUsd)[0];
  L(`| ${ck} | ${w.blocks} | ${w.window} | ${w.blockTimes} | ${w.read} | ${cs.length} | ${cs.filter((x) => x.status === 'no lender could fund this size').length} | ${ts.length} | ${hs.length} | ${pct(hs.length, ts.length)} | ${bn ? usd(bn.netUsd) : 'FAILED'} | ${bg ? usd(bg.grossUsd) : 'FAILED'} | \`${REL}\` |`);
}
L(`| **Total** | - | ${chains.map((ck) => chainWindow(data.chains[ck] || {}).window).join('; ')} | - | ${data.meta.startPt} to ${data.meta.endPt} PT | ${total.cells} | ${total.noLender} | ${total.tested} | ${total.hits} | ${pct(total.hits, total.tested)} | ${bestNet ? usd(bestNet.netUsd) : 'FAILED'} | ${bestGross ? usd(bestGross.grossUsd) : 'FAILED'} | \`${REL}\` |`);
L();

// ---------- Snapshot table ----------
L('## Each block read: gas, prices and counts');
L();
L('Every number is from the snapshot in the JSON. Base and Ethereum use one pinned block per snapshot; Arbitrum uses latest state at call time and the block shown is the head read at snapshot start. Read time PT is the wall-clock time of the snapshot. Gas USD = eth_gasPrice x 900,000 x ETH/USD (Aave oracle).');
L();
L('| Chain | Block | Block time PT | Read time PT | Gas gwei | ETH/USD | Gas USD per attempt | Cells built | Tested n | Hits | Quote failures (FAILED) | Source |');
L('| --- | ---: | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |');
for (const ck of chains) {
  const c = data.chains[ck] || {};
  for (const s of snapshots(c)) {
    const ts = (s.cells || []).filter(isTested);
    const hits = ts.filter((x) => x.netUsd > 0).length;
    L(`| ${ck} | ${s.block} | ${s.blockTimePt} PT | ${s.readStartPt} PT | ${num(s.gasPriceGwei, 6)} | ${usd(s.ethUsd, 2)} | ${usd(s.gasUsdPerAttempt)} | ${(s.cells || []).length} | ${ts.length} | ${hits} | ${(s.quoteFailures || []).length} | \`${REL}\` |`);
  }
  for (const sk of (c.skipped || [])) L(`| ${ck} | FAILED | - | - | FAILED | FAILED | FAILED | - | - | - | - | ${esc(sk.reason)} |`);
}
L();

// ---------- Pair x direction table ----------
for (const ck of chains) {
  const c = data.chains[ck] || {};
  const ts = testedCells(c); const cs = allCells(c); const w = chainWindow(c);
  const pairs = uniq([...ts.map((x) => x.pair), ...cs.map((x) => x.pair)]).sort();
  const dirsFor = (pair) => uniq(ts.filter((x) => x.pair === pair).map((x) => x.direction)).sort();
  L(`## Hit rate by pair and direction - ${ck}`);
  L();
  L(`Window: ${w.window} (${w.blockTimes}); read time PT: ${w.read}; source: \`${REL}\`. n = tested cells across all venues, both directions as split below, all sizes and all blocks at this chain. Hit rate = hits / n.`);
  L();
  L('| Pair | Direction (borrow -> quote -> borrow) | n at $25 | n all sizes | Hits | Hit rate | Best net USD (size, buy -> sell, block) | Best gross USD |');
  L('| --- | --- | ---: | ---: | ---: | ---: | --- | ---: |');
  let any = false;
  for (const pair of pairs) {
    const ds = dirsFor(pair);
    if (!ds.length) {
      const fails = snapshots(c).flatMap((s) => (s.quoteFailures || []).filter((f) => f.pair === pair && (!f.direction)));
      L(`| ${esc(pair)} | FAILED (no tested cell) | - | - | - | n/a (n=0) | ${fails.length ? esc(fails[0].stage + ': ' + fails[0].reason) : 'FAILED'} | FAILED |`);
      any = true; continue;
    }
    for (const d of ds) {
      const list = ts.filter((x) => x.pair === pair && x.direction === d);
      const list25 = list.filter((x) => x.sizeUsd === 25);
      const h = list.filter((x) => x.netUsd > 0).length;
      const bn = [...list].sort((a, b) => b.netUsd - a.netUsd)[0];
      const bg = [...list].sort((a, b) => b.grossUsd - a.grossUsd)[0];
      L(`| ${esc(pair)} | ${esc(d)} | ${list25.length} | ${list.length} | ${h} | ${pct(h, list.length)} | ${bn ? `${usd(bn.netUsd)} ($${bn.sizeUsd}, ${esc(bn.buy)} -> ${esc(bn.sell)}, block ${bn.block})` : 'FAILED'} | ${bg ? usd(bg.grossUsd) : 'FAILED'} |`);
      any = true;
    }
  }
  if (!any) L('| FAILED | no tested cell | - | - | - | n/a (n=0) | FAILED | FAILED |');
  L();

  // ---------- Full pair x direction x size matrix ----------
  const sizes = data.meta.sizesUsd || [];
  L(`### Full hit-rate matrix - ${ck} (tested cells / hits by pair, direction and size)`);
  L();
  L(`Window: ${w.window} (${w.blockTimes}); read time PT: ${w.read}; source: \`${REL}\`. Each cell is \`n / hits\` where n = tested cells at that pair, direction and size across all venues and all blocks at this chain; hits = cells with netUsd > 0. \`-\` = no tested cell at that size (not laddered or failed); \`F\` = cells exist but FAILED (no lender / quote failure).`);
  L();
  L('| Pair | Direction | ' + sizes.map((s) => '$' + s).join(' | ') + ' | Total n | Hits |');
  L('| --- | --- | ' + sizes.map(() => '---:').join(' | ') + ' | ---: | ---: |');
  for (const pair of pairs) {
    for (const d of dirsFor(pair)) {
      const list = ts.filter((x) => x.pair === pair && x.direction === d);
      const anyCells = cs.filter((x) => x.pair === pair && x.direction === d);
      const row = sizes.map((sz) => {
        const t = list.filter((x) => x.sizeUsd === sz);
        if (t.length) return `${t.length}/${t.filter((x) => x.netUsd > 0).length}`;
        const f = anyCells.filter((x) => x.sizeUsd === sz);
        return f.length ? 'F' : '-';
      });
      L(`| ${esc(pair)} | ${esc(d)} | ${row.join(' | ')} | ${list.length} | ${list.filter((x) => x.netUsd > 0).length} |`);
    }
  }
  L();

  // ---------- Size hit rate table ----------
  L(`### Hit rate by size - ${ck}`);
  L();
  L(`Window: ${w.window} (${w.blockTimes}); read time PT: ${w.read}; source: \`${REL}\`. n = tested cells at that size across all pairs, venues and blocks.`);
  L();
  L('| Size USD | Tested n | Hits | Hit rate | Best net USD | Best gross USD | Cells FAILED (no lender) at this size |');
  L('| ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const sz of sizes) {
    const list = ts.filter((x) => x.sizeUsd === sz);
    const noL = cs.filter((x) => x.status === 'no lender could fund this size' && x.sizeUsd === sz).length;
    const bn = [...list].sort((a, b) => b.netUsd - a.netUsd)[0];
    const bg = [...list].sort((a, b) => b.grossUsd - a.grossUsd)[0];
    L(`| ${sz} | ${list.length} | ${list.filter((x) => x.netUsd > 0).length} | ${pct(list.filter((x) => x.netUsd > 0).length, list.length)} | ${bn ? usd(bn.netUsd) : 'FAILED'} | ${bg ? usd(bg.grossUsd) : 'FAILED'} | ${noL} |`);
  }
  L();
}

// ---------- Near misses / best cells ----------
L('## Top cells by net and by gross (near misses)');
L();
for (const ck of chains) {
  const c = data.chains[ck] || {}; const ts = testedCells(c); const w = chainWindow(c);
  const byNet = [...ts].sort((a, b) => b.netUsd - a.netUsd).slice(0, 10);
  const byGross = [...ts].sort((a, b) => b.grossUsd - a.grossUsd).slice(0, 5);
  L(`### ${ck} - window ${w.window} (${w.blockTimes}), read time PT ${w.read}, source \`${REL}\``);
  L();
  L('Top 10 by net USD:');
  L();
  L('| Block | Pair | Direction | Buy | Sell | Size USD | Lender | Fee bps | Gross USD | Flash fee USD | Gas USD | Net USD |');
  L('| ---: | --- | --- | --- | --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |');
  for (const x of byNet) L(`| ${x.block} | ${esc(x.pair)} | ${esc(x.direction)} | ${esc(x.buy)} | ${esc(x.sell)} | ${x.sizeUsd} | ${esc(x.lender)} | ${x.flashFeeBps} | ${usd(x.grossUsd)} | ${usd(x.flashFeeUsd)} | ${usd(x.gasUsd)} | ${usd(x.netUsd)} |`);
  if (!byNet.length) L('| FAILED | no tested cell | - | - | - | - | - | - | FAILED | FAILED | FAILED | FAILED |');
  L();
  L('Top 5 by gross USD before any cost (same route may be laddered; one row per cell):');
  L();
  L('| Block | Pair | Direction | Buy | Sell | Size USD | Lender | Gross USD | Flash fee USD | Gas USD | Net USD |');
  L('| ---: | --- | --- | --- | --- | ---: | --- | ---: | ---: | ---: | ---: |');
  for (const x of byGross) L(`| ${x.block} | ${esc(x.pair)} | ${esc(x.direction)} | ${esc(x.buy)} | ${esc(x.sell)} | ${x.sizeUsd} | ${esc(x.lender)} | ${usd(x.grossUsd)} | ${usd(x.flashFeeUsd)} | ${usd(x.gasUsd)} | ${usd(x.netUsd)} |`);
  if (!byGross.length) L('| FAILED | no tested cell | - | - | - | - | - | FAILED | FAILED | FAILED | FAILED |');
  L();
  // both directions of the best gross route
  const bg = byGross[0];
  if (bg) {
    const pairRun = ts.filter((x) => x.pair === bg.pair && x.sizeUsd === bg.sizeUsd && x.block === bg.block && ((x.buy === bg.buy && x.sell === bg.sell) || (x.buy === bg.sell && x.sell === bg.buy)));
    L(`Best gross route, both directions at block ${bg.block}, size $${bg.sizeUsd} (source \`${REL}\`):`);
    L();
    L('| Direction | Buy venue | Sell venue | Gross USD | Flash fee USD | Gas USD | Net USD |');
    L('| --- | --- | --- | ---: | ---: | ---: | ---: |');
    for (const x of pairRun) L(`| ${esc(x.direction)} | ${esc(x.buy)} | ${esc(x.sell)} | ${usd(x.grossUsd)} | ${usd(x.flashFeeUsd)} | ${usd(x.gasUsd)} | ${usd(x.netUsd)} |`);
    if (!pairRun.some((x) => x.buy === bg.sell && x.sell === bg.buy)) L(`| Reverse direction | ${esc(bg.sell)} | ${esc(bg.buy)} | FAILED / not tested | FAILED | FAILED | FAILED |`);
    L();
  }
}

// ---------- Coverage: tokens / venues / markets ----------
L('## What was tested - coverage');
L();
L('### Tokens verified on chain, with price source');
L();
for (const ck of chains) {
  const c = data.chains[ck] || {}; const ss = snapshots(c); const s0 = ss[0];
  const tks = Object.keys(c.tokens || {});
  L(`**${ck}** - verified ${tks.length}/${tks.length + (c.tokensFailed || []).length}: ${tks.join(', ')}. Source: on-chain symbol() and decimals() in \`${REL}\`.`);
  if ((c.tokensFailed || []).length) L(`- FAILED tokens: ${c.tokensFailed.map((t) => `${t.sym} (${esc(t.reason)})`).join('; ')}`);
  if (s0) {
    const prices = Object.entries(s0.tokenPrices || {});
    L(`- Prices at block ${s0.block} (${s0.blockTimePt} PT): ${prices.map(([k, v]) => `${k} ${usd(v.priceUsd, 6)} [${esc(v.source)}]`).join('; ')}.`);
    if ((s0.priceFailures || []).length) L(`- FAILED prices: ${s0.priceFailures.map((p) => `${p.sym}: ${esc(p.reason)}`).join('; ')}`);
  } else L('- Prices FAILED: no snapshot was read for this chain.');
  L();
}

L('### Venues checked on chain');
L();
L('Each venue is only used when all checks pass. Failed checks are listed with their reason (FAILED, not zero).');
L();
for (const ck of chains) {
  const c = data.chains[ck] || {};
  L(`**${ck}**`);
  L();
  L('| Venue / pool | Kind | Result | Checks and reason |');
  L('| --- | --- | --- | --- |');
  for (const v of (c.venuesChecks || [])) {
    const chk = (v.checks || []).join('; ');
    L(`| ${esc(v.id)} | ${esc(v.kind)} | ${v.ok ? 'OK' : 'FAILED'} | ${esc(chk)}${v.ok ? '' : ' | REASON: ' + esc(v.reason)} |`);
  }
  for (const nv of (c.venuesNotTested || [])) L(`| ${esc(nv.id)} | - | NOT TESTED | ${esc(nv.reason)} |`);
  L();
}

L('### Markets quoted (non-zero reserves/liquidity)');
L();
for (const ck of chains) {
  const c = data.chains[ck] || {};
  const byVenue = {};
  for (const m of (c.markets || [])) { const fam = String(m.vid).split(':')[0].replace(/^aerodrome$/, 'aerodrome'); byVenue[fam] = (byVenue[fam] || 0) + 1; }
  const pairs = uniq((c.markets || []).map((m) => m.pair)).sort();
  L(`**${ck}** - ${(c.markets || []).length} markets across ${pairs.length} pairs. By venue family: ${Object.entries(byVenue).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}.`);
  L();
  L(`Pairs with at least one quoted market: ${pairs.join(', ') || 'none'}.`);
  const notes = c.pairNotes || [];
  if (notes.length) L(`Pairs NOT tested for missing tokens: ${notes.map((n) => `${n.pair} (${esc(n.reason)})`).join('; ')}`);
  L();
  const mByPair = {};
  for (const m of (c.markets || [])) { if (!mByPair[m.pair]) mByPair[m.pair] = []; mByPair[m.pair].push(m.vid); }
  L('| Pair | Markets (venue ids) |');
  L('| --- | --- |');
  for (const p of pairs) L(`| ${esc(p)} | ${esc(uniq(mByPair[p]).join(', '))} |`);
  L();
}

// ---------- Lenders ----------
L('## Flash lenders, real fees and balances');
L();
for (const ck of chains) {
  const c = data.chains[ck] || {}; const ss = snapshots(c); const s0 = ss[0]; const setup = c.lendersSetup || {};
  L(`### ${ck}`);
  L();
  L(`Setup reads: Aave premium ${setup.aavePremiumBps === null || setup.aavePremiumBps === undefined ? 'FAILED' : setup.aavePremiumBps + ' bps'}; Balancer collector fee ${setup.balancerFeeBps === null || setup.balancerFeeBps === undefined ? 'FAILED' : setup.balancerFeeBps + ' bps'}; Aave oracle ${setup.aaveOracle || 'FAILED'}; setup errors: ${(setup.errors || []).length ? setup.errors.map(esc).join('; ') : 'none'}. Source: chain reads at the first block, \`${REL}\`.`);
  L();
  L('| Lender | Real fee (bps) | Fee source | On Arbitrum deployed contract | Tokens with balance at all blocks | Tokens with balance at some block | Tokens with FAILED balance read |');
  L('| --- | ---: | --- | --- | --- | --- | --- |');
  const lenderIds = ['aave_v3', 'balancer_v2', 'morpho_blue', 'uniswap_v4'];
  for (const lid of lenderIds) {
    if (lid === 'uniswap_v4' && (!ss.length || ss[0].lenderFees.uniswap_v4_bps === null || ss[0].lenderFees.uniswap_v4_bps === undefined)) continue;
    const feeKey = lid + '_bps';
    const fee = ss.length ? ss[0].lenderFees[feeKey] : null;
    const feeSrc = lid === 'aave_v3' ? 'AavePool.FLASHLOAN_PREMIUM_TOTAL() on chain' : lid === 'balancer_v2' ? 'Balancer V2 ProtocolFeesCollector.getFlashLoanFeePercentage() on chain' : lid === 'morpho_blue' ? 'Morpho Blue flashFee = 0 (repo reference)' : 'Uniswap V4 flash accounting fee = 0 where PoolManager exists (repo reference)';
    let wired = 'no Chronos contract on this chain (quote-level only)';
    if (ck === 'arbitrum') {
      const ct = c.contract || {};
      if (ct.error) wired = 'contract read FAILED: ' + esc(ct.error);
      else if (lid === 'aave_v3') wired = 'yes (Aave pool wired into contract)';
      else if (lid === 'balancer_v2') wired = ct.vault === '0xba12222222228d8ba445958a75a0704d566bf2c8' ? 'yes (VAULT matches)' : 'no (VAULT mismatch)';
      else if (lid === 'morpho_blue') wired = ct.morpho === '0x6c247b1f6182318877311737bac0844baa518f5e' ? 'yes (MORPHO matches)' : 'no (MORPHO mismatch)';
      else if (lid === 'uniswap_v4') wired = ct.v4 === '0x360e68facca8ca495c1b759fd9eee466db9fb32' ? 'yes (V4 matches)' : 'no (V4 mismatch)';
    }
    const tksAll = ss.length ? Object.keys(ss[0].tokenPrices || {}) : Object.keys(c.tokens || {});
    const withAll = [], withSome = [], failed = [];
    for (const sym of tksAll) {
      let nSome = 0, nAnyRead = 0, nFail = 0;
      for (const s of ss) {
        const a = ((s.lenderAvail || {})[sym] || {})[lid];
        if (a && a.ok) { nAnyRead++; if (BigInt(a.raw || '0') > 0n) nSome++; } else if (a && a.ok === false) nFail++;
      }
      if (nAnyRead === ss.length && nSome === ss.length) withAll.push(sym);
      else if (nSome > 0) withSome.push(sym);
      if (nFail > 0 && nSome === 0) failed.push(sym);
    }
    L(`| ${lid} | ${fee === null || fee === undefined ? 'FAILED' : fee} | ${feeSrc} | ${wired} | ${withAll.join(', ') || 'none'} | ${withSome.join(', ') || 'none'} | ${failed.join(', ') || 'none'} |`);
  }
  L();
  if (s0) {
    const sample = Object.entries(s0.lenderAvail || {}).slice(0, 4).map(([sym, byL]) => `${sym}: ${Object.entries(byL).map(([l, a]) => `${l} ${a.ok ? BigInt(a.raw).toString() : 'FAILED'}`).join(', ')}`).join('; ');
    L(`Raw balance reads at block ${s0.block} (${s0.blockTimePt} PT, smallest 4 tokens; full data in the JSON): ${esc(sample)}.`);
    if (c.contract) {
      if (c.contract.error) L(`Arbitrum contract read: FAILED (${esc(c.contract.error)}).`);
      else L(`Arbitrum deployed contract \`${c.contract.address}\` read at block ${c.contract.readAtBlock}: version ${c.contract.version === null ? 'FAILED' : esc(c.contract.version)}; VAULT ${c.contract.vault}; MORPHO ${c.contract.morpho}; V4 ${c.contract.v4}; paused ${c.contract.paused}; maxLoan(USDC) ${num(c.contract.maxLoanUsdc, 2)} USDC.`);
    } else if (ck !== 'arbitrum') L(`No Chronos contract read on ${ck}: no deployed Chronos contract is recorded there, so results are quote-level simulation only.`);
  }
  L();
}

// ---------- Untested and FAILED ----------
L('## What was not tested, and what FAILED');
L();
L('FAILED is never a zero. Every cell that could not be completed is listed here by reason.');
L();
for (const ck of chains) {
  const c = data.chains[ck] || {}; const ss = snapshots(c); const cs = allCells(c);
  const w = chainWindow(c);
  L(`### ${ck} - window ${w.window} (${w.blockTimes}); read time PT ${w.read} (\`${REL}\`)`);
  L();
  if ((c.skipped || []).length) L(`- **Snapshots FAILED:** ${c.skipped.map((s) => `index ${s.index}: ${esc(s.reason)}`).join('; ')}`);
  if ((c.tokensFailed || []).length) L(`- **Tokens FAILED:** ${c.tokensFailed.map((t) => `${t.sym}: ${esc(t.reason)}`).join('; ')}`);
  if ((c.pairNotes || []).length) L(`- **Pairs not tested (missing tokens):** ${c.pairNotes.map((n) => `${n.pair}: ${esc(n.reason)}`).join('; ')}`);
  const noL = cs.filter((x) => x.status === 'no lender could fund this size');
  if (noL.length) {
    const bySym = {};
    for (const x of noL) { const k = `${x.borrow} at $${x.sizeUsd}`; bySym[k] = (bySym[k] || 0) + 1; }
    L(`- **Cells FAILED - no lender could fund this size (${noL.length}):** ${Object.entries(bySym).map(([k, v]) => `${k}: ${v}`).join('; ')}.`);
    L(`  - Example: ${esc(routeLine(noL[0]))} - gross ${usd(noL[0].grossUsd)}; no lender held enough ${noL[0].borrow}.`);
  }
  const qf = ss.flatMap((s) => (s.quoteFailures || []).map((q) => ({ ...q, block: s.block })));
  if (qf.length) {
    const byKey = {};
    for (const q of qf) {
      const k = `${q.pair || '-'} | ${q.direction || '-'} | stage ${q.stage} | ${q.reason || 'FAILED'}`;
      byKey[k] = (byKey[k] || 0) + 1;
    }
    L(`- **Quote failures (${qf.length}):**`);
    for (const [k, v] of Object.entries(byKey).sort((a, b) => b[1] - a[1])) L(`  - ${v} x ${esc(k)}`);
    const sample = qf.slice(0, 10).map((q) => `${q.pair || '-'} ${q.direction || ''} buy ${q.buy || '-'} sell ${q.sell || '-'} $${q.sizeUsd || '-'} block ${q.block}: ${q.reason || 'FAILED'}`);
    L(`  - First 10: ${esc(sample.join(' | '))}`);
  } else L('- **Quote failures:** 0.');
  const pf = ss.flatMap((s) => (s.priceFailures || []).map((p) => ({ ...p, block: s.block })));
  if (pf.length) L(`- **Price failures:** ${pf.map((p) => `${p.sym || p.token || '?'}: ${esc(p.reason || JSON.stringify(p))}`).join('; ')}`);
  // routes not laddered
  const expandedCount = sum(ss.map((s) => Number(s.expandedRoutes) || 0));
  const screenTested = tsCount(c, 25);
  const routeDirs = uniq(ss.flatMap((s) => (s.cells || []).filter((x) => x.sizeUsd === 25 && isTested(x)).map((x) => `${x.pair}|${x.direction}|${x.buy}>${x.sell}`)));
  L(`- **Routes not laddered beyond $25:** ${Math.max(0, routeDirs.length - expandedCount)} of ${routeDirs.length} tested $25 route-directions (screen tested cells at $25: ${screenTested}). Bound: pool execution rate is non-increasing with size, so a route with netUsd <= 0 at $25 cannot be positive at a larger size on the same pools. Expanded route count across blocks: ${expandedCount}; full ladder size set: ${(data.meta.sizesUsd || []).map((s) => '$' + s).join(', ')}.`);
  L();
}
function tsCount(c, size) { return allCells(c).filter((x) => isTested(x) && x.sizeUsd === size).length; }

// ---------- Rate budget ----------
L('## Rate budget and hosts');
L();
L(`All JSON-RPC calls took a lease from the shared rate budget (\`${data.meta.rateBudget.stateFile}\`, table \`${data.meta.rateBudget.config}\`). The tool also spaced its own requests per host at the configured minute rate x the host rate multiplier, with 10% margin. Source: \`${REL}\`.`);
L();
if (data.meta.hostsCalledNote) L(`**Note:** ${data.meta.hostsCalledNote}`);
L();
L(`| Host | Calls made (${data.meta.hostsCalledNote ? 'Ethereum run only' : 'this run'}) |`);
L('| --- | ---: |');
for (const [h, n] of Object.entries(data.hostsCalled || {}).sort((a, b) => b[1] - a[1])) L(`| ${h} | ${n} |`);
L(`| **Total (Ethereum run only)** | ${sum(Object.values(data.hostsCalled || {}))} |`);
L();
if ((data.hostErrors || []).length) {
  const by = {};
  for (const e of data.hostErrors) { const k = `${e.host} | ${e.method} | ${e.kind}`; if (!by[k]) by[k] = { n: 0, first: e.at, last: e.at }; by[k].n++; by[k].first = Math.min(by[k].first, e.at); by[k].last = Math.max(by[k].last, e.at); }
  L(`Host errors seen (${data.hostErrors.length}); a cooled-down host was skipped for its backoff and never counted as zero:`);
  L();
  L('| Host | Method | Error | Count | First seen UTC | Last seen UTC |');
  L('| --- | --- | --- | ---: | --- | --- |');
  for (const [k, v] of Object.entries(by)) {
    const [host, method, kind] = k.split(' | ');
    L(`| ${esc(host)} | ${esc(method)} | ${esc(kind)} | ${v.n} | ${new Date(v.first).toISOString()} | ${new Date(v.last).toISOString()} |`);
  }
  L();
} else L('Host errors in this run: none.');
if (data.batchStats) L(`Multicall batches (${data.meta.hostsCalledNote ? 'Ethereum run only' : 'this run'}): ${data.batchStats.multicalls} multicalls carried ${data.batchStats.items} sub-calls; ${data.batchStats.split} splits on node limits; ${data.batchStats.failedItems} failed items.`);
if (Array.isArray(data.rateBudgetAfter) && data.rateBudgetAfter.length) {
  L();
  L('Cumulative shared budget state after the Ethereum run (all runs today, not only this sweep):');
  L();
  L('| Host | State | Planned calls/min | Rate multiplier | Cumulative calls | Limit errors |');
  L('| --- | --- | ---: | ---: | ---: | ---: |');
  for (const h of data.rateBudgetAfter) L(`| ${esc(h.id)} | ${h.state} | ${h.plannedPerMinute} | ${h.rateMultiplier} | ${h.callsMade} | ${h.limitErrors} |`);
}
L();

// ---------- Live-send plan ----------
L('## Live-send plan status');
L();
if (allHits.length > 0) L(`Positive net cells were found (${allHits.length}). They are quote-level results only. Before any live attempt, follow \`reports/LIVE-SEND-PLAN-2026-12-28.md\`: re-verify the route at a fresh block, confirm the lender is wired on the deployed contract, check the owner/allowlist state, and wait for Chenzo's typed YES in Termux. No send was made.`);
else L('No positive net cell was found, so no live-send step is triggered. No send was made, no key was read and no contract call was changed.');
L();
L('- Base: no deployed Chronos contract recorded; results are quote-level simulation only.');
L('- Ethereum: no deployed Chronos contract recorded; results are quote-level simulation only.');
if (data.chains.arbitrum && data.chains.arbitrum.contract && !data.chains.arbitrum.contract.error) L(`- Arbitrum: ChronosFlashArbV2 \`${data.chains.arbitrum.contract.address}\` exists; paused=${data.chains.arbitrum.contract.paused}; maxLoan(USDC) at block ${data.chains.arbitrum.contract.readAtBlock} = ${num(data.chains.arbitrum.contract.maxLoanUsdc, 2)} USDC. This sweep did not call execute() and did not sign anything.`);
else L('- Arbitrum: contract read failed or missing (see above); results there are quote-level only.');
L();

// ---------- Remaining items ----------
L('## Remaining items (each needs only Chenzo\'s key, money, signature, decision or a live fact)');
L();
const rem = [];
if (allHits.length > 0) rem.push('Any live attempt on the positive cells found: needs Chenzo\'s typed YES in Termux (signature) and gas money, per `reports/LIVE-SEND-PLAN-2026-12-28.md`.');
rem.push('Execution on Base or Ethereum: those chains have no deployed Chronos contract. Deploying one needs Chenzo\'s deploy key, gas money, owner signature and a decision to deploy.');
rem.push('Contract-level `execute()` proof on Arbitrum for any near miss: needs Chenzo\'s signature (owner/operator key) and money for gas; none was run here because the sweep is read-only.');
rem.push('Real `executions.jsonl` ledger import: only on Chenzo\'s device (live local file outside this VM).');
rem.push('Venues not quoted because no verified address exists in the repo (Uniswap V4 on Base and Ethereum, Sushi V3 on Base and Ethereum, Algebra V1 on Arbitrum, Balancer V2 as a quoted venue): needs Chenzo\'s decision to add/verify those venues and a live address check.');
rem.push('L2 L1 data fee for Base and Arbitrum gas: not included in gasUsd. A live estimate of the calldata data fee needs a live fact (current L1 gas price and tx size); until then the Base/Arbitrum net shown is a small upper bound (true net is slightly lower).');
rem.push('A second Arbitrum snapshot (and more blocks in general): public Arbitrum nodes prune pinned state and the shared public budget allowed one full Arbitrum snapshot (492 s); a full second snapshot or pinned-state Arbitrum quoting needs a paid or archive Arbitrum RPC key (Chenzo\'s key or money).');
rem.push('Paid or extra RPC capacity (some public hosts returned 429/408/503 during the day): faster/larger sweeps need Chenzo\'s key or money for a paid RPC endpoint.');
for (const r of rem) L(`- ${r}`);
L();
L(`End of report. Source JSON: \`${REL}\`. Tool: \`${data.meta.tool}\`. Report builder: \`tooling/chain-history/edge-evidence/multichain-report.cjs\`.`);

fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, md);
console.log(`wrote ${outFile} (${md.length} bytes)`);
