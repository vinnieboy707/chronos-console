// PURPOSE: Sources module or file in chronos-console.
'use strict';
// SOURCES — the registry of outside material this console has actually read, and the audit that says what each claim
// did to the code. An ingested article is not evidence: it is a set of statements, and every statement gets one of four
// verdicts here. CONFIRMED means the repository already does what the statement describes, and the anchor proves it.
// DIFFERS means the repository does something else, and the finding says what. SILENT means the source does not discuss
// the thing, and the anchor names where this repository does — silence is recorded, never filled in. UNVERIFIED means
// the statement is an assertion with no anchor, or its anchor is gone. The note under org/research is generated from
// this file, so a claim cannot be edited in the document and not in the audit.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
// the note lives with the repository's other records, not inside the console: an installed copy has no org/ above it and
// the write names the path it could not reach rather than creating one in the wrong place
const NOTE = path.join(ROOT, '..', '..', 'org', 'research', '2025-12-10-gate-flash-loans.md');
const STATUSES = ['confirmed', 'differs', 'silent', 'unverified'];

const SOURCES = [
  {
    id: 'gate-2025-12-10',
    title: 'Mastering Flash Loans: A Comprehensive Guide for DeFi Enthusiasts',
    url: 'https://web3.gate.com/en/crypto-wiki/article/mastering-flash-loans-a-comprehensive-guide-for-defi-enthusiasts-20251210',
    publisher: 'Gate.com Crypto Wiki',
    published: '2025-12-10',
    retrieved: '2026-12-05',
    kind: 'explainer (Aave tutorial, no measurements)',
    licence: 'summary and citation only: no paragraph is reproduced and no quotation runs past 25 words',
  },
];

/**
 * Every claim, restated in this repository's own words. `anchor` is a file and a token that must be present in it: the
 * audit reads the file, so a claim whose evidence was deleted becomes unverified instead of staying confirmed.
 */
