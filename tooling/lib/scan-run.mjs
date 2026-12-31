#!/usr/bin/env node
// PURPOSE: Scan-run: deploy the Chronos scanner unattended, in shadow, and judge what it finds.
// scan-run: deploy the Chronos scanner unattended, in shadow, and judge what it finds.
//
// Hard guarantees:
//   * SHADOW ONLY. This runner never has an executor, never signs, and refuses to run if
//     CHRONOS_EXECUTOR_KMS_KEY + CHRONOS_EXECUTOR_ADDRESS are both set (that is live territory:
//     use `chronos mainnet` with the owner present, not this script).
//   * Policy values are Chronos's own documented suggestions from lib/catalog.cjs, injected as env
//     only for this process. Nothing is written into .env (a non-release file there fails `chronos verify`).
//   * A "profit" is only reported after the plausibility guard: a cross-venue edge far above what a
//     real pool pair can hold is a stale/broken pool, not an opportunity.
//
// usage:
//   node tooling/lib/scan-run.mjs                      # one shadow scan on the public RPC
//   node tooling/lib/scan-run.mjs --rpc https://...    # your own node
//   node tooling/lib/scan-run.mjs --loop 5 --gap 15    # 5 scans, 15 s apart
//   node tooling/lib/scan-run.mjs --json
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const CHRONOS = path.resolve(opt('--dir', 'ingest/chronos-console'));
const OUT = path.resolve(opt('--out', 'tooling/schema/scan-opportunities.json'));
const RPC = opt('--rpc', process.env.ARB_ONE_RPC || process.env.ARB_RPC_URL || 'https://arb1.arbitrum.io/rpc');
const LOOPS = Number(opt('--loop', '1')) || 1;
const GAP = Number(opt('--gap', '15')) * 1000;
const AS_JSON = args.includes('--json');

// Chronos's own suggestions (lib/catalog.cjs). Owner can override any of them via the environment.
const POLICY = {
  MIN_NET_PROFIT_USD: '0.05',
  MAX_SLIPPAGE_BPS: '35',
  GAS_CEILING_GWEI: '0.05',
  GAS_UNITS_ASSUMED: '900000',
  SIZE_LADDER_USD: '200,500,1000,2500,5000,10000,25000',
  SCREEN_SIZE_USD: '1000',
  SCAN_TOPK: '12',
  OPT_REFINE_ITERS: '16',
  MIN_PROFIT_CAPTURE_BPS: '5000',
  SLIPPAGE_PROBE_USD: '10',
  DEADLINE_SECONDS: '120',
};

// A real DEX-DEX cycle between the venues we cover does not hold thousands of bps for long; that is
// the signature of a stale reserve or a pool we should exclude, not free money.
const IMPLAUSIBLE_BPS = Number(opt('--max-bps', '1500'));

const rpcCall = async (method, params = []) => {
  const r = await fetch(RPC, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(15000),
  });
  const j = await r.json();
  if (j.error) throw new Error(`${method}: ${j.error.message}`);
  return j.result;
};

async function preflight() {
  const out = { rpc: RPC.replace(/\/\/[^@]*@/, '//***@'), checks: [] };
  const t0 = Date.now();
  const chainId = await rpcCall('eth_chainId');
  out.checks.push({ check: 'chainId is Arbitrum One (42161)', ok: chainId === '0xa4b1', value: chainId });
  const block = Number(BigInt(await rpcCall('eth_blockNumber')));
  const gas = Number(BigInt(await rpcCall('eth_gasPrice'))) / 1e9;
  out.checks.push({ check: 'block advancing', ok: block > 0, value: block });
  out.checks.push({ check: 'gas under ceiling', ok: gas <= Number(process.env.GAS_CEILING_GWEI || POLICY.GAS_CEILING_GWEI), value: `${gas.toFixed(4)} gwei` });
  out.latencyMs = Date.now() - t0;
  out.block = block;
  out.gasGwei = gas;

  // live-safety guard: this runner is shadow-only by construction
  const liveKeys = ['CHRONOS_EXECUTOR_KMS_KEY', 'CHRONOS_EXECUTOR_ADDRESS', 'CHRONOS_FLASH_ARB_ADDRESS'].filter((k) => process.env[k]);
  out.checks.push({
    check: 'shadow-only runner (no executor configured)',
    ok: liveKeys.length === 0,
    value: liveKeys.length ? `refusing: ${liveKeys.join(', ')} set — use \`chronos mainnet\` with the owner present` : 'shadow',
  });
  return out;
}

// venues.json is the source of truth for what the deployed contract can actually call.
const VENUES = JSON.parse(fs.readFileSync(path.join(CHRONOS, 'venues.json'), 'utf8')).venues;
const EXECUTABLE = new Map(VENUES.map((v) => [v.id, v.executable !== false]));

