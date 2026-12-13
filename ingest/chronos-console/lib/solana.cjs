'use strict';
// Solana, read-only: the net of a SOL/USDC or SOL/USDT round trip across two venues, after the fees it can measure.
//
// Nothing here signs, sends, builds a transaction or reads a wallet: it asks Jupiter's free quote API for a price on
// one named venue at a time, and a keyless Solana RPC for the priority fee the network is paying right now. A route
// is: buy the quote token on venue A, sell it back on venue B, and keep what is left. The chained quote amounts give
// the net; each venue's own round trip at a tiny probe gives its fee (a round trip is two legs, so half of it is one
// leg); the two together give the price gap the route started from, so gross, fees and net always add up.
//
// Every number in the result comes from a response received in that run, and carries the window and the source it
// came from. A call that fails is reported as failed with its reason, and the route prints no numbers: a gap is never
// filled with a value that no one measured.
const fs = require('fs');
const path = require('path');

// The mints are the chain's own identifiers (a mis-typed mint is a different token), not a price or a setting.
const TOKENS = Object.freeze({
  SOL: Object.freeze({ symbol: 'SOL', mint: 'So11111111111111111111111111111111111111112', decimals: 9 }),
  USDC: Object.freeze({ symbol: 'USDC', mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', decimals: 6 }),
  USDT: Object.freeze({ symbol: 'USDT', mint: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', decimals: 6 }),
});

// Every URL and size the scan uses. The command reads them from your settings first (SOL_RPC_URL, SOL_QUOTE_URL,
// SOL_SCAN_SIZE_USD, SOL_SCAN_VENUES); these are the documented defaults of a free, keyless run, and no URL is written
// anywhere else in this file. `cuPerSwap` is the compute budget a swap is assumed to reserve for the priority fee: it
// is printed with the number it makes, and at the measured fee of 0 it costs nothing.
const DEFAULTS = Object.freeze({
  rpcUrl: 'https://api.mainnet-beta.solana.com',
  quoteUrl: 'https://lite-api.jup.ag/swap/v1/quote',
  sizeUsd: 100,
  venues: Object.freeze(['Raydium', 'Whirlpool', 'Raydium CLMM']),
  pairs: Object.freeze(['USDC', 'USDT']),
  slippageBps: 50,
  gapMs: 1100,
  timeoutMs: 15000,
  probeSol: 0.01,
  cuPerSwap: 200000,
  baseFeeLamports: 5000,
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Number(null) is 0 and Number('') is 0: a missing amount must stay missing, never become a measured zero
const num = (v) => { if (v === null || v === undefined || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
const r2 = (n) => Math.round(n * 100) / 100;
const r4 = (n) => Math.round(n * 1e4) / 1e4;
const firstLine = (e) => String((e && (e.message || e)) || 'failed').split('\n')[0].slice(0, 160);
const hostOf = (u) => { try { return new URL(u).host; } catch (_) { return String(u); } };
const median = (xs) => { const s = xs.slice().sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };

/** One Jupiter quote, pinned to one venue when `dexes` is named. Throws with the service's own words on failure. */
async function quote({ fetch: f, quoteUrl, inputMint, outputMint, amount, dexes = null, slippageBps = 50, timeoutMs = 15000 }) {
  if (typeof f !== 'function') throw new Error('no fetch available');
  const u = new URL(quoteUrl);
  u.searchParams.set('inputMint', inputMint);
  u.searchParams.set('outputMint', outputMint);
  u.searchParams.set('amount', String(Math.round(amount)));
  u.searchParams.set('slippageBps', String(Math.round(slippageBps)));
  u.searchParams.set('restrictIntermediateTokens', 'true');
  if (dexes) u.searchParams.set('dexes', dexes);
  const res = await f(u.toString(), { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) });
  if (!res || !res.ok) {
    let said = '';
    try { const b = await res.json(); said = b && (b.error || b.errorCode) ? `: ${b.error || b.errorCode}` : ''; } catch (_) { said = ''; /* the body was not JSON: the status is the message */ }
    throw new Error(`${dexes || 'any venue'} answered ${res ? res.status : 'nothing'}${said}`);
  }
  const body = await res.json();
  if (!body || typeof body !== 'object') throw new Error(`${dexes || 'any venue'} returned no JSON`);
  if (body.error) throw new Error(`${dexes || 'any venue'}: ${body.error}`);
  const outAmount = num(body.outAmount);
  if (!(outAmount > 0)) throw new Error(`${dexes || 'any venue'} returned no output amount`);
  const hops = Array.isArray(body.routePlan) ? body.routePlan : [];
  return {
    outAmount,
    minOut: num(body.otherAmountThreshold),
    inAmount: num(body.inAmount),
    priceImpactPct: num(body.priceImpactPct),
    labels: hops.map((h) => (h && h.swapInfo && h.swapInfo.label) || null).filter(Boolean),
    amms: hops.map((h) => (h && h.swapInfo && h.swapInfo.ammKey) || null).filter(Boolean),
    slot: num(body.contextSlot),
    platformFee: body.platformFee && num(body.platformFee.amount) ? num(body.platformFee.amount) : null,
  };
}

/** The priority fee the network is paying now, from the RPC's own recent samples (median, microlamports per CU). */
async function priorityFee({ fetch: f, rpcUrl, timeoutMs = 15000 }) {
  if (typeof f !== 'function') throw new Error('no fetch available');
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getRecentPrioritizationFees', params: [[TOKENS.SOL.mint]] });
  const res = await f(rpcUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body, signal: AbortSignal.timeout(timeoutMs) });
  if (!res || !res.ok) throw new Error(`the RPC answered ${res ? res.status : 'nothing'}`);
  const json = await res.json();
  if (json && json.error) throw new Error(`the RPC refused: ${json.error.message || json.error.code || 'error'}`);
  const samples = ((json && json.result) || []).map((x) => num(x && x.prioritizationFee)).filter((x) => x !== null);
  if (!samples.length) throw new Error('the RPC returned no prioritization fee samples');
  return { microLamportsPerCu: median(samples), samples: samples.length };
}

/**
 * The whole scan: per venue fee at a tiny probe, then every ordered pair of venues at the tested size, ranked by net.
 * A failed call is a failed row, never a thrown run: `status` says FAILED only when nothing at all could be measured.
 */
async function scan(opts = {}) {
  const f = opts.fetch || globalThis.fetch;
  if (typeof f !== 'function') throw new Error('no fetch available');
  const rpcUrl = opts.rpcUrl || DEFAULTS.rpcUrl;
  const quoteUrl = opts.quoteUrl || DEFAULTS.quoteUrl;
  const sizeUsdWanted = num(opts.sizeUsd) > 0 ? num(opts.sizeUsd) : DEFAULTS.sizeUsd;
  const venues = (Array.isArray(opts.venues) && opts.venues.length ? opts.venues : DEFAULTS.venues).slice();
  const pairs = (Array.isArray(opts.pairs) && opts.pairs.length ? opts.pairs : DEFAULTS.pairs).slice();
  const slippageBps = num(opts.slippageBps) !== null ? num(opts.slippageBps) : DEFAULTS.slippageBps;
  const gapMs = num(opts.gapMs) !== null ? num(opts.gapMs) : DEFAULTS.gapMs;
  const timeoutMs = num(opts.timeoutMs) !== null ? num(opts.timeoutMs) : DEFAULTS.timeoutMs;
  const at = opts.now || new Date().toISOString();
  const t0 = Date.now();
  const failures = [];
  const slots = [];
  let lastCall = 0;
  const call = async (cq) => {
    const wait = gapMs - (Date.now() - lastCall);
    if (wait > 0) await sleep(wait);
    lastCall = Date.now();
    const r = await quote({ fetch: f, quoteUrl, slippageBps, timeoutMs, ...cq });
    if (r.slot) slots.push(r.slot);
    return r;
  };

  // the network fee: the chain's base fee per signature plus the priority fee the RPC reports now, for two swaps
  let pf = null; let pfWhy = null;
  try { pf = await priorityFee({ fetch: f, rpcUrl, timeoutMs }); }
  catch (e) { pfWhy = firstLine(e); failures.push({ route: 'priority fee', why: pfWhy }); }
  const priorityLamports = pf ? Math.ceil((pf.microLamportsPerCu * DEFAULTS.cuPerSwap) / 1e6) : 0;
  const networkFeeLamports = 2 * (DEFAULTS.baseFeeLamports + priorityLamports);

  // per venue and pair: its own round trip at a tiny probe. Half of that cost is one leg's fee.
  const probeLamports = Math.max(1, Math.round(DEFAULTS.probeSol * 1e9));
  const venueFee = new Map();
  const prices = [];
  for (const pair of pairs) {
    const X = TOKENS[pair];
    if (!X) { failures.push({ route: pair, why: `no mint for ${pair} in this build` }); continue; }
    for (const venue of venues) {
      const key = `${pair}|${venue}`;
      try {
        const buy = await call({ inputMint: TOKENS.SOL.mint, outputMint: X.mint, amount: probeLamports, dexes: venue });
        const back = await call({ inputMint: X.mint, outputMint: TOKENS.SOL.mint, amount: buy.outAmount, dexes: venue });
        const costBps = Math.max(0, (1 - back.outAmount / probeLamports)) * 1e4;
        venueFee.set(key, { feeBps: r2(costBps / 2), roundTripBps: r2(costBps), probeSol: DEFAULTS.probeSol, labels: buy.labels, slot: buy.slot });
        const p = buy.outAmount / 10 ** X.decimals / DEFAULTS.probeSol;
        if (p > 0) prices.push(p);
      } catch (e) {
        venueFee.set(key, { feeBps: null, why: firstLine(e) });
        failures.push({ route: `fee probe ${pair} on ${venue}`, why: firstLine(e) });
      }
    }
  }

  const solUsd = median(prices);
  const report = {
    status: 'FAILED', at, readOnly: true,
    source: {
      quote: hostOf(quoteUrl), rpc: hostOf(rpcUrl), venues, pairs, slippageBps,
      priorityFee: pf ? { microLamportsPerCu: pf.microLamportsPerCu, samples: pf.samples, cuPerSwap: DEFAULTS.cuPerSwap } : { unknown: pfWhy },
    },
    window: null, sizeUsd: null, sizeSol: null, solUsd, networkFee: null,
    venueFees: [], rows: [], tested: 0, cleared: 0, failures,
  };

  if (!(solUsd > 0)) {
    report.window = { from: at, to: new Date().toISOString(), tookMs: Date.now() - t0, slots: slots.length ? [Math.min(...slots), Math.max(...slots)] : null };
    report.why = 'no venue priced SOL, so no size could be chosen and nothing was measured';
    return report;
  }

  const sizeLamports = Math.max(1, Math.round((sizeUsdWanted / solUsd) * 1e9));
  const sizeUsd = (sizeLamports / 1e9) * solUsd;
  const networkFeeUsd = (networkFeeLamports / 1e9) * solUsd;
  const networkFeeBps = r2((networkFeeUsd / sizeUsd) * 1e4);
  report.sizeUsd = r2(sizeUsd);
  report.sizeSol = r4(sizeLamports / 1e9);
  report.networkFee = {
    lamports: networkFeeLamports, usd: r4(networkFeeUsd), bps: networkFeeBps,
    baseFeeLamports: DEFAULTS.baseFeeLamports, priorityLamports,
    priorityKnown: !!pf, transactions: 2,
  };

  for (const pair of pairs) {
    const X = TOKENS[pair];
    if (!X) continue;
    for (const venue of venues) {
      const v = venueFee.get(`${pair}|${venue}`) || {};
      report.venueFees.push({ pair, venue, feeBps: v.feeBps === undefined ? null : v.feeBps, roundTripBps: v.roundTripBps === undefined ? null : v.roundTripBps, why: v.why || null, labels: v.labels || [] });
    }
  }

  for (const pair of pairs) {
    const X = TOKENS[pair];
    if (!X) continue;
    for (const a of venues) {
      for (const b of venues) {
        if (a === b) continue;
        const route = `SOL→${pair}→SOL  ${a} → ${b}`;
        try {
          const buy = await call({ inputMint: TOKENS.SOL.mint, outputMint: X.mint, amount: sizeLamports, dexes: a });
          const sell = await call({ inputMint: X.mint, outputMint: TOKENS.SOL.mint, amount: buy.outAmount, dexes: b });
          const measuredBps = r2(((sell.outAmount / sizeLamports) - 1) * 1e4);
          const netBps = r2(measuredBps - networkFeeBps);
          const fa = (venueFee.get(`${pair}|${a}`) || {}).feeBps;
          const fb = (venueFee.get(`${pair}|${b}`) || {}).feeBps;
          const feesKnown = num(fa) !== null && num(fb) !== null;
          const feesBps = feesKnown ? r2(fa + fb + networkFeeBps) : null;
          const grossBps = feesKnown ? r2(netBps + feesBps) : null;
          const netUsd = r4((sizeUsd * netBps) / 1e4);
          report.rows.push({
            route, pair, buyOn: a, sellOn: b, status: 'OK',
            sizeUsd: r2(sizeUsd), sizeSol: r4(sizeLamports / 1e9),
            grossBps, feesBps, netBps, netUsd,
            verdict: netBps > 0 ? 'profit' : 'loss',
            measuredBps, outSol: r4(sell.outAmount / 1e9),
            quotes: {
              buy: { out: buy.outAmount, minOut: buy.minOut, impactPct: buy.priceImpactPct, labels: buy.labels, amms: buy.amms, slot: buy.slot },
              sell: { out: sell.outAmount, minOut: sell.minOut, impactPct: sell.priceImpactPct, labels: sell.labels, amms: sell.amms, slot: sell.slot },
            },
          });
        } catch (e) {
          report.rows.push({ route, pair, buyOn: a, sellOn: b, status: 'FAILED', why: firstLine(e), grossBps: null, feesBps: null, netBps: null, netUsd: null, verdict: 'failed' });
          failures.push({ route, why: firstLine(e) });
        }
      }
    }
  }

  report.rows.sort((x, y) => {
    if (x.status !== y.status) return x.status === 'OK' ? -1 : 1;
    if (x.netBps === null && y.netBps === null) return x.route.localeCompare(y.route);
    if (x.netBps === null) return 1;
    if (y.netBps === null) return -1;
    return y.netBps - x.netBps || x.route.localeCompare(y.route);
  });
  report.tested = report.rows.length;
  report.cleared = report.rows.filter((r) => r.status === 'OK' && r.netBps > 0).length;
  report.status = report.rows.some((r) => r.status === 'OK') ? 'SCANNED' : 'FAILED';
  if (report.status === 'FAILED') report.why = `no route could be quoted: ${failures.length} call(s) failed, the first was ${failures.length ? failures[0].why : 'no venue answered'}`;
  report.window = { from: at, to: new Date().toISOString(), tookMs: Date.now() - t0, slots: slots.length ? [Math.min(...slots), Math.max(...slots)] : null };
  return report;
}

const f2 = (n, d = 2) => (Number.isFinite(n) ? n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) : '—');
const signed = (n, d = 2) => (Number.isFinite(n) ? `${n > 0 ? '+' : n < 0 ? '−' : ''}${f2(Math.abs(n), d)}` : '—');

/** The scan as terminal lines: the ranked rows, then the window, the source and what each column means. */
function lines(rep) {
  const out = [];
  const w = rep.window || {};
  out.push(`◆ Solana read-only scan · ${rep.source.pairs.map((p) => `SOL/${p}`).join(', ')} · ${rep.source.venues.length} venues · ${rep.readOnly ? 'sends nothing' : '?'}`);
  if (rep.status === 'FAILED') {
    out.push(`  ✗ FAILED: ${rep.why || 'nothing could be measured'}`);
    for (const x of rep.failures.slice(0, 8)) out.push(`    · ${x.route}: ${x.why}`);
    out.push('  No number is printed: nothing was measured in this run.');
    return out;
  }
  out.push(`  size tested ${f2(rep.sizeUsd)} USD (${rep.sizeSol} SOL at ${f2(rep.solUsd)} USD/SOL from the probe quote)`);
  out.push('');
  out.push('  ' + 'route'.padEnd(44) + 'size USD'.padStart(10) + 'gap bps'.padStart(10) + 'fees bps'.padStart(10) + 'net bps'.padStart(11) + '   verdict');
  for (const r of rep.rows) {
    if (r.status !== 'OK') { out.push('  ' + r.route.padEnd(44) + 'FAILED — ' + r.why); continue; }
    const verdict = r.netBps > 0 ? `PROFIT ${signed(r.netUsd)} USD` : `LOSS ${signed(r.netUsd)} USD`;
    out.push('  ' + r.route.padEnd(44) + f2(r.sizeUsd).padStart(10)
      + (r.grossBps === null ? '—' : signed(r.grossBps)).padStart(10)
      + (r.feesBps === null ? '—' : f2(r.feesBps)).padStart(10)
      + signed(r.netBps).padStart(11) + '   ' + verdict);
  }
  out.push('');
  out.push(`  ${rep.tested} route(s) tested · ${rep.cleared} cleared fees · window ${Math.round((w.tookMs || 0) / 1000)} s (${w.from} → ${w.to}${w.slots ? `, slots ${w.slots[0]}–${w.slots[1]}` : ''})`);
  out.push(`  source: Jupiter quote ${rep.source.quote}, Solana RPC ${rep.source.rpc}${rep.source.priorityFee.unknown ? ` (priority fee unknown: ${rep.source.priorityFee.unknown})` : ` (getRecentPrioritizationFees median ${rep.source.priorityFee.microLamportsPerCu} µlamports/CU over ${rep.source.priorityFee.samples} samples, ${rep.networkFee ? rep.networkFee.priorityLamports : 0} lamports at ${rep.source.priorityFee.cuPerSwap} CU a swap)`}`);
  out.push(`  network fee: ${rep.networkFee ? rep.networkFee.usd : '—'} USD (${rep.networkFee ? rep.networkFee.lamports : '—'} lamports for 2 signatures).`);
  out.push('  net = gap − fees. The gap is the two venues\' quoted price gap; the fees are each venue\'s own round trip at a');
  out.push('  0.01 SOL probe, halved (a round trip is two legs), plus the network fee. net is what the chained quotes return.');
  const minNote = rep.rows.find((r) => r.status === 'OK' && r.quotes && r.quotes.sell.minOut && r.quotes.sell.out);
  if (minNote) out.push(`  each quote also guarantees a minimum ${f2((1 - minNote.quotes.sell.minOut / minNote.quotes.sell.out) * 100)}% below its quoted amount (${rep.source.slippageBps} bps slippage); a route that is only profitable inside that band does not clear.`);
  if (rep.failures.length) { out.push(`  ${rep.failures.length} call(s) failed and are reported, never filled in:`); for (const x of rep.failures.slice(0, 8)) out.push(`    · ${x.route}: ${x.why}`); }
  out.push('  Nothing was signed, nothing was sent, and no wallet was read.');
  return out;
}

/** The report as a short Markdown page: same numbers, same order. */
function markdown(rep) {
  const w = rep.window || {};
  const out = ['# Solana read-only scan', '', `- Status: **${rep.status}**`, `- Window: ${w.from} → ${w.to} (${Math.round((w.tookMs || 0) / 1000)} s${w.slots ? `, slots ${w.slots[0]}–${w.slots[1]}` : ''})`, `- Source: Jupiter quote \`${rep.source.quote}\`, Solana RPC \`${rep.source.rpc}\``, `- Size tested: ${rep.sizeUsd === null ? '—' : `${f2(rep.sizeUsd)} USD (${rep.sizeSol} SOL)`}`, `- Routes tested: ${rep.tested}; cleared fees: ${rep.cleared}`, ''];
  if (rep.status === 'FAILED') out.push(`**FAILED:** ${rep.why || 'nothing could be measured'}. No number is printed.`, '');
  if (rep.rows.length) {
    out.push('| Route | Size (USD) | Gross gap (bps) | Fees (bps) | Net (bps) | Net (USD) | Verdict |', '| --- | --- | --- | --- | --- | --- | --- |');
    for (const r of rep.rows) {
      if (r.status !== 'OK') { out.push(`| ${r.route} | — | — | — | — | — | FAILED: ${r.why} |`); continue; }
      out.push(`| ${r.route} | ${f2(r.sizeUsd)} | ${r.grossBps === null ? '—' : signed(r.grossBps)} | ${r.feesBps === null ? '—' : f2(r.feesBps)} | ${signed(r.netBps)} | ${signed(r.netUsd, 4)} | ${r.netBps > 0 ? 'profit' : 'loss'} |`);
    }
    out.push('');
  }
  if (rep.venueFees.length) {
    out.push('## Fee per venue (its own round trip at a 0.01 SOL probe, halved)', '', '| Pair | Venue | One leg (bps) | Round trip (bps) |', '| --- | --- | --- | --- |');
    for (const v of rep.venueFees) out.push(`| ${v.pair} | ${v.venue} | ${v.feeBps === null ? `— (${v.why})` : f2(v.feeBps)} | ${v.roundTripBps === null ? '—' : f2(v.roundTripBps)} |`);
    out.push('');
  }
  if (rep.failures.length) { out.push('## Failed calls', '', ...rep.failures.map((x) => `- ${x.route}: ${x.why}`), ''); }
  out.push('net = gap − fees. The gap is the two venues\' quoted price gap; the fees are both legs\' fee plus the network fee. net is what the chained quotes return, after the network fee.', '', 'Read-only: nothing is signed, sent or imported, and no wallet is read.');
  return out.join('\n') + '\n';
}

/** Write the JSON and the Markdown report under data/ (runtime output: this folder is not tracked). */
function write(rep, dir) {
  const d = dir || path.join(__dirname, '..', 'data');
  fs.mkdirSync(d, { recursive: true });
  const json = path.join(d, 'solana-scan.json');
  fs.writeFileSync(json, JSON.stringify(rep, null, 2) + '\n');
  const md = path.join(d, 'solana-scan.md');
  fs.writeFileSync(md, markdown(rep));
  return { json, md };
}

module.exports = { TOKENS, DEFAULTS, quote, priorityFee, scan, lines, markdown, write };
