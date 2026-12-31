// PURPOSE: Scan module or file in chronos-console.
'use strict';
// Orchestration: find every cycle the pools' own prices allow, flip the best ones (other direction, other borrow
// token), quote all of them for real at one block, optimise the best sizes, apply guardrails, and report the
// profitability indicators. Takes its data through `deps`, so tests can feed synthetic pools and production feeds the chain.
const E = require('./engine.cjs');
const CY = require('./cycles.cjs');
const CB = require('./costbreak.cjs');
const { legMode, blocked, flashKind } = require('./contractinfo.cjs');
const { limiter } = require('./batch.cjs');
const GATES = require('./gates.cjs');
const SC = require('./screen.cjs');
const L = require('./lenders.cjs');

const jsonSafe = (o) => JSON.parse(JSON.stringify(o, (_, v) => (typeof v === 'bigint' ? v.toString() : v)));
const num = (v, d) => (Number.isFinite(Number(v)) && v !== null && v !== undefined && v !== '' ? Number(v) : d);

async function runScan(cfg, deps) {
  const t0 = Date.now();
  const byAddr = new Map(deps.assets.map((a) => [a.address.toLowerCase(), a]));
  // Balancer V3 (V4 4.2.0, source 4): what the vault the owner set on the contract holds of each flash-loanable asset,
  // read once per scan when the snapshot did not bring it. No vault set on the contract: that lender is off.
  if (!deps.balancerV3Flash && typeof deps.balanceOf === 'function' && L.perCallLenders(deps.contract) && deps.contract.balancerV3Vault) {
    const vault = String(deps.contract.balancerV3Vault).toLowerCase(); const available = new Map();
    await Promise.all(deps.assets.filter((a) => a.flashEnabled && a.decimals !== null).map(async (a) => {
      try { const v = await deps.balanceOf(a.address, vault); if (typeof v === 'bigint') available.set(a.address, v); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* unread: not offered */ }
    }));
    deps = { ...deps, balancerV3Flash: { id: 'balancer_v3', feeBps: 0, available, vault } };
  }
  const info = deps.tokenInfo || new Map();
  const sym = (a) => ((byAddr.get(a) || {}).symbol || (info.get(a) || {}).symbol || a.slice(0, 8));
  const gasGwei = Number(deps.gasPriceWei) / 1e9;
  // gas for n legs: your GAS_UNITS_ASSUMED covers the flash loan + 2 swaps; it is scaled per leg (conservative: the
  // flash-loan overhead is counted again per leg). The shadow test measures the real gas of the exact call before anything is sent.
  // the gas specialist's measured units (lib/gas.cjs): this route's type, else its leg count, else the assumption
  const G = deps.gasUnits || {};
  const gasUsdFor = (n, kinds = null, lender = null) => E.gasCostUsd({ gasPriceWei: deps.gasPriceWei, gasUnits: (kinds && G[`${lender || 'aave_v3'}|${kinds.join(',')}`]) || G[String(n)] || (cfg.GAS_UNITS_ASSUMED * n) / 2, ethUsd: deps.ethUsd });
  const gasUsd = gasUsdFor(2);
  // the longest route: your setting, never more than the deployed contract accepts (read from it; 4 when unknown)
  const contractLegs = (flashKind(deps.contract) && deps.contract.maxLegs) || cfg.MAX_LEGS || 4;
  const maxLegs = Math.max(2, Math.min(contractLegs, num(cfg.SCAN_MAX_LEGS, 4)));
  const isStart = (a) => { const x = byAddr.get(a); return !!(x && x.flashEnabled && x.price8 && x.price8 > 0n && x.decimals !== null); };
  const alt = deps.altFlash || null; // { id, feeBps, available: Map(asset → raw amount) } read from the chain this scan
  const altFor = (a) => (alt && alt.available && alt.available.get(a) > 0n ? alt : null);
  // The lenders the deployed contract can actually borrow from, cheapest first. Screening a cycle needs the fee it would
  // really pay: using Aave's 5 bps for a route that a zero-fee lender the contract is wired to can fund it with hides up
  // to 5 bps of edge before a single quote is spent, and a lender the contract cannot call must not screen a route in.
  const usableLenders = (a) => {
    const k = flashKind(deps.contract) ? deps.contract : null;
    if (!k) return [];
    const holds = (l) => !!(l && l.available && l.available.get(a) > 0n);
    return [holds(alt) && k.vault === alt.vault ? alt : null,
      holds(deps.morphoFlash) && k.morpho === deps.morphoFlash.vault ? deps.morphoFlash : null,
      holds(deps.v4Flash) && k.v4 === deps.v4Flash.vault ? deps.v4Flash : null,
      holds(deps.balancerV3Flash) && L.perCallLenders(k) && k.balancerV3Vault && String(k.balancerV3Vault).toLowerCase() === String(deps.balancerV3Flash.vault).toLowerCase() ? deps.balancerV3Flash : null]
      .filter(Boolean).sort((x, y) => x.feeBps - y.feeBps);
  };
  const cheapestBps = (a) => { const l = usableLenders(a)[0]; return Math.min(deps.premiumBps, l ? l.feeBps : Infinity); };
  const thr = (a) => 1 + cheapestBps(a) / 1e4;
  // what the deployed contract can call this block: the adapter exists AND the owner has allowlisted the factory,
  // pool or router it needs (contractinfo.legMode). Without a contract read, non-Curve venues keep their static
  // adapter flag and Curve has no path (it has no router).
  const routeReadyNow = (m) => (deps.contract ? legMode(deps.contract, m) !== 'none' : !!m.executable && m.kind !== 'curve');
  const whyPending = (m) => (routeReadyNow(m) ? null : blocked(deps.contract, m, deps.v2Fees));
  // leg quotes asked of the quoter, by phase (the screen, then everything after it); the quoter's cache may still answer
  // some without a call. Measurement only: reported as indicators.raw.legQuotes.
  const legQuotes = { screen: 0, after: 0 }; let legPhase = 'screen';
  // A pair-direct V2 leg is paid what the deployed contract's own formula asks for at v2FeeBps[factory] — the measured
  // fee plus one (cycles.contractFee) — not what the pair would pay at its real fee: the contract pays the pair the
  // whole amountIn and asks for that output, so the pair keeps the difference. Quoting the pair's own best output here
  // made every simulated V2 leg 1 bps optimistic, and the minOut and minProfit built from it 1 bps optimistic too.
  // This is the contract's arithmetic on the reserves this scan read, so the simulation equals the receipt.
  const quoteLeg = (m, tin, tout, amt) => {
    if (flashKind(deps.contract) && legMode(deps.contract, m) === 'pair') {
      const measured = deps.v2Fees ? deps.v2Fees[m.venueId] : undefined;
      const st = deps.states ? deps.states.get(m.id) : null;
      if (Number.isFinite(measured) && st && st.r0 > 0n && st.r1 > 0n) {
        const t0 = m.pair[0] < m.pair[1] ? m.pair[0] : m.pair[1]; // the pair orders tokens by address, like the pool
        const [rIn, rOut] = tin === t0 ? [st.r0, st.r1] : [st.r1, st.r0];
        const out = CY.v2Out({ amountIn: amt, reserveIn: rIn, reserveOut: rOut, feeBps: CY.contractFee(measured) });
        return Promise.resolve(out > 0n ? out : null);
      }
    }
    legQuotes[legPhase]++;
    return deps.quote(m, tin, tout, amt);
  };

  // 1. every cycle the pools' marginal prices allow (no quotes spent; see cycles.cjs for why this never hides a profit)
  // 0. pools with an impossible price (drained, abandoned) are left out of routing, spreads and indicators: they only
  // produced fake gaps that used up the scan's quotes (cycles.cjs saneMarkets). Reported as brokenPools.
  const usdPerRaw = new Map(deps.assets.filter((a) => a.price8 && a.price8 > 0n && a.decimals !== null).map((a) => [a.address.toLowerCase(), Number(a.price8) / 1e8 / 10 ** a.decimals]));
  // depth floor per side for V2 pairs (DEPTH_MIN_USD; default the larger of $1,000 and 5× the smallest trade size)
  const minLadder = Math.min(...(cfg.SIZE_LADDER_USD || [200]).map(Number).filter((x) => x > 0));
  const depthMinUsd = num(cfg.DEPTH_MIN_USD ?? process.env.DEPTH_MIN_USD, Math.max(1000, 5 * (Number.isFinite(minLadder) ? minLadder : 200)));
  const sane = CY.saneMarkets(deps.markets, deps.states || null, deps.v2Fees || null, usdPerRaw, num(cfg.SCAN_MAX_POOL_DEVIATION_BPS ?? process.env.SCAN_MAX_POOL_DEVIATION_BPS, 2000), depthMinUsd);
  // pools benched by the depth check (below): a price that looks real but almost nothing behind it
  const bench = deps.deadPools instanceof Map ? deps.deadPools : new Map(); const nowMs = Date.now();
  for (const [id, b] of bench) if (b.until <= nowMs) bench.delete(id);
  deps = { ...deps, allMarkets: deps.markets, markets: sane.keep.filter((m) => !bench.has(m.id)) };
  // pool prices no oracle or sibling quorum vouches for: kept for quoting, never ranked as opportunities
  const unref = new Set(sane.unrefereed || []);
  const graph = CY.buildGraph(deps.markets, deps.states || null, deps.v2Fees || null);
  const starts = [...byAddr.keys()].filter(isStart);
  const found = CY.findCycles({ graph, starts, thr, maxLegs, perPair: num(cfg.SCAN_PER_PAIR, 2), limit: num(cfg.SCAN_MAX_CYCLES, 5000) });
  // fast lane: the cycles asked for, plus every cycle through a pool whose price moved since the previous read
  const moved = deps.onlyKeys ? new Set([...(deps.states && deps.prevStates ? CY.moves(deps.markets, deps.states, deps.prevStates).map((x) => x.market) : []), ...(deps.movedMarkets || [])]) : null;
  // chain signals (lib/chainsignals.cjs): within the quote budget, routes shaped like the trades that win on chain
  // (their venues, venue pairs, start token, length) are quoted first; routes shaped like reverting trades go last.
  // Order only: every route is still quoted and judged by the same rules.
  const pool0 = deps.onlyKeys ? found.cycles.filter((c) => deps.onlyKeys.has(CY.keyOf(c)) || (moved && c.edges.some((e) => moved.has(e.m.id)))) : found.cycles;
  const ordered = typeof deps.routePrior === 'function'
    ? pool0.map((c, i) => ({ c, i, s: deps.routePrior({ legs: c.edges.length, venues: c.edges.map((e) => e.m.venueId), asset: c.start }) || 0 })).sort((a, b) => b.s - a.s || a.i - b.i).map((x) => x.c)
    : pool0;
  const base = ordered.slice(0, num(cfg.SCAN_QUOTE_CYCLES, 400));
  // 2. flips: the best cycles are also tried the other way round and borrowed in every other flash-loanable token on them
  const seen = new Set(base.map(CY.keyOf));
  const flips = [];
  for (const c of base.slice(0, num(cfg.SCAN_FLIP_TOP, 60))) {
    for (const f of [CY.reverse(c, graph), ...CY.rotations(c, isStart)]) { const k = CY.keyOf(f); if (!seen.has(k)) { seen.add(k); flips.push(f); } }
  }
  const routes = [...base, ...flips].map((c, idx) => {
    const asset = byAddr.get(c.start);
    const path = [c.start, ...c.edges.map((e) => e.tout)];
    return { idx, c, asset, borrow: c.start, path, markets: c.edges.map((e) => e.m), edges: c.edges, n: c.edges.length };
  });


  const mkEval = (r, premiumBps, lender = 'aave_v3') => {
    const gasAsset = E.usdToAsset(gasUsdFor(r.n, r.markets.map((m) => m.kind), lender), r.asset.price8, r.asset.decimals);
    return (amount) => E.evaluateCycle({ amount, premiumBps, gasCostAsset: gasAsset, legs: r.edges.map((e) => (a) => quoteLeg(e.m, e.tin, e.tout, a)) });
  };
  // what the in-cap measure needs for a candidate (route, lenders, ladder, probe), kept off the returned JSON
  const inCapCtx = new WeakMap();

  // the same cycle priced with the lender chosen at each size: that lender's own fee (lib/lenders.cjs premium) and its gas
  // meter (optional): counts every leg quote this evaluator asks for, so a measurement pass can state its own cost
  const mkEvalLenders = (r, lenders, meter = null) => {
    const legs = r.edges.map((e) => (a) => { if (meter) meter.quotes++; return quoteLeg(e.m, e.tin, e.tout, a); });
    return async (amount) => {
      const p = L.pick(lenders, amount);
      if (!p) return null;
      const gasAsset = E.usdToAsset(gasUsdFor(r.n, r.markets.map((m) => m.kind), p.lender.id), r.asset.price8, r.asset.decimals);
      const res = await E.evaluateCycle({ amount, premiumBps: 0, premiumFn: () => p.premium, gasCostAsset: gasAsset, legs });
      return res ? { ...res, lender: p.lender } : null;
    };
  };

  // Can any lender other than Aave fund a route borrowing this asset? A fixed lender that holds some, or (V4 4.2.0) a
  // pool or pair the contract may borrow from: those are sized after the shortlist, so they keep the route in the screen.
  const mayLend = (asset, routeMarkets) => L.table({ asset, deps: { ...deps, aave: { available: 0n, flashEnabled: false } }, routeMarkets, poolBalance: () => 1n }).some((l) => l.id !== 'aave_v3');

  // 3. real quotes at one size for every route (concurrent; the batcher packs them at the scan's block)
  //    Multi-size screening: no longer one size. Every route is quoted at a few sizes (lib/screen.cjs: the smallest
  //    rung, a middle rung and SCREEN_SIZE_USD, or SCREEN_SIZES_USD) and ranked by its best netExpected across them.
  //    A size above the deployed contract's maxLoan for the asset is replaced by the cap, as in the optimiser.
  const lim = limiter(Number(cfg.SCAN_PARALLEL || process.env.SCAN_PARALLEL || 64));
  const progress = (phase, done, total) => { if (deps.onProgress) { try { deps.onProgress({ phase, done, total }); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* display only */ } } };
  let screenedDone = 0;
  const sizesUsd = SC.screenSizes(cfg);
  progress('screen', 0, routes.length);
  const screenedRaw = await Promise.all(routes.map((r) => lim(async () => {
    try {
      const capOf = deps.contract && deps.contract.maxLoan ? deps.contract.maxLoan[String(r.borrow).toLowerCase()] : undefined;
      const want = sizesUsd.map((s) => ({ s, a: E.usdToAsset(s, r.asset.price8, r.asset.decimals) }));
      const amounts = SC.capAmounts(want.map((w) => w.a), capOf).filter((a) => r.asset.available === null || a <= r.asset.available || mayLend(r.borrow, r.markets)); // Aave short: another lender may fund it (#41)
      const usdAt = (a) => { const w = want.find((x) => x.a === a); return w ? w.s : E.assetToUsd(a, r.asset.price8, r.asset.decimals); };
      const pts = (await Promise.all(amounts.map(async (amount) => {
        const res = await mkEval(r, deps.premiumBps)(amount);
        return res ? { sizeUsd: usdAt(amount), res, netUsd: E.assetToUsd(res.net, r.asset.price8, r.asset.decimals), grossUsd: E.assetToUsd(res.gross, r.asset.price8, r.asset.decimals) } : null;
      }))).filter(Boolean);
      const j = SC.judge(pts, num(cfg.DEAD_LOSS_PCT, 5));
      if (!j) return null;
      const out = { r, j, screenNetUsd: j.best.netUsd, screenGrossUsd: j.best.grossUsd, screenSizeUsd: j.best.sizeUsd };
      // a route that loses more than DEAD_LOSS_PCT (5%) of its size at EVERY screened size is no arbitrage: it runs
      // through a pool with a price and nothing behind it. The leg that falls furthest below its own price at the
      // smallest size is benched when it fills under DEPTH_MIN_FILL there, and the route never takes a shortlist slot.
      if (j.dead) {
        const res = j.smallest.res;
        let worst = null;
        for (let i = 0; i < r.n; i++) { const er = r.edges[i].r; if (!(Number.isFinite(er) && er > 0) || !(res.ins[i] > 0n)) continue; const fill = Number(res.outs[i]) / Number(res.ins[i]) / er; if (!worst || fill < worst.fill) worst = { i, fill }; }
        if (worst && worst.fill < num(cfg.DEPTH_MIN_FILL, 0.5)) { const e = r.edges[worst.i]; bench.set(e.m.id, { until: Date.now() + num(cfg.DEPTH_BENCH_HOURS, 6) * 3600000, fillPct: Math.round(worst.fill * 1000) / 10, pair: [sym(e.tin), sym(e.tout)], venue: e.m.venueId, at: 'screen' }); }
        out.dead = true;
      }
      return out;
    } finally { progress('screen', ++screenedDone, routes.length); }
  })));
  legPhase = 'after';
  const screenTally = SC.tally(screenedRaw.map((x) => (x ? x.j : null)), sizesUsd);
  const deadRoutes = screenedRaw.filter((x) => x && x.dead).length;
  const screened = screenedRaw.filter((x) => x && !x.dead);
  screened.sort((a, b) => b.screenNetUsd - a.screenNetUsd || a.r.idx - b.r.idx);
  // the shortlist: the best routes, plus every flip of a shortlisted route (both directions are always decided by quotes)
  const top = screened.slice(0, cfg.SCAN_TOPK);
  const inTop = new Set(top.map((x) => CY.keyOf(x.r.c)));
  for (const x of screened) if (x.r.c.flipOf && inTop.has(x.r.c.flipOf) && !inTop.has(CY.keyOf(x.r.c))) { top.push(x); inTop.add(CY.keyOf(x.r.c)); }

  // what each V3-style pool that may lend a shortlisted borrow asset holds of it (V4 4.2.0 only; balanceOf at the pool,
  // at this scan's block). Cheapest tier first, SCAN_LENDER_POOLS (default 6) per asset. A V2 pair needs no read: its
  // reserves were read with the pool prices. Without a balanceOf reader no pool is offered as a lender.
  const poolBal = new Map();
  if (typeof deps.balanceOf === 'function' && L.perCallLenders(deps.contract)) {
    const want = [];
    for (const b of new Set(top.map((x) => String(x.r.borrow).toLowerCase()))) {
      for (const m of L.poolsToRead({ asset: b, deps, limit: num(cfg.SCAN_LENDER_POOLS, 6) })) want.push([m, b]);
    }
    await Promise.all(want.map(async ([m, b]) => {
      try { const v = await deps.balanceOf(b, m.address); if (typeof v === 'bigint') poolBal.set(`${String(m.address).toLowerCase()}|${b}`, v); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* unread: that pool is not offered as a lender */ }
    }));
  }

  // 4. full optimisation + guardrails on the shortlist
  const optLim = limiter(Math.max(8, Number(cfg.SCAN_TOPK) || 8));
  let optDone = 0;
  progress('optimise', 0, top.length);
  const optimised = await Promise.all(top.map(({ r }) => optLim(async () => {
    try {
      // the lender: Balancer when the deployed contract can borrow from it (v2, same vault), it is cheaper and it holds
      // this asset; otherwise Aave. Sizes are capped by the chosen lender's liquidity.
      // the ladder never goes past the deployed contract's own loan cap for this asset (maxLoan, read with the contract):
      // a size above it fails the preflight's 'amount within maxLoan' check, so quoting it only wastes the scan. A rung
      // cut by the cap is replaced by the cap itself, so the largest size the contract accepts is still tried.
      const contractCap = deps.contract && deps.contract.maxLoan ? deps.contract.maxLoan[String(r.borrow).toLowerCase()] : undefined;
      if (contractCap === 0n) return null; // the contract does not lend this asset
      const ladderAll = cfg.SIZE_LADDER_USD.map((u) => E.usdToAsset(u, r.asset.price8, r.asset.decimals)).filter((a) => a > 0n);
      const sizes = contractCap === undefined ? ladderAll : [...new Set([...ladderAll.filter((a) => a <= contractCap), ...(ladderAll.some((a) => a > contractCap) ? [contractCap] : [])])].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
      // the lender (lib/lenders.cjs): every one the deployed contract can borrow this asset from — Aave, Balancer V2,
      // Morpho Blue, Uniswap V4 and, on V4 4.2.0, Balancer V3, a V3-style pool and a V2 pair (named per call) — and at
      // each size the one that repays least and holds enough (Aave on a tie, Balancer V2 last). A pool or pair that is a
      // leg of this route never lends to it, and a V4 loan never runs under a V4 leg (NestedV4). The ladder stops at the
      // most any of them can lend, and tries that amount itself; it never starts below the smallest rung.
      const lenders = L.table({ asset: r.borrow, deps: { ...deps, aave: { available: r.asset.available, flashEnabled: r.asset.flashEnabled } }, routeMarkets: r.markets, poolBalance: (m) => poolBal.get(`${String(m.address).toLowerCase()}|${String(r.borrow).toLowerCase()}`) });
      const lendCap = L.maxLendable(lenders);
      if (lendCap !== null && (!sizes.length || lendCap < sizes[0])) return null;
      const ladder = lendCap === null ? sizes : [...new Set([...sizes.filter((a) => a <= lendCap), ...(sizes.some((a) => a > lendCap) ? [lendCap] : [])])].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
      if (!ladder.length) return null;
      const best = await E.optimizeSize(mkEvalLenders(r, lenders), ladder, cfg.OPT_REFINE_ITERS);
      if (!best) return null;
      const bal = best.lender; // the lender chosen at the best size
      const useBal = bal.id !== 'aave_v3';
      const feeBps = bal.feeBps;
      const lendable = bal.available === undefined ? null : bal.available;
      const lenderId = bal.id; const routeGasUsd = gasUsdFor(r.n, r.markets.map((m) => m.kind), lenderId); // this route's own gas
      // which limit the chosen size sits on (measurement only): the ladder's top is named for what made it the top —
      // the lenders' most cut rungs off (and was tried itself), or the contract's maxLoan replaced the rungs above it
      const lendCut = lendCap !== null && sizes.some((a) => a > lendCap);
      const sizeBound = best.sizeBound !== 'ladder-top' ? best.sizeBound
        : lendCut ? 'lender-liquidity'
        : contractCap !== undefined && ladder[ladder.length - 1] === contractCap && ladderAll.some((a) => a > contractCap) ? 'contract-cap'
        : 'ladder-top';
      // price impact per leg against a small probe pushed through the same legs
      const probe = E.usdToAsset(cfg.SLIPPAGE_PROBE_USD, r.asset.price8, r.asset.decimals);
      const impacts = [];
      const probeCost = []; // per-leg pool fee in bps, measured: a tiny probe against the pool's own marginal price
      const probeIO = []; // each leg's probe in and out, so impact can be measured again at another size
      let pin = probe;
      for (let i = 0; i < r.n; i++) {
        const pout = pin ? await quoteLeg(r.edges[i].m, r.edges[i].tin, r.edges[i].tout, pin) : null;
        // depth check: a tiny probe should get about the pool's own price. Under half of it means the pool has a
        // price but almost nothing behind it (drained, abandoned): benched for DEPTH_BENCH_HOURS (default 6) so it
        // stops taking the scan's quotes. Unknown price (rate not finite) is never benched.
        const er = r.edges[i].r;
        let got = null;
        if (pin && pout !== null && pout !== undefined && Number.isFinite(er) && er > 0) {
          got = Number(pout) / Number(pin) / er; // 0n out counts as 0% filled (it used to skip the bench)
          if (got < num(cfg.DEPTH_MIN_FILL, 0.5)) bench.set(r.edges[i].m.id, { until: Date.now() + num(cfg.DEPTH_BENCH_HOURS, 6) * 3600000, fillPct: Math.round(got * 1000) / 10, pair: [sym(r.edges[i].tin), sym(r.edges[i].tout)], venue: r.edges[i].m.venueId });
        }
        // the pool's own charge at this leg: what a tiny probe keeps against the marginal price (its impact is tiny)
        probeCost.push(Number.isFinite(got) ? Math.max(0, (1 - got) * 1e4) : null);
        impacts.push(pout ? E.impactBps({ amountIn: best.ins[i], amountOut: best.outs[i], probeIn: pin, probeOut: pout }) : null);
        probeIO.push(pout ? { pin, pout } : null);
        pin = pout || null;
      }
      const netUsd = E.assetToUsd(best.net, r.asset.price8, r.asset.decimals);
      const premiumUsd = E.assetToUsd(best.premium, r.asset.price8, r.asset.decimals);
      // where the cost actually is: pool fees and impact (measured), the loan fee actually chosen (often 0), and gas.
      // The fee per leg comes from the same model the cycle graph prices with (V3 tier, or the measured V2/Curve fee for
      // that venue); the probe is only a fallback, and only when it is plausible — an implausible probe is reported as
      // unknown rather than published as a cost.
      const metaFee = (m) => (m.kind === 'v3' ? (Number(m.fee) || 0) / 100
        : ['algebra', 'dromos', 'ramses'].includes(m.kind) ? null
        : deps.v2Fees && (deps.v2Fees[m.venueId] !== null && deps.v2Fees[m.venueId] !== undefined) ? Number(deps.v2Fees[m.venueId]) : null);
      const costs = CB.decompose({
        amountUsd: E.assetToUsd(best.amount, r.asset.price8, r.asset.decimals), netUsd, gasUsd: routeGasUsd, loanBps: feeBps,
        legs: r.edges.map((e, i) => ({ feeBps: metaFee(e.m) ?? (Number.isFinite(probeCost[i]) && probeCost[i] < 200 ? probeCost[i] : null), impactBps: impacts[i] })),
      });
      const cand = { ...best, netUsd, gasUsd: routeGasUsd, impacts, costs, impact1: impacts[0], impact2: impacts[r.n - 1] }; // gasUsd: the floor is 2× this route's gas
      // a Curve pool is tradeable only through a v2.3+ contract that allowlists it (there is no router path)
      const ex = (m) => { const routeReady = routeReadyNow(m); return { ...m, routeReady, pending: routeReady ? null : blocked(deps.contract, m, deps.v2Fees) }; };
      const rms = r.markets.map(ex);
      const route = { markets: rms, path: r.path, buy: rms[0], sell: rms[r.n - 1] };
      const decision = E.decide({ cand, cfg: { ...cfg, MAX_LEGS: contractLegs }, gasGwei, assetUsd: null, route, availableLiquidity: lendable, flashEnabled: bal.flashEnabled !== false });
      const a = useBal ? null : [deps.v4Flash, deps.morphoFlash, altFor(r.borrow)].find((l) => l && l.available.get(r.borrow) > 0n) || null; // what another lender would give (shown, not used): zero fee first
      const altOut = a && a.available.get(r.borrow) >= best.amount ? (() => {
        const fee = E.flashPremium(best.amount, a.feeBps);
        const feeUsd = E.assetToUsd(fee, r.asset.price8, r.asset.decimals);
        return { provider: a.id, feeBps: a.feeBps, feeUsd, netUsd: netUsd + premiumUsd - feeUsd, needsContractChange: !(flashKind(deps.contract) && (a.id === 'morpho_blue' ? deps.contract.morpho : a.id === 'uniswap_v4' ? deps.contract.v4 : deps.contract.vault) === a.vault) };
      })() : null;
      const syms = r.path.map(sym);
      const lk = CY.loopKey(r.edges);
      const loopSyms = [...syms.slice(lk.at, -1), ...syms.slice(0, lk.at), syms[lk.at]];
      const out = {
        approved: decision.approved, reasons: decision.reasons,
        borrowSymbol: syms[0], otherSymbol: syms.slice(1, -1).join('→'),
        buyOn: r.markets[0].id, sellOn: r.markets[r.n - 1].id,
        legsCount: r.n, path: syms, pathAddr: r.path,
        legs: r.edges.map((e, i) => ({ market: e.m.id, venue: e.m.venueId, kind: e.m.kind, from: syms[i], to: syms[i + 1], fee: e.m.fee || 0, probeCostBps: Number.isFinite(probeCost[i]) ? Math.round(probeCost[i] * 100) / 100 : null, impactBps: impacts[i], sendable: !!rms[i].executable, routeReady: rms[i].routeReady, pending: rms[i].pending, ...(e.m.quoteOnly ? { quoteOnly: true } : {}) })),
        costs,
        breakEvenBps: costs.totalBps, shortBps: costs.shortBps, mustFall: costs.mustFall,
        spotEdgeBps: Number.isFinite(r.c.spot) ? Math.round((r.c.spot / thr(r.borrow) - 1) * 1e5) / 10 : null,
        key: CY.keyOf(r.c), cycleKey: lk.key, loopPath: loopSyms, flip: r.c.flip || null, flipOf: r.c.flipOf || null,
        amountUsd: E.assetToUsd(best.amount, r.asset.price8, r.asset.decimals), sizeBound,
        grossUsd: E.assetToUsd(best.gross, r.asset.price8, r.asset.decimals),
        floorUsd: E.floorUsd(cfg, routeGasUsd),
        premiumUsd, gasUsdAssumed: routeGasUsd, netUsd, impact1: impacts[0], impact2: impacts[r.n - 1], impacts,
        flash: L.describe(bal, best.amount, best.premium), alt: altOut,
        quote: { amount: best.amount, outs: best.outs, out1: best.out1, out2: best.out2, premium: best.premium, contractProfit: best.contractProfit, net: best.net },
      };
      inCapCtx.set(out, { r, lenders, lo: ladder[0], hi: best.amount, probeIO });
      if (decision.approved) out.runParams = E.buildRunParams({ asset: r.borrow, tokenB: r.path[1], amount: best.amount, cand, route, cfg, assetPrice8: r.asset.price8, decimals: r.asset.decimals, nowSec: deps.nowSec, contract: deps.contract || null, source: bal.source, lender: bal.lender, v2Fees: deps.v2Fees || null });
      return out;
    } finally { progress('optimise', ++optDone, top.length); }
  })));
  const candidates = optimised.filter(Boolean);
  // The cost gate and the venue-coverage gate, applied BEFORE ranking (lib/gates.cjs; docs/EDGE-EVIDENCE.md).
  // The study's winners cleared a bar of 6.1 bps median and 47 bps at p90, against a 4.4 bps median divergence, and 60%
  // of real attempts used a venue the contract cannot execute. Divergence alone separated winners from controls 49% to
  // 43% and ran backwards above 25 bps, so edge that cannot pay its own costs is not an opportunity and is not ranked.
  const costGate = { tested: 0, passed: 0, rejected: 0, reasons: {}, medianBarBps: null, bestRejectedUsd: null };
  const gateBars = [];
  for (const c of candidates) {
    costGate.tested++;
    const premiumBps = c.flash && Number.isFinite(c.flash.feeBps) ? c.flash.feeBps : deps.premiumBps;
    const check = GATES.clearsCostBar({ edgeBps: c.amountUsd > 0 ? (c.grossUsd / c.amountUsd) * 1e4 : null, gasUsd: c.gasUsdAssumed, premiumBps, notionalUsd: c.amountUsd });
    const cov = GATES.venueCoverage(c.legs.map((l) => ({ venueId: l.venue, sendable: l.routeReady })), (m) => m.sendable);
    c.costBarBps = check.bar === null ? null : Math.round(check.bar * 10) / 10;
    c.edgeBps = check.edgeBps === null ? null : Math.round(check.edgeBps * 10) / 10;
    if (Number.isFinite(check.bar)) gateBars.push(check.bar);
    if (!check.ok || !cov.ok) {
      const why = !check.ok ? `cost bar: ${check.why}` : `venue coverage: ${cov.sendable} of ${cov.legs} legs sendable (${cov.missing.join(', ')})`;
      if (c.approved) { c.approved = false; }           // never ranked on a bar it cannot clear
      c.reasons = [...(c.reasons || []), why];
      c.gateRejected = why;
      costGate.rejected++;
      const k = !check.ok ? 'cost bar' : 'venue coverage';
      costGate.reasons[k] = (costGate.reasons[k] || 0) + 1;
      if (costGate.bestRejectedUsd === null || c.netUsd > costGate.bestRejectedUsd) costGate.bestRejectedUsd = c.netUsd;
    } else costGate.passed++;
  }
  gateBars.sort((a, b) => a - b);
  costGate.medianBarBps = gateBars.length ? Math.round(gateBars[Math.floor(gateBars.length / 2)] * 10) / 10 : null;

  // In-cap measure (measurement only; never approves, resizes or sends). A route refused ONLY because its net-best size
  // breaks MAX_SLIPPAGE_BPS is searched once more for the largest size inside the cap, between the ladder's smallest
  // size and the refused size, with the same quotes (this scan's block and batcher) and the same impact measure
  // (E.impactBps against the probe already quoted). The answer is recorded beside the refusal (inCapSizeUsd,
  // inCapNetUsd, inCapImpactBps); `approved`, `reasons` and `runParams` are never touched. Bounded: the top
  // INCAP_SEARCH_TOP such routes by net after gas (default 3, never more than 5), INCAP_SEARCH_ROUNDS bisection rounds
  // (default 6, never more than 6), so at most top × (rounds + 1) × legs extra quotes a scan. 0 turns it off.
  const IMPACT_ONLY = /^leg \d+ impact -?\d+ bps > cap /;
  const capTop = Math.max(0, Math.min(5, Math.floor(num(cfg.INCAP_SEARCH_TOP ?? process.env.INCAP_SEARCH_TOP, 3))));
  const capRounds = Math.max(0, Math.min(6, Math.floor(num(cfg.INCAP_SEARCH_ROUNDS ?? process.env.INCAP_SEARCH_ROUNDS, 6))));
  // Never in the fast lane, and never while an approved route waits on this scan's answer: the search's rounds are
  // sequential quotes, and a measurement must not delay a send.
  const eligible = candidates.filter((c) => !c.approved && c.reasons.length && c.reasons.every((x) => IMPACT_ONLY.test(x)) && inCapCtx.has(c));
  const inCapSkip = deps.onlyKeys ? 'fast lane' : candidates.some((c) => c.approved) ? 'an approved route is waiting' : null;
  const chosen = inCapSkip ? [] : [...eligible].sort((a, b) => b.netUsd - a.netUsd).slice(0, capTop);
  const inCap = { eligible: eligible.length, searched: 0, found: 0, quotes: 0, evals: 0, failed: 0, maxRounds: capRounds, maxRoutes: capTop, skipped: inCapSkip };
  await Promise.all(chosen.map((c) => optLim(async () => {
    const x = inCapCtx.get(c); const { r } = x;
    const meter = { quotes: 0 };
    const impactsAt = (res) => x.probeIO.map((p, i) => (p ? E.impactBps({ amountIn: res.ins[i], amountOut: res.outs[i], probeIn: p.pin, probeOut: p.pout }) : null));
    // a measurement, not a money path: a failed quote here ends this route's measurement, is recorded on the route
    // (inCapError) and counted (inCap.failed), and never costs the scan its other routes or changes a verdict
    let s;
    try { s = await E.inCapSize(mkEvalLenders(r, x.lenders, meter), impactsAt, x.lo, x.hi, Number(cfg.MAX_SLIPPAGE_BPS), capRounds); }
    catch (e) { inCap.failed++; inCap.quotes += meter.quotes; c.inCapQuotes = meter.quotes; c.inCapSizeUsd = null; c.inCapNetUsd = null; c.inCapImpactBps = null; c.inCapImpacts = null; c.inCapError = String((e && e.message) || e).replace(/https?:\/\/\S+/g, '[rpc-url]').slice(0, 160); return; }
    inCap.searched++; inCap.quotes += meter.quotes; inCap.evals += s.evals;
    c.inCapQuotes = meter.quotes; c.inCapRounds = s.rounds;
    if (!s.found) { c.inCapSizeUsd = null; c.inCapNetUsd = null; c.inCapImpactBps = null; c.inCapImpacts = null; return; }
    inCap.found++;
    c.inCapSizeUsd = E.assetToUsd(s.found.amount, r.asset.price8, r.asset.decimals);
    c.inCapNetUsd = E.assetToUsd(s.found.net, r.asset.price8, r.asset.decimals);
    c.inCapImpacts = s.impacts;
    c.inCapImpactBps = Math.max(...s.impacts);
  })));
  candidates.sort((a, b) => b.netUsd - a.netUsd || (a.borrowSymbol + a.buyOn + a.sellOn + a.path.join() < b.borrowSymbol + b.buyOn + b.sellOn + b.path.join() ? -1 : 1));

  if (deps.done) deps.done();
  // headline ranking: only cycles the deployed contract can trade, through prices an oracle or a sibling
  // quorum vouches for. The rest stay visible in excludedEdges with the reason, as research evidence — never
  // as ranked opportunities. Nothing here changes quoting or screening: no route is hidden from the engine.
  const edgeRow = (c, excluded) => {
    const addrs = [c.start, ...c.edges.map((e) => e.tout)];
    const row = {
      path: addrs.map(sym), pathAddr: addrs, venues: c.edges.map((e) => e.m.id),
      sendable: c.edges.map((e) => routeReadyNow(e.m)), priced: c.edges.map((e) => !unref.has(e.m.id)),
      edgeBps: Number.isFinite(c.spot) ? Math.round((c.spot / thr(c.start) - 1) * 1e5) / 10 : null,
    };
    if (excluded) row.excluded = excluded;
    return row;
  };
  const rankedEdges = [], excludedEdges = [];
  for (const c of base) {
    const badVenue = c.edges.find((e) => !routeReadyNow(e.m));
    const badPrice = !badVenue && c.edges.find((e) => unref.has(e.m.id));
    if (badVenue || badPrice) {
      if (excludedEdges.length < 10) {
        const why = badVenue
          ? (!badVenue.m.executable ? 'venue not executable: ' + badVenue.m.venueId
            : `venue awaiting allowlist: ${badVenue.m.venueId}${whyPending(badVenue.m) ? ` (${whyPending(badVenue.m).call})` : ''}`)
          : 'unrefereed pool price: ' + badPrice.m.id;
        excludedEdges.push(edgeRow(c, why));
      }
    } else if (rankedEdges.length < 10) rankedEdges.push(edgeRow(c));
    if (rankedEdges.length >= 10 && excludedEdges.length >= 10) break;
  }
  const gasGate = gasGwei > cfg.GAS_CEILING_GWEI;
  // profitability indicators: every one from this scan's block (or the previous scan for the price moves)
  const usdOf = (a, raw) => { const x = byAddr.get(a); return x && x.price8 ? E.assetToUsd(raw, x.price8, x.decimals) : null; };
  const indicators = {
    cycles: { checked: found.checked, pricesAllow: found.passed, nearMiss10bps: found.nearMiss, quoted: routes.length, flipsQuoted: flips.length, positiveAtScreenSize: screened.filter((x) => x.screenNetUsd > 0).length, optimised: candidates.length, approved: candidates.filter((c) => c.approved).length, byLegs: [2, 3, 4].map((n) => ({ legs: n, pricesAllow: found.cycles.filter((c) => c.edges.length === n).length })) },
    bestEdges: rankedEdges,
    excludedEdges,
    brokenPools: sane.broken.slice(0, 5).map((x) => ({ ...x, pair: x.pair.map(sym) })),
    thinPools: (sane.thin || []).length, depthMinUsd, deadRoutes,
    benchedPools: [...bench].slice(0, 10).map(([market, b]) => ({ market, venue: b.venue, pair: b.pair, fillPct: b.fillPct, untilIso: new Date(b.until).toISOString() })),
    spreads: deps.states ? CY.spreads(deps.markets, deps.states).slice(0, 10).map((x) => ({ ...x, pair: x.pair.map(sym) })) : [],
    moves: deps.states && deps.prevStates ? CY.moves(deps.markets, deps.states, deps.prevStates).slice(0, 10) : [],
    // every pair's price this block (the direction model's input: lib/direction.cjs)
    prices: deps.states ? CY.pairPrices(deps.markets, deps.states).map((x) => ({ key: x.pair.join('|'), pair: x.pair.map(sym), p: x.p, pools: x.pools })) : [],
    movedPools: deps.states && deps.prevStates ? CY.moves(deps.markets, deps.states, deps.prevStates).length : null,
    breakEven: { gasUsdByLegs: [2, 3, 4].map((n) => ({ legs: n, gasUsd: gasUsdFor(n) })), flashFeeBps: { aave_v3: deps.premiumBps, ...(alt ? { [alt.id]: alt.feeBps } : {}), ...(deps.morphoFlash ? { [deps.morphoFlash.id || 'morpho_blue']: deps.morphoFlash.feeBps } : {}), ...(deps.v4Flash ? { [deps.v4Flash.id || 'uniswap_v4']: deps.v4Flash.feeBps } : {}), ...(deps.balancerV3Flash ? { [deps.balancerV3Flash.id || 'balancer_v3']: deps.balancerV3Flash.feeBps } : {}) }, gasGwei, gasCeilingGwei: cfg.GAS_CEILING_GWEI, minNetUsd: cfg.MIN_NET_PROFIT_USD },
    // the answer to "which cost has to fall": averaged over every optimised route, and which cost dominates each one
    costModel: (() => {
      const cs = candidates.map((c) => c.costs).filter(Boolean);
      if (!cs.length) return null;
      const avg = (k) => Math.round((cs.reduce((s, c) => s + (Number(c[k]) || 0), 0) / cs.length) * 100) / 100;
      const tally = {};
      for (const c of cs) if (c.mustFall) tally[c.mustFall.cost] = (tally[c.mustFall.cost] || 0) + 1;
      return { routes: cs.length, avgFeeBps: avg('feeBps'), avgImpactBps: avg('impactBps'), avgLoanBps: avg('loanBps'), avgGasBps: avg('gasBps'), avgTotalBps: avg('totalBps'), avgShortBps: avg('shortBps'), mustFall: Object.entries(tally).sort((a, b) => b[1] - a[1]).map(([cost, n]) => ({ cost, n })) };
    })(),
    flashLiquidity: starts.map((a) => ({ symbol: sym(a), aaveUsd: byAddr.get(a).available !== null ? usdOf(a, byAddr.get(a).available) : null, altUsd: altFor(a) ? usdOf(a, alt.available.get(a)) : null })).sort((x, y) => (y.aaveUsd || 0) - (x.aaveUsd || 0)),
    // before the filters: raw gaps at the screen size, and what each filter blocked (with the best it would have netted)
    raw: { screenSizeUsd: cfg.SCREEN_SIZE_USD, screenSizesUsd: sizesUsd, smallOnly: screenTally.smallOnly, rescued: screenTally.rescued, bySize: screenTally.bySize, legQuotes: { ...legQuotes }, grossPositive: screened.filter((x) => x.screenGrossUsd > 0).length, beatsFlashFee: screened.filter((x) => x.screenGrossUsd > 0 && x.screenNetUsd + gasUsdFor(x.r.n) > 0).length, bestGrossUsd: screened.length ? Math.max(...screened.map((x) => x.screenGrossUsd)) : null },
    blockedBy: (() => {
      const cat = (why) => (/below floor/.test(why) ? 'profit floor' : /cost bar/.test(why) ? 'cost bar' : /venue coverage/.test(why) ? 'venue coverage' : /impact/.test(why) ? 'price impact cap' : /NOT_EXECUTABLE/.test(why) ? 'venue not executable' : /STANDBY_GAS/.test(why) ? 'gas ceiling' : /liquidity|flash-loanable/.test(why) ? 'flash liquidity' : /MAX_LEGS/.test(why) ? 'too many legs' : 'other');
      const t = {};
      for (const c of candidates) {
        if (c.approved) continue;
        const cs = [...new Set(c.reasons.map(cat))];
        for (const k of cs) { t[k] = t[k] || { routes: 0, onlyThis: 0, bestNetIfOnlyThis: null }; t[k].routes++; }
        if (cs.length === 1) { const k = cs[0]; t[k].onlyThis++; if (t[k].bestNetIfOnlyThis === null || c.netUsd > t[k].bestNetIfOnlyThis) t[k].bestNetIfOnlyThis = c.netUsd; }
      }
      return Object.entries(t).map(([filter, v]) => ({ filter, ...v })).sort((a, b) => b.routes - a.routes);
    })(),
    flips: candidates.filter((c) => c.flipOf).map((c) => ({ path: c.path, flip: c.flip, netUsd: c.netUsd, approved: c.approved })),
    // which limit each optimised route's chosen size sat on (null = inside the ladder), and the in-cap measure's cost
    sizeBound: candidates.reduce((t, c) => { const k = c.sizeBound || 'interior'; t[k] = (t[k] || 0) + 1; return t; }, {}),
    inCap,
    best: candidates[0] ? { path: candidates[0].path, legs: candidates[0].legsCount, amountUsd: candidates[0].amountUsd, netUsd: candidates[0].netUsd, altNetUsd: candidates[0].alt ? candidates[0].alt.netUsd : null } : null,
  };
  // Stale-thin signal (lib/gates.cjs, read-only): the one pattern the study rewarded (LSETH paid three times, ~$86).
  // A thin pool whose price moved, no other pool of the same pair moving in the same interval (this scan's proxy for
  // "no competing trade took it back"), and edge left after the cost bar. Depth is judged only where this scan reads
  // it (V2 reserves); a concentrated pool's depth is unknown here and is reported as unknown, never guessed. This
  // never approves anything: it names pools for the research pass.
  const staleThin = [];
  if (deps.states && deps.prevStates) {
    const mid = new Map(CY.pairPrices(deps.markets, deps.states).map((x) => [x.pair.map(String).sort().join('|'), x.p]));
    const moved = CY.moves(deps.markets, deps.states, deps.prevStates);
    const movedIds = new Set(moved.map((x) => x.market));
    const byPair = new Map();
    for (const m of deps.markets) { const k = m.pair.map(String).sort().join('|'); if (!byPair.has(k)) byPair.set(k, []); byPair.get(k).push(m); }
    const bar = GATES.costBarBps({ gasUsd, premiumBps: deps.premiumBps, notionalUsd: Number(cfg.SCREEN_SIZE_USD) });
    for (const mv of moved.slice(0, 40)) {
      const m = deps.markets.find((x) => x.id === mv.market); const st = deps.states.get(mv.market);
      if (!m || !st || st.r0 === undefined || st.r1 === undefined) continue; // depth unknown: not judged
      const pa = usdPerRaw.get(String(m.pair[0]).toLowerCase()) || 0, pb = usdPerRaw.get(String(m.pair[1]).toLowerCase()) || 0;
      const depthUsd = Math.min(Number(st.r0) * pa, Number(st.r1) * pb);
      const k = m.pair.map(String).sort().join('|');
      const base = String(m.pair[0]) < String(m.pair[1]) ? m.pair[0] : m.pair[1];
      const own = CY.rate({ ...m, fee: 0 }, base, st);
      const median = mid.get(k);
      const edgeBps = own > 0 && median > 0 ? Math.abs(own / median - 1) * 1e4 : null;
      const competing = (byPair.get(k) || []).filter((x) => x.id !== m.id && movedIds.has(x.id)).length;
      const sig = GATES.staleThinSignal({ depthUsd, movedBps: mv.bps, competing, edgeBps, costBarBps: bar, minDepthUsd: depthMinUsd });
      if (sig.fire) staleThin.push({ venue: m.venueId, pool: m.id, pair: [sym(m.pair[0]), sym(m.pair[1])], depthUsd: Math.round(depthUsd), movedBps: mv.bps, edgeBps: Math.round(edgeBps * 10) / 10, costBarBps: bar === null ? null : Math.round(bar * 10) / 10 });
    }
  }
  indicators.staleThin = staleThin.slice(0, 5);
  indicators.costGate = costGate;
  // Uniswap V4 quote-only pools (lib/v4.cjs discoverQuoteOnly): the routes that needed one, never approved.
  indicators.v4QuoteOnly = v4QuoteOnlyOf(candidates, (() => { try { return require('./v4.cjs').status(); } catch (_) { return null; } })());
  if (typeof deps.saveBench === 'function') { try { deps.saveBench(bench); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* best effort */ } }
  return jsonSafe({
    blockNumber: deps.blockNumber, quotesPinnedToBlock: deps.blockNumber, nowSec: deps.nowSec,
    rpc: deps.batchStats ? { requests: deps.batchStats.rpc, calls: deps.batchStats.calls, batches: deps.batchStats.batches, fallbacks: deps.batchStats.fallbacks } : null,
    quotes: deps.counter ? { unique: deps.counter.n, failed: deps.counter.fail, reused: deps.counter.cached || 0 } : null,
    status: gasGate ? 'STANDBY_GAS_WAIT' : 'SCANNED',
    gasGwei, gasCostUsdAssumed: gasUsd, premiumBps: deps.premiumBps,
    marketsFound: deps.allMarkets.length, marketsUsable: deps.markets.length, brokenPools: sane.broken.length, routesEnumerated: routes.length, routesScreened: screened.length, routesDead: deadRoutes, optimised: candidates.length,
    approved: candidates.filter((c) => c.approved).length,
    candidates, indicators, hot: base.slice(0, num(cfg.HOT_CYCLES, 40)).map(CY.keyOf), tookMs: Date.now() - t0,
  });
}