function parseVerdict(edge) {
  const bps = Number(edge.edgeBps) || 0;
  // 1. the engine now reports per leg whether the deployed contract can call it. That flag decides;
  //    the venues.json lookup covers only scan files written before the flag existed.
  const exec = Array.isArray(edge.executable) ? edge.executable : null;
  const hops = edge.venues || [];
  const blocked = exec
    ? exec.some((x) => !x)
    : hops.map((h) => String(h).split(':')[0]).filter((id) => EXECUTABLE.get(id) === false).length > 0;
  if (blocked) {
    return {
      verdict: 'not-tradable',
      why: 'at least one leg runs through a venue the deployed contract has no adapter for — the quoted edge cannot be captured at any price',
      action: 'ignore for execution; file as a contract change request (adapter) if the venue keeps winning for competitors',
    };
  }
  // 2. identity is an ADDRESS, never a display symbol. USDC.e and native USDC render as the same word
  //    but are different tokens; only a repeated address is a degenerate hop. Without addresses the check
  //    cannot run, and the edge is judged on its size alone.
  const addrs = Array.isArray(edge.pathAddr) && edge.pathAddr.length ? edge.pathAddr : null;
  if (addrs) {
    const dup = addrs.findIndex((a, i) => i > 0 && String(a).toLowerCase() === String(addrs[i - 1]).toLowerCase());
    if (dup > 0) {
      return {
        verdict: 'degenerate-cycle',
        why: `hop ${dup} re-enters ${addrs[dup]}: the same token address twice in a row, so the cycle trades a token against itself`,
        action: 'exclude the pool on that hop (stale or imbalanced reserves) before trusting any edge that contains it',
      };
    }
  }

  if (bps > IMPLAUSIBLE_BPS) {
    return {
      verdict: 'suspect-stale',
      why: `${bps.toFixed(0)} bps on ${edge.path.join('→')} is far above a real cross-venue spread (guard ${IMPLAUSIBLE_BPS} bps): almost always a stale reserve or a pool that should be excluded, not a tradeable edge.`,
      action: 'add the offending pool to the broken-pool rule and re-scan; if it survives a fresh block, inspect its reserves on-chain',
    };
  }
  if (bps <= 0) return { verdict: 'none', why: 'no positive edge', action: null };
  return { verdict: 'candidate', why: `${bps.toFixed(1)} bps edge inside the plausible band`, action: 'shadow-test at the ladder sizes before anything else' };
}

function judge(scan) {
  const ind = scan.indicators || {};
  const cyc = ind.cycles || {};
  const edges = (ind.bestEdges || []).map((e) => ({ ...e, ...parseVerdict(e) }));
  const brokenN = Array.isArray(scan.brokenPools) ? scan.brokenPools.length : Number(scan.brokenPools) || 0;
  return {
    block: scan.blockNumber,
    status: scan.status,
    gasGwei: scan.gasGwei,
    premiumBps: scan.premiumBps,
    markets: { found: scan.marketsFound, usable: scan.marketsUsable, broken: brokenN },
    cycles: {
      checked: cyc.checked,
      pricesAllow: cyc.pricesAllow,
      nearMiss10bps: cyc.nearMiss10bps,
      quoted: cyc.quoted,
      positiveAtScreenSize: cyc.positiveAtScreenSize,
      approved: cyc.approved,
    },
    quotes: scan.quotes,
    approved: scan.approved,
    candidates: scan.candidates || [],
    bestEdges: edges,
    realOpportunities: edges.filter((e) => e.verdict === 'candidate'),
    suspects: edges.filter((e) => e.verdict === 'suspect-stale' || e.verdict === 'degenerate-cycle'),
    untradable: edges.filter((e) => e.verdict === 'not-tradable'),
    // the engine's own exclusion list: cycles it refused to rank, with its reason. Research evidence, kept verbatim.
    excluded: (scan.indicators.excludedEdges || []).map((e) => ({ path: e.path, reason: e.excluded, edgeBps: e.edgeBps, venues: (e.venues || []).slice(0, 4) })),
    interpretation:
      scan.approved > 0
        ? `${scan.approved} route(s) cleared the floor at this block — shadow-test them next, nothing has been sent.`
        : cyc.nearMiss10bps > 0
          ? `No route cleared the floor. ${cyc.nearMiss10bps} cycle(s) were within 10 bps of break-even: spreads exist but gas + loan premium + fees eat them. Tighten gas (calibrate GAS_UNITS_ASSUMED) and cover more venues before expecting fills.`
          : 'No route came close at this block. This is a normal quiet block for a small venue set, not a bug.',
    tookMs: scan.tookMs,
  };
}

