#!/usr/bin/env node
// PURPOSE: Competitor-intel: why the winners win, and the smallest change that closes each gap.
// competitor-intel: why the winners win, and the smallest change that closes each gap.
//
// Anti-dummy rule: NOTHING here is estimated. A gap is one of:
//   measured-local  — seen in our own chain reads (research.json, scan telemetry, venue verification)
//   published-study  — reported in a named public study, with the citation attached
// There are no coverage percentages, no win-rate numbers, no invented deltas. Where a count exists
// (our own research output), the exact number and its source file are printed next to it.
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : dflt;
};
const CHRONOS = path.resolve(opt('--dir', 'ingest/chronos-console'));
const OUT = path.resolve(opt('--out', 'tooling/schema/competitor-gaps.json'));
const RESEARCH = path.resolve(opt('--research', path.join(CHRONOS, 'data', 'research.json')));

// Factories from our own research window, identified by their VERIFIED on-chain source (Etherscan,
// chain 42161, 2026-11-27) — not by memory, not by a list. Unverified stays unknown.
const IDENTIFIED = {
  '0x1a3c9b1d2f0529d97f2afc5136cc23e58f1fd35b': 'AlgebraFactory (Algebra V1.9 directional-fee concentrated-liquidity factory; contracts/AlgebraFactory.sol)',
  '0x88a60ee77392577c355c0acb2a8d476d5a4ec03a': 'CLFactory (concentrated-liquidity factory with voter/gauge; contracts/core/CLFactory.sol)',
};

const venues = JSON.parse(fs.readFileSync(path.join(CHRONOS, 'venues.json'), 'utf8')).venues;
const have = new Map(venues.map((v) => [v.id, v]));
const ALIAS = { curve: 'curve_stable', balancer: '__lender_only__' };
const present = (family) => {
  const id = ALIAS[family] || family;
  if (id === '__lender_only__') return { state: 'lender-only', note: 'Balancer Vault is a loan source in our config, not a routed swap venue' };
  const v = have.get(id);
  if (!v) return { state: 'absent' };
  if (v.executable === false) return { state: 'present-not-executable', venue: v };
  return { state: 'covered', venue: v };
};

// Venue families the winners demonstrably trade, each with its public evidence. No weights, no shares.
const FAMILIES = [
  { family: 'uniswap_v3', label: 'Uniswap V3', feeModel: 'static tiers', evidence: 'published-study: Uniswap v2/v3/v4 swaps appear across the winner flow (arXiv 2511.18328); our own venues verify on-chain' },
  { family: 'uniswap_v4', label: 'Uniswap V4 (hooks + flash accounting)', feeModel: 'dynamic/hook', evidence: 'published-study: Arbitrum bots observed using V4 flash accounting (Devils in the Opcodes); v4 launched on Arbitrum Jan 2025 (Arbitrum H1 2025 report). We borrow from V4; we do not route swaps through it' },
  { family: 'uniswap_v2', label: 'Uniswap V2', feeModel: '0.30%', evidence: 'published-study: present in winner swap legs (arXiv 2511.18328)' },
  { family: 'sushi_v3', label: 'SushiSwap V3', feeModel: 'static tiers', evidence: 'published-study: present in winner swap legs (arXiv 2511.18328); quoter+router verified on-chain 2026-11-27' },
  { family: 'sushi_v2', label: 'SushiSwap V2', feeModel: '0.30%', evidence: 'published-study: present in winner swap legs; router verified on-chain 2026-11-27' },
  { family: 'pancake_v3', label: 'PancakeSwap V3', feeModel: 'static tiers', evidence: 'published-study: present in winner swap legs; verified via Blockscout 2026-11-23' },
  { family: 'pancake_v2', label: 'PancakeSwap V2', feeModel: '0.25%', evidence: 'published-study: present in winner swap legs; verified via Blockscout 2026-11-23' },
  { family: 'camelot_v3', label: 'Camelot V3 (Algebra, dynamic fee)', feeModel: 'dynamic', evidence: 'published-study: Algebra-based dynamic fees in the winner set (arXiv 2511.18328; Eco/Camelot docs). camelot_v2 is registered but executable=false' },
  { family: 'fluid', label: 'Fluid', feeModel: 'dynamic', evidence: 'published-study: named among the winner venues (arXiv 2511.18328). Not registered' },
  { family: 'curve', label: 'Curve', feeModel: 'bonding curve', evidence: 'published-study: the one major venue the leader studies exclude for lack of comparable swap events (arXiv 2511.18328) — a possible quiet corner. Registered as curve_stable, tradeable via v2.3+ allowlisted pools' },
  { family: 'balancer', label: 'Balancer (pools)', feeModel: 'weighted pools', evidence: 'published-study: dominant flash-loan source for arb on rollups (Rolling in the Shadows, arXiv 2405.00138v2). Registered as a lender (VAULT on contract v2+)' },
];

