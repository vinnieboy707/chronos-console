#!/usr/bin/env node
// PURPOSE: Scan module or file in chronos-console.
'use strict';
// One read-only scan: real on-chain quotes, real Aave premium, real oracle prices. Sends nothing.
const fs = require('fs');
const path = require('path');
const { loadConfig } = require('./lib/config.cjs');
const { init, snapshot } = require('./lib/live.cjs');
const { runScan } = require('./lib/scan.cjs');

const fmt = (n, d = 2) => (n === null || n === undefined ? 'n/a' : Number(n).toFixed(d));

(async () => {
  const cfg = loadConfig(require('./lib/live.cjs').findEnvFile());
  // the scan's RPC posts honor the shared API pacer (Alchemy 250 ms gap), so a burst never spends quota
  cfg.pacer = new (require('./lib/apipace.cjs').ApiPacer)({ get: cfg.envGet });
  if (cfg.problems.length) {
    console.error('FAIL-CLOSED: fix these in .env (see .env.scanner.example):\n - ' + cfg.problems.join('\n - '));
    process.exit(2);
  }
  console.log(`RPC from ${cfg.rpcEnvKey} (url not printed)`);
  const st = await init(cfg, (m) => console.log('  ' + m));
  console.log('\nVENUES');
  for (const v of st.venueReport) console.log('  ' + (v.ok ? 'ok  ' : 'OFF ') + v.id.padEnd(12) + (v.ok ? (v.executable ? 'executable by the contract' : 'quote-only (contract has no adapter)') : v.why));
  console.log(`\nAave reserves: ${st.assets.length}, flash-loanable now: ${st.assets.filter((a) => a.flashEnabled).map((a) => a.symbol).join(', ') || 'none'}`);
  console.log(`pools with liquidity found: ${st.markets.length}`);

  const deps = await snapshot(cfg, st);
  // the one-off scan takes the same order the daemon uses: the measured shape lessons (data/lessons.json) first
  deps.routePrior = require('./lib/chainsignals.cjs').prior(null);
  const res = await runScan(cfg, deps);
  // the loan fee that will actually be charged (a fee-free lender is chosen first), never the Aave fallback alone
  const loanFees = res.indicators && res.indicators.breakEven && res.indicators.breakEven.flashFeeBps ? res.indicators.breakEven.flashFeeBps : {};
  const loanLine = Object.entries(loanFees).map(([k, v]) => `${k} ${v} bps`).join(' · ') || `${res.premiumBps} bps`;
  console.log(`\nBLOCK ${res.blockNumber} | gas ${res.gasGwei.toFixed(4)} gwei (ceiling ${cfg.GAS_CEILING_GWEI}) | loan fee available: ${loanLine} | ${res.status}`);
  console.log(`assumed gas per run: ${cfg.GAS_UNITS_ASSUMED} units = $${res.gasCostUsdAssumed.toFixed(4)}   (an assumption: calibrate it)`);
  // "screened" is what survived the screen, not what was quoted: every enumerated route gets real quotes, and a
  // route losing most of its size at the screen size is benched as a drained pool. Say both, so 0 survivors next to
  // hundreds of quotes is never read as "nothing was quoted".
  const meter = (st.provider && st.provider.meter) || null;
  if (meter) require('./lib/scancost.cjs').write(require('./lib/live.cjs').DATA, { posts: meter.posts, calls: meter.calls, quotes: deps.counter.n });
  const posts = meter ? ` | rpc posts: ${meter.posts}` : '';
  console.log(`routes: ${res.routesEnumerated} enumerated, ${res.routesScreened} survived the screen, ${res.routesDead || 0} drained pools benched, ${res.optimised} optimised | rpc quotes: ${deps.counter.n} (${deps.counter.fail} failed)${posts} | ${res.tookMs} ms\n`);
  console.log('RANK  ROUTE                                         SIZE$     GROSS$   FLASH$    GAS$      NET$   IMPACT  VERDICT');
  res.candidates.slice(0, 15).forEach((c, i) => {
    const route = `${c.borrowSymbol}->${c.otherSymbol} ${c.buyOn.split(':').slice(0, 2).join(':')} -> ${c.sellOn.split(':').slice(0, 2).join(':')}`;
    console.log(String(i + 1).padStart(3) + '   ' + route.padEnd(44).slice(0, 44) + fmt(c.amountUsd, 0).padStart(9) + fmt(c.grossUsd).padStart(10) + fmt(c.premiumUsd).padStart(9) + fmt(c.gasUsdAssumed, 3).padStart(8) + fmt(c.netUsd).padStart(10) + `  ${c.impact1}/${c.impact2}`.padEnd(9) + (c.approved ? ' APPROVED' : ' rejected: ' + c.reasons[0]) + (c.sizeBound ? ` [size at ${c.sizeBound}]` : ''));
    // the in-cap measure beside an impact-cap refusal: measured, never traded (lib/scan.cjs)
    if (c.inCapSizeUsd !== undefined) console.log('        ' + (c.inCapSizeUsd === null ? `in-cap size: no size inside the ${cfg.MAX_SLIPPAGE_BPS} bps cap from the ladder's smallest size (${c.inCapQuotes} quotes)` : `in-cap size: largest size inside the ${cfg.MAX_SLIPPAGE_BPS} bps cap $${fmt(c.inCapSizeUsd, 0)} → netExpected $${fmt(c.inCapNetUsd)} after gas, worst leg ${c.inCapImpactBps} bps (${c.inCapQuotes} quotes; still refused, not traded)`));
  });
  const ic = res.indicators && res.indicators.inCap;
  if (ic && ic.searched) console.log(`\nin-cap size: ${ic.searched} of ${ic.eligible} impact-cap refusals searched, ${ic.found} with a size inside the cap · ${ic.quotes} extra leg quotes this scan (at most ${ic.maxRoutes} routes × ${ic.maxRounds + 1} sizes × legs)`);
  else if (ic && ic.skipped && ic.eligible) console.log(`\nin-cap size: not run this scan (${ic.skipped}); ${ic.eligible} impact-cap refusal(s) left unmeasured`);
  // where the cost is: fees and impact are the barrier, the loan fee is usually zero. Shown per route in bps of size,
  // with the gap the pools offered (raw) and how far that is from covering the costs.
  const costRows = res.candidates.slice(0, 5).filter((c) => c.costs);
  if (costRows.length) {
    console.log('\nWHERE THE COST IS (bps of the size, not dollars):');
    for (const c of costRows) {
      const k = c.costs;
      console.log(`  ${(c.borrowSymbol + '→' + c.otherSymbol).padEnd(18)} $${fmt(c.amountUsd, 0).padStart(6)}: fee ${fmt(k.feeBps, 1)} · impact ${fmt(k.impactBps, 1)} · loan ${fmt(k.loanBps, 1)} · gas ${fmt(k.gasBps, 2)} = ${fmt(k.totalBps, 2)} needed · raw edge ${fmt(k.rawBps, 2)} → ${k.verdict}`);
    }
    const cm = res.indicators.costModel;
    if (cm) console.log(`\n  ${cm.routes} optimised routes on average: fee ${cm.avgFeeBps} · impact ${cm.avgImpactBps} · loan ${cm.avgLoanBps} · gas ${cm.avgGasBps} bps → ${cm.avgTotalBps} bps needed, short by ${cm.avgShortBps} bps; largest cost ${cm.mustFall.map((x) => x.cost + ' on ' + x.n).join(', ')}`);
  }
  console.log(`\napproved: ${res.approved}. These are quotes at one block, not trades. Nothing was sent.`);
  const DATA = require('./lib/live.cjs').DATA;
  fs.mkdirSync(DATA, { recursive: true });
  fs.writeFileSync(path.join(DATA, 'last_scan.json'), JSON.stringify(res, null, 2));
  // The receipt for this pass: one line for the scan, one per candidate that carried a size and a number. If the journal
  // cannot be written the scan still happened, but it is not evidence — say so on the console instead of hiding it.
  try {
    const J = require('./lib/journal.cjs');
    J.recordScan(DATA, { block: res.blockNumber, ms: res.tookMs, routes: res.routesEnumerated, quoted: res.routesScreened, approved: res.approved, rpcQuotes: deps.counter.n, status: res.status });
    J.recordQuotes(DATA, res.blockNumber, res.candidates);
    console.log(`journal: scan ${res.blockNumber} recorded (chain ${J.verify(DATA).ok ? 'intact' : 'BROKEN'})`);
  } catch (e) {
    console.error('journal: this scan was NOT recorded — ' + require('./lib/safety.cjs').redact(e.message));
  }
  console.log('full detail (incl. contract run params for approved routes): data/last_scan.json');
})().catch((e) => { console.error('FAIL-CLOSED:', require('./lib/safety.cjs').redact(e.shortMessage || e.message)); process.exit(1); });