function runOnce(i) {
  const env = { ...process.env, ARB_ONE_RPC: RPC, ARB_RPC_URL: RPC };
  for (const [k, v] of Object.entries(POLICY)) if (!env[k]) env[k] = v;
  const t0 = Date.now();
  const r = spawnSync(process.execPath, ['bin/chronos.cjs', 'scan'], { cwd: CHRONOS, env, encoding: 'utf8', timeout: 280000 });
  const raw = ((r.stdout || '') + (r.stderr || '')).trim();
  const scanFile = path.join(CHRONOS, 'data', 'last_scan.json');
  if (!fs.existsSync(scanFile)) throw new Error(`scan produced no data/last_scan.json (exit ${r.status}): ${raw.slice(-400)}`);
  const scan = JSON.parse(fs.readFileSync(scanFile, 'utf8'));
  return { i, at: new Date().toISOString(), wallMs: Date.now() - t0, exit: r.status, tail: raw.split('\n').slice(-6), ...judge(scan) };
}

const main = async () => {
  const report = { at: new Date().toISOString(), mode: 'shadow', nothingSent: true };
  const pre = await preflight();
  report.preflight = pre;
  const failed = pre.checks.filter((c) => !c.ok);
  if (failed.length) {
    report.blocked = failed.map((c) => c.check);
    if (AS_JSON) console.log(JSON.stringify(report, null, 2));
    else {
      console.log('\n✗ preflight failed — the scanner was not started');
      for (const c of failed) console.log(`  ✗ ${c.check}: ${c.value}`);
    }
    process.exitCode = 2;
    return;
  }
  const runs = [];
  for (let i = 0; i < LOOPS; i++) {
    try { runs.push(runOnce(i)); } catch (e) { runs.push({ i, error: e.message }); }
    if (i < LOOPS - 1) spawnSync('sleep', [String(GAP / 1000)]);
  }
  report.runs = runs;
  report.summary = {
    scans: runs.filter((r) => !r.error).length,
    errors: runs.filter((r) => r.error).length,
    totalApproved: runs.reduce((a, r) => a + (r.approved || 0), 0),
    totalRealCandidates: runs.reduce((a, r) => a + (r.realOpportunities || []).length, 0),
    totalSuspects: runs.reduce((a, r) => a + (r.suspects || []).length, 0),
    totalUntradable: runs.reduce((a, r) => a + (r.untradable || []).length, 0),
    totalExcluded: runs.reduce((a, r) => a + (r.excluded || []).length, 0),
  };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(report, null, 2));

  if (AS_JSON) { console.log(JSON.stringify(report, null, 2)); return; }
  console.log(`\nSHADOW SCAN — nothing was sent — ${pre.rpc} (${pre.latencyMs} ms)`);
  for (const r of runs) {
    if (r.error) { console.log(`  ✗ run ${r.i}: ${r.error}`); continue; }
    console.log(`\n  block ${r.block} · status ${r.status} · gas ${r.gasGwei} gwei · Aave premium ${r.premiumBps} bps · ${r.tookMs} ms`);
    console.log(`  markets ${r.markets.usable}/${r.markets.found} usable (${r.markets.broken} broken) · quotes ${r.quotes.unique} unique (${r.quotes.failed} failed)`);
    console.log(`  cycles checked ${r.cycles.checked.toLocaleString()} · within 10 bps ${r.cycles.nearMiss10bps} · quoted ${r.cycles.quoted} · approved ${r.approved}`);
    if (r.realOpportunities.length) for (const e of r.realOpportunities) console.log(`  ✓ CANDIDATE ${e.edgeBps.toFixed(1)} bps  ${e.path.join('→')}  via ${e.venues.join(' | ')}`);
    for (const s of r.suspects.slice(0, 3)) console.log(`  ! suspect  ${s.edgeBps.toFixed(0)} bps  ${s.path.join('→')}  → ${s.action}`);
    for (const x of (r.excluded || []).slice(0, 3)) console.log(`  - excluded ${(x.edgeBps === null || x.edgeBps === undefined) ? 'n/a' : x.edgeBps.toFixed(0) + ' bps'}  ${(x.path || []).join('→')}  [${x.reason}]`);
    console.log(`  → ${r.interpretation}`);
  }
  console.log(`\nsummary: ${report.summary.totalApproved} approved · ${report.summary.totalRealCandidates} real candidate(s) · ${report.summary.totalSuspects} stale-looking edge(s) · ${report.summary.totalExcluded} excluded by the engine`);
  console.log(`→ ${path.relative(process.cwd(), OUT)}\n`);
};

export { parseVerdict };

// run only when executed directly, so the guard can be unit-tested
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error('scan-run: ' + e.message); process.exitCode = 1; });
}