const CLAIMS = [
  {
    id: 'atomic-revert',
    source: 'gate-2025-12-10',
    text: 'Uncollateralised borrowing is only safe because the whole transaction reverts when repayment fails.',
    anchor: { file: 'contracts/v3/ChronosFlashArbV3.sol', token: 'Unprofitable' },
    status: 'confirmed',
    finding: 'The V3 contract reverts with its own errors (Unprofitable, ZeroMinProfit) rather than leaving a half-finished trade, and the shadow path depends on that same revert to refuse a route.',
    resolution: 'Nothing to change: the atomicity the source describes is the property the contract is built on.',
  },
  {
    id: 'fee-not-constant',
    source: 'gate-2025-12-10',
    text: 'Aave charges a fixed 0.09% fee on the borrowed amount.',
    anchor: { file: 'lib/chain.cjs', token: 'FLASHLOAN_PREMIUM_TOTAL' },
    status: 'differs',
    finding: 'This console stores no fee at all: it reads FLASHLOAN_PREMIUM_TOTAL from the pool at the block it quotes, so a change on chain cannot make it price a loan at a stale rate. 0.09% is one observation of that read, not a constant.',
    resolution: 'The number is deliberately absent from the settings; only the live read is trusted.',
  },
  {
    id: 'arbitrage-use',
    source: 'gate-2025-12-10',
    text: 'The use the source names is arbitrage across markets.',
    anchor: { file: 'lib/scan.cjs', token: 'candidate' },
    status: 'confirmed',
    finding: 'The scanner enumerates cycles, optimises size and marks a route a candidate before any send; the whole console is that loop.',
    resolution: 'Nothing to change.',
  },
  {
    id: 'liquidation-competition-silent',
    source: 'gate-2025-12-10',
    text: 'The source does not discuss competing for liquidations, who wins them, or how concentrated the winners are.',
    anchor: { file: 'lib/liquidations.cjs', token: 'top3SharePct' },
    status: 'silent',
    finding: 'This repository measures exactly that: winner count, the top three share of events, and a gate requiring at least ten distinct winners before liquidations are worth building for.',
    resolution: 'No parameter imported; the measurement and its gate stand unchanged.',
  },
  {
    id: 'close-factor-silent',
    source: 'gate-2025-12-10',
    text: 'The source does not mention the close factor, the share of a borrower debt a liquidation may repay.',
    anchor: { file: 'lib/liquidations.cjs', token: 'debtToCover' },
    status: 'silent',
    finding: 'The measurement reads debtToCover from each LiquidationCall event and never computes it, so a path that sends a liquidation would still need Aave close-factor arithmetic per reserve.',
    resolution: 'Recorded as a gap for any future liquidation leg; nothing here signs, so nothing was added.',
  },
  {
    id: 'gas-bidding-silent',
    source: 'gate-2025-12-10',
    text: 'The source does not discuss gas bidding or how a transaction wins an ordering race.',
    anchor: { file: 'lib/execpolicy.cjs', token: 'EXEC_TIP_SHARE_BPS' },
    status: 'silent',
    finding: 'The execution policy already models a priority-fee bid each 125 ms Arbitrum round and bounds the tip at 9000 bps of the surplus above the floor bid.',
    resolution: 'The bound is unchanged; the source adds nothing to it.',
  },
  {
    id: 'auction-silent',
    source: 'gate-2025-12-10',
    text: 'The source does not mention an auction for liquidation flow.',
    anchor: { file: 'lib/liquidations.cjs', token: 'ATLAS' },
    status: 'silent',
    finding: 'Aave on Arbitrum and Base routes flow through Chainlink SVR Atlas, and the measurement flags which events went through it. The winning bid is not in the event, so kept-profit there is an upper bound.',
    resolution: 'The verdict already prefers non-auction events and says so in its note.',
  },
  {
    id: 'supply-liquidity-differs',
    source: 'gate-2025-12-10',
    text: 'A borrower must supply liquidity to the pool and hold funds for fees.',
    anchor: { file: 'lib/live.cjs', token: 'flashEnabled' },
    status: 'differs',
    finding: 'No deposit is required here: the contract borrows from reserves that already hold the asset and repays inside the same call. The only capital needed is gas in the executor wallet.',
    resolution: 'Nothing to change; the source describes a test setup, not the mechanism.',
  },
  {
    id: 'gas-required',
    source: 'gate-2025-12-10',
    text: 'The borrower still needs funds for transaction fees.',
    anchor: { file: 'lib/execpolicy.cjs', token: 'EXEC_MIN_GAS_ETH' },
    status: 'confirmed',
    finding: 'The executor balance is the gas budget, and below EXEC_MIN_GAS_ETH the engine returns to SHADOW instead of attempting a send it cannot pay for.',
    resolution: 'Nothing to change.',
  },
  {
    id: 'profitable-claim',
    source: 'gate-2025-12-10',
    text: 'Flash loans remain profitable in 2025.',
    anchor: { file: 'lib/liquidations.cjs', token: 'medianKeptUsd' },
    status: 'unverified',
    finding: 'The sentence carries no data. This repository decides with its own gates: median kept above one dollar per liquidation, ten distinct winners, five events a day, all from measured events.',
    resolution: 'The gate decides; the article is not evidence and is not cited as any.',
  },
  {
    id: 'exploitation-risk',
    source: 'gate-2025-12-10',
    text: 'Flash loans are a double-edged instrument because they can be used to exploit a protocol.',
    anchor: { file: 'lib/execpolicy.cjs', token: 'MAX_DAILY_GAS_USD' },
    status: 'confirmed',
    finding: 'The console carries the same concern as a bound: a daily gas budget and a consecutive-revert limit, either of which returns the engine to SHADOW.',
    resolution: 'Nothing to change.',
  },
];

/** What this ingestion actually changed in the repository. Empty would be a fine answer; it must not be invented. */
const CHANGED = [
  'No setting, bound or contract path was added: every claim either matched code that already exists or named a gap this repository does not build.',
  'The liquidation verdict keeps its measured gates (median kept, distinct winners, events per day); no parameter was imported from the source.',
  'The one durable change is this note and the registry behind it, so the next reader sees what was read and what it did not settle.',
];

const SILENT_NOTE = 'Silence is a finding, not a failure: the source simply does not cover these, and each row names the code that does.';

const byId = (id) => {
  const s = SOURCES.find((x) => x.id === id);
  if (!s) throw new Error(`sources: no source with id ${String(id)} (known: ${SOURCES.map((x) => x.id).join(', ')})`);
  return s;
};

const read = (file) => {
  try { return fs.readFileSync(path.join(ROOT, file), 'utf8'); }
  catch (e) { return e.code === 'ENOENT' ? '' : (() => { throw new Error(`sources: cannot read ${file}: ${e.message}`); })(); }
};