let research = null;
try {
  if (fs.existsSync(RESEARCH)) research = JSON.parse(fs.readFileSync(RESEARCH, 'utf8'));
} catch { research = null; }

const gaps = [];
const add = (gap, basis, evidence, fix, cost, needsOwnerApproval) =>
  gaps.push({ gap, basis, evidence, fix, cost, needsOwnerApproval });

// 1) families we do not cover — stated as a list, not a percentage
for (const w of FAMILIES) {
  const p = present(w.family);
  if (p.state === 'covered' || p.state === 'lender-only') continue;
  add(
    `venue:${w.family}`,
    'published-study',
    `${w.label} (${w.feeModel}). ${w.evidence}. Status in our config: ${p.state === 'present-not-executable' ? 'registered but executable=false — the adapter is missing' : 'not registered'}.`,
    p.state === 'present-not-executable'
      ? `Write the swap adapter, deploy a new contract generation, allowlist the factory after an on-chain factory() check.`
      : `Find the canonical factory/quoter addresses, verify factory() and one pool on-chain, then register the venue.`,
    p.state === 'present-not-executable' ? 'contract' : 'code',
    p.state === 'present-not-executable',
  );
}

// 2) fee-model blind spot
add(
  'fee-model:dynamic',
  'published-study',
  'Camelot V3 (Algebra), Fluid and Uniswap V4 hooks price per pool or per hook. A static tier table mis-prices them, so their best pools are silently dropped. (arXiv 2511.18328; Camelot docs)',
  'Quote dynamic-fee venues through their own quoter each block; treat the quote as ground truth and the fee as derived.',
  'code',
  false,
);

// 3) ordering latency
add(
  'latency:ordering',
  'published-study',
  'Arbitrum One moved to a priority-gas auction in 125 ms rounds with a paid Fast Feed on 23 Sep 2026; Timeboost is off. (Arbitrum PGA/Fast Feed docs)',
  'Subscribe to the sequencer feed / Fast Feed, recompute on each state change, attach a priority fee derived from expected net (capped by GAS_CEILING_GWEI).',
  'ops',
  false,
);

// 4) private mempool reality
add(
  'latency:mempool',
  'published-study',
  'Arbitrum holds transactions private until sequencing; there is no public pending pool to watch. (Arbitrum sequencer docs)',
  'React to materialised state only. Remove any pending-tx assumption from the roadmap.',
  'code',
  false,
);

// 5) CEX-DEX gap — the honest big one
add(
  'cex-gap',
  'published-study',
  'Nine of the top ten timeboosted contracts were CEX-DEX bots; three entities won 99.74% of Timeboost auctions (Apr 2025-Apr 2026, arXiv 2509.22143v3). A DEX-only scanner cannot see those trades.',
  'Stay DEX-DEX and specialise in long-tail pools, or add a read-only CEX reference feed for a sanity signal only (trading it needs inventory).',
  'ops',
  true,
);