/**
 * Routes through a quote-only V4 pool (a leg with quoteOnly). One COUNTS as an opportunity that needed V4 when every
 * other leg is route-ready, it clears the cost bar and its quoted amount after all costs reaches the floor: the only
 * thing missing is a contract that can trade that pool. Each such candidate gets c.v4QuoteOnly; it is never approved
 * here and never enters the verdict (lib/session.cjs counts its episodes apart).
 */
function v4QuoteOnlyOf(candidates, discovery = null) {
  const routes = [];
  for (const c of candidates || []) {
    if (!Array.isArray(c.legs) || !c.legs.some((l) => l.quoteOnly)) continue;
    const others = c.legs.every((l) => l.quoteOnly || l.routeReady);
    const costs = !String(c.gateRejected || '').startsWith('cost bar');
    const floor = Number.isFinite(c.netUsd) && Number.isFinite(c.floorUsd) && c.netUsd > 0 && c.netUsd >= c.floorUsd;
    c.v4QuoteOnly = { otherLegsRouteReady: others, clearsCostBar: costs, clearsFloor: floor, counts: others && costs && floor };
    routes.push(c);
  }
  const counted = routes.filter((c) => c.v4QuoteOnly.counts && !c.approved);
  const best = counted.reduce((b, c) => (b === null || c.netUsd > b.netUsd ? c : b), null);
  return { routes: routes.length, counted: counted.length, sumNetUsd: counted.reduce((s, c) => s + c.netUsd, 0), best: best ? { path: best.path, netUsd: best.netUsd, pools: best.legs.filter((l) => l.quoteOnly).map((l) => l.market) } : null, discovery };
}

module.exports = { runScan, jsonSafe, v4QuoteOnlyOf };