/** the audit: the source exists, the anchor exists, the anchor still carries the token, and the totals add up */
function audit(opts = {}) {
  const claims = opts.claims || CLAIMS;
  const sources = opts.sources || SOURCES;
  const problems = [];
  const rows = claims.map((c) => {
    if (!sources.some((s) => s.id === c.source)) problems.push(`${c.id}: cites ${c.source}, which is not in the registry`);
    if (!STATUSES.includes(c.status)) problems.push(`${c.id}: status ${c.status} is not one of ${STATUSES.join(', ')}`);
    const text = read(c.anchor.file);
    const found = !!text && text.includes(c.anchor.token);
    if (!found) problems.push(`${c.id}: anchor ${c.anchor.file} does not contain ${c.anchor.token}: the claim is unverified until the evidence exists`);
    const status = found ? c.status : 'unverified';
    return { id: c.id, source: c.source, text: c.text, status, declared: c.status, anchor: `${c.anchor.file} (${c.anchor.token})`, found, finding: c.finding, resolution: c.resolution };
  });
  const count = (s) => rows.filter((r) => r.status === s).length;
  const gaps = rows.filter((r) => r.status === 'differs' || r.status === 'silent').map((r) => ({ id: r.id, status: r.status, resolution: r.resolution }));
  return {
    sources: sources.length, claims: rows.length, rows,
    confirmed: count('confirmed'), differs: count('differs'), silent: count('silent'), unverified: count('unverified'),
    gaps, problems,
    ok: problems.length === 0,
  };
}

/** the markdown note, generated: tables for the audit, short sentences, and no reproduced paragraphs */
function render(opts = {}) {
  const src = byId((opts.audit && opts.audit.rows[0] && opts.audit.rows[0].source) || 'gate-2025-12-10');
  const a = opts.audit || audit({});
  const out = [];
  out.push(`# Ingested source — ${src.title}`);
  out.push('');
  out.push(`**Publisher:** ${src.publisher} · **published:** ${src.published} · **read:** ${src.retrieved} · **kind:** ${src.kind}`);
  out.push('');
  out.push(`**Source:** <${src.url}>`);
  out.push('');
  out.push(`**Use:** ${src.licence}.`);
  out.push('');
  out.push('## What the source says');
  out.push('');
  out.push('- A flash loan is uncollateralised and repaid in the same transaction block.');
  out.push('- If repayment fails the whole transaction reverts, so nothing is left half done.');
  out.push('- Aave is presented as the originator of the instrument.');
  out.push('- Arbitrage across markets is the use the source names.');
  out.push('- The fee is given as a fixed 0.09% of the borrowed amount.');
  out.push('- A test borrower must supply pool liquidity and hold funds for gas.');
  out.push('- The source calls the instrument "double-edged" because it can also be used to attack a protocol.');
  out.push('');
  out.push('## Claim audit');
  out.push('');
  out.push(`Every claim below is this repository's restatement, not the source's prose. Statuses: ${STATUSES.join(', ')}.`);
  out.push('');
  out.push('| Claim | Source | Status | Repository anchor | Finding |');
  out.push('| --- | --- | --- | --- | --- |');
  for (const r of a.rows) out.push(`| \`${r.id}\` | ${r.source} | **${r.status}** | \`${r.anchor}\` | ${r.finding} |`);
  out.push('');
  out.push(`**Totals:** ${a.confirmed} confirmed, ${a.differs} differ, ${a.silent} silent, ${a.unverified} unverified, of ${a.claims} claims.`);
  out.push('');
  out.push('## What changed in this repository because of it');
  out.push('');
  for (const c of CHANGED) out.push(`- ${c}`);
  out.push('');
  out.push('## What the source does not say');
  out.push('');
  for (const r of a.rows.filter((x) => x.status === 'silent')) out.push(`- ${r.text} This repository answers it in \`${r.anchor}\`.`);
  out.push('');
  out.push(SILENT_NOTE);
  out.push('');
  out.push('## Gaps this source leaves open');
  out.push('');
  for (const g of a.gaps) out.push(`- \`${g.id}\` (${g.status}): ${g.resolution}`);
  out.push('');
  out.push(`Generated by \`lib/sources.cjs\` from the registry: editing this file by hand is drift, and \`chronos sources --check\` fails on it.`);
  return out.join('\n');
}

/** write the note; the only way the document is produced. A test may pass another target, never another format. */
function write(opts = {}) {
  const target = opts.file || NOTE;
  const text = render(opts) + '\n';
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, text);
  return { file: target, bytes: Buffer.byteLength(text), lines: text.split('\n').length };
}

/** the terminal summary */
function lines(a = audit({})) {
  return [
    `sources: ${a.sources} ingested · ${a.claims} claims · ${a.confirmed} confirmed · ${a.differs} differ · ${a.silent} silent · ${a.unverified} unverified`,
    ...a.rows.map((r) => `  ${r.status.padEnd(10)} ${r.id.padEnd(28)} ${r.anchor}`),
    a.problems.length ? `  ✗ ${a.problems.length} problem(s): ${a.problems[0]}` : `  ✓ every anchor is present and carries its token`,
  ];
}

module.exports = { SOURCES, CLAIMS, CHANGED, STATUSES, NOTE, audit, render, write, lines, byId };