// 6) revert-cost probing
add(
  'probe:cheap-reverts',
  'published-study',
  'One observed Arbitrum operator: 1,984 txs over 666 blocks, 8 profitable, $6.55 revenue, $2.53 net — reverts as price probes. (Devils in the Opcodes)',
  'Bounded probe mode: N atomic attempts per block, each self-checking profitability on-chain and reverting under the floor; hard-cap probes per day and count failed-probe gas in the daily spend cap.',
  'code',
  true,
);

// 7) sizing
add(
  'sizing:ladder',
  'published-study',
  'Median DEX-DEX winner ≈ $0.02, mean ≈ $0.78 (arXiv 2509.22143v3). Fixed large sizes price out of most of the distribution.',
  'Size per opportunity from the impact curve (marginal net positive); keep the ladder as the hard ceiling.',
  'code',
  false,
);

// 8) our own research, when it exists — ranked by OUR counts, not by estimates
if (research) {
  const lack = (research.venuesYouLack || []).slice(0, 8);
  for (const u of lack) {
    const name = IDENTIFIED[String(u.factory).toLowerCase()];
    add(
      `venue:unknown:${String(u.factory).slice(0, 10)}`,
      'measured-local',
      `${u.swaps} competitor swaps in our own research window (${research.from || '?'} to ${research.to || '?'}, file ${path.relative(process.cwd(), RESEARCH)}) through factory ${u.factory} that we do not cover.` +
        (name ? ` Identified on-chain as ${name}.` : ' Source unverified on Etherscan — identity still open.'),
      name
        ? `Verify one pool's quoter against this factory, register the venue with its quoter, then allowlist the factory on the contract.`
        : 'Identify the venue behind that factory (Etherscan source + one pool read), then register or adapt it.',
      'code',
      false,
    );
  }
} else {
  add(
    'evidence:research-missing',
    'measured-local',
    `No research snapshot at ${path.relative(process.cwd(), RESEARCH)}. Every gap above is from published studies, not from our own chain reads.`,
    'Run `chronos research` with an RPC set, then re-run this tool so unknown venues are ranked by our own competitor counts.',
    'ops',
    false,
  );
}

// order: our own measurements first (they describe OUR chain), then by cheapest fix
const COST_ORDER = { code: 0, ops: 1, contract: 2 };
gaps.sort((a, b) =>
  (a.basis === 'measured-local' ? 0 : 1) - (b.basis === 'measured-local' ? 0 : 1) ||
  COST_ORDER[a.cost] - COST_ORDER[b.cost],
);

const coverage = FAMILIES.map((w) => ({ family: w.family, status: present(w.family).state }));

const report = {
  at: new Date().toISOString(),
  rule: 'no estimated numbers: every count names its source file, every claim names its study',
  coverage,
  covered: coverage.filter((c) => c.status === 'covered' || c.status === 'lender-only').map((c) => c.family),
  notCovered: coverage.filter((c) => c.status !== 'covered' && c.status !== 'lender-only').map((c) => ({ family: c.family, status: c.status })),
  researchUsed: research ? path.relative(process.cwd(), RESEARCH) : null,
  gaps,
  topThree: gaps.slice(0, 3).map((g) => g.gap),
};
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(report, null, 2));

console.log(`\nCompetitor gap report — ${report.covered.length}/${coverage.length} winner families covered or lender-integrated`);
console.log(`research: ${report.researchUsed || 'none (published studies only)'}\n`);
gaps.forEach((g, i) => {
  console.log(`${String(i + 1).padStart(2)}. [${g.basis}] [${g.cost}${g.needsOwnerApproval ? ', owner YES' : ''}] ${g.gap}`);
  console.log(`    why: ${g.evidence}`);
  console.log(`    fix: ${g.fix}\n`);
});
console.log(`→ ${path.relative(process.cwd(), OUT)}\n`);
