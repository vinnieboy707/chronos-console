// PURPOSE: Loops module or file in chronos-console.
'use strict';
// LOOPS — the closed-loop registry: every artifact this repository produces, the consumer that reads it, the checker
// that proves it and the gate that runs the checker, as one graph. A loop is closed when all of that exists; it is
// stale when its artifact is older than the input that feeds it; and a module in no loop is reported, not forgotten.
// Files and mtimes only: no network, no writes, so it can run at any moment without changing what it inspects.
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..', '..');
const exists = (rel, root = ROOT) => { try { return fs.statSync(path.join(root, rel)).isFile(); } catch (e) { return false; } };
const stat = (rel, root = ROOT) => { try { return fs.statSync(path.join(root, rel)); } catch (e) { return null; } };
const C = (f) => `ingest/chronos-console/${f}`;
const LOOPS = [
  { id: 'seal', title: 'code -> seal -> verify -> install', purpose: 'an edit to shipped code is visible, and an archive is proved to install to the same hashes',
    nodes: [{ file: C('lib/integrity.cjs'), role: 'check', what: 'hashes every code file and compares it with the seal' }, { file: C('bin/chronos.cjs'), role: 'produce', what: 'chronos seal / chronos verify' }, { file: 'tooling/lib/tiers.mjs', role: 'check', what: 'every tracked file carries a blast radius' }],
    artifact: C('SEAL.json'), inputs: [C('lib/integrity.cjs')], gate: 'seal' },
  { id: 'docs', title: 'commands -> docs -> docs --check', purpose: 'the command table and every generated block come from the code, so a doc cannot drift',
    nodes: [{ file: C('lib/docs.cjs'), role: 'produce', what: 'renders every GENERATED block and the .env example' }, { file: C('bin/chronos.cjs'), role: 'produce', what: 'the HELP text the command table is read from' }, { file: C('docs/COMMANDS.md'), role: 'consume', what: 'the rendered table' }],
    artifact: C('docs/COMMANDS.md'), inputs: [C('bin/chronos.cjs'), C('lib/docs.cjs')], gate: 'commit' },
  { id: 'ledger', title: 'open work -> plan -> proof -> closed', purpose: 'work is ordered by dependency, and an item cannot close without the output that closed it',
    nodes: [{ file: 'tooling/openwork.mjs', role: 'produce', what: 'adds, orders and closes items, refusing a close without proof' }, { file: 'tooling/plan.mjs', role: 'consume', what: 'prints the order the ledger enforces' }, { file: 'OPEN-WORK.json', role: 'consume', what: 'the ledger itself' }],
    artifact: 'OPEN-WORK.json', inputs: ['tooling/openwork.mjs'], gate: 'prompt' },
  { id: 'env', title: 'catalog -> profile -> mainnet guard -> guide', purpose: 'every name the console can read is grouped, checked and walked through, so a missing one is named',
    nodes: [{ file: C('lib/envprofile.cjs'), role: 'produce', what: 'groups every catalog name, refuses a mainnet run while one is unresolved, and writes the ledger' }, { file: C('lib/guide.cjs'), role: 'consume', what: 'turns the same state into steps with links' }, { file: 'ENV-LEDGER.md', role: 'consume', what: 'the generated record of what is set' }],
    artifact: C('.env.scanner.example'), inputs: [C('lib/catalog.cjs')], gate: 'prompt' },
  { id: 'record', title: 'pacer -> telemetry -> meter -> report', purpose: 'every provider call is recorded, metered against its published gap, and reported with the key it spent',
    nodes: [{ file: C('lib/telemetry.cjs'), role: 'produce', what: 'the append-only record, the gauge and the meter' }, { file: C('lib/apipace.cjs'), role: 'produce', what: 'writes one event per outbound call' }, { file: C('lib/reporttiers.cjs'), role: 'consume', what: 'reads the record into every tier' }],
    artifact: null, inputs: [C('lib/telemetry.cjs'), C('lib/apipace.cjs')], gate: 'push' },
  { id: 'monitor', title: 'rows -> findings -> approval -> applied', purpose: 'the monitor proposes an adjustment and applies only the rows the owner approved, inside their bounds',
    nodes: [{ file: C('lib/monitor.cjs'), role: 'produce', what: 'findings and approval-gated application' }, { file: C('server/migrations/2026-12-05-ai-monitor.sql'), role: 'produce', what: 'the tables the findings live in' }, { file: C('bin/chronos.cjs'), role: 'consume', what: 'chronos monitor --from / --apply' }],
    artifact: C('server/migrations/2026-12-05-ai-monitor.sql'), inputs: [C('lib/monitor.cjs')], gate: 'seal' },
  { id: 'ramp', title: 'dominoes -> ramp -> report', purpose: 'activation is a measured ramp with a trigger and a remedy for every failure, not a claim',
    nodes: [{ file: C('lib/activate.cjs'), role: 'produce', what: 'the eleven dominoes, their preflights, the fault playbook and the gauge' }, { file: C('lib/statusreport.cjs'), role: 'consume', what: 'reads the ramp into the status report' }, { file: C('lib/reporttiers.cjs'), role: 'consume', what: 'reads the ramp into the brief and the board pack' }],
    artifact: 'archive/org-history/org/reports/2026-12-05-status.pdf', inputs: [C('lib/activate.cjs'), C('lib/statusreport.cjs')], gate: 'push' },
  { id: 'pages', title: 'files -> inventory -> prompt -> audit', purpose: 'every page is discovered from the file that defines it, and the gap to enterprise grade is written down',
    nodes: [{ file: C('lib/pages.cjs'), role: 'produce', what: 'the inventory, the required set and the audit prompt' }, { file: 'PAGES-AUDIT-PROMPT.md', role: 'consume', what: 'the generated prompt the audit runs from' }, { file: C('web/center/index.html'), role: 'produce', what: 'the command center views it discovers' }],
    artifact: 'PAGES-AUDIT-PROMPT.md', inputs: [C('lib/pages.cjs')], gate: 'commit' },
  { id: 'schema', title: 'migration -> schema -> deployed record -> gate', purpose: 'what is deployed is compared with the tracked schema, so the gate cannot claim a database it does not have',
    nodes: [{ file: C('server/schema.sql'), role: 'produce', what: 'the tracked schema' }, { file: C('server/DEPLOYED.json'), role: 'consume', what: 'the hash of what is actually deployed' }, { file: C('lib/releasegate.cjs'), role: 'check', what: 'the step that compares them' }],
    artifact: null, inputs: [C('server/schema.sql')], gate: 'push' },
  { id: 'reports', title: 'facts -> tiers -> due -> schedule', purpose: 'each tier is written on its cadence, and what is owed is read from the state file rather than remembered',
    nodes: [{ file: C('lib/reporttiers.cjs'), role: 'produce', what: 'builds, writes, records and reports what is due' }, { file: C('lib/statusreport.cjs'), role: 'produce', what: 'the measured facts every tier reads' }, { file: C('bin/chronos.cjs'), role: 'consume', what: 'chronos report <tier> / due / schedule' }],
    artifact: 'archive/org-history/org/reports/2026-12-05-board.pdf', inputs: [C('lib/reporttiers.cjs'), C('lib/statusreport.cjs')], gate: 'push' },
  { id: 'liquidation', title: 'policy -> bid -> feasibility -> contract', purpose: 'a liquidation attempt has a bounded bid, a measured ceiling and a named contract gap before anything is sent',
    nodes: [{ file: C('lib/liqpolicy.cjs'), role: 'produce', what: 'the parameters, the bid arithmetic and the ceiling' }, { file: C('test/liqpolicy.test.cjs'), role: 'check', what: 'bounds, share floor and the refusal to promise a win' }, { file: C('contracts/v3/ChronosFlashArbV3.sol'), role: 'consume', what: 'the contract that would need the liquidation leg' }],
    artifact: C('test/liqpolicy.test.cjs'), inputs: [C('lib/liqpolicy.cjs')], gate: 'commit' },
  { id: 'sources', title: 'source -> claims -> anchors -> audit', purpose: 'an ingested source is only as good as the file each claim is checked against, so a missing anchor is a problem',
    nodes: [{ file: C('lib/sources.cjs'), role: 'produce', what: 'the registry, the audit and the generated note' }, { file: 'org/research/2025-12-10-gate-flash-loans.md', role: 'consume', what: 'the note it renders' }, { file: C('lib/liquidations.cjs'), role: 'check', what: 'the file one claim about liquidations is anchored to' }],
    artifact: 'org/research/2025-12-10-gate-flash-loans.md', inputs: [C('lib/sources.cjs')], gate: 'commit' },
  { id: 'sentinel', title: 'logs -> review -> finding -> approval', purpose: 'an idle review reads what happened since the last one and proposes; nothing is applied without the owner',
    nodes: [{ file: C('lib/sentinel.cjs'), role: 'produce', what: 'the read-only reviews, the deduplicated findings and the refusal to apply unapproved work' }, { file: C('bin/chronos.cjs'), role: 'consume', what: 'chronos sentinel --idle / --apply' }, { file: C('test/sentinel.test.cjs'), role: 'check', what: 'dedupe, a corrupt state file and the money-verb refusal' }],
    artifact: null, inputs: [C('lib/sentinel.cjs')], gate: 'prompt' },
  { id: 'timeline', title: 'phases -> clock -> order audit', purpose: 'the order of a change-set and of a day is data, so a phase that requires a later one is a fault that fails the check',
    nodes: [{ file: C('lib/timeline.cjs'), role: 'produce', what: 'the phases, the daily clock with computed next runs, and the ordering audit' }, { file: 'tooling/triggers.mjs', role: 'check', what: 'the moment each phase names' }, { file: C('test/timeline.test.cjs'), role: 'check', what: 'strictly increasing order and the real cadence values' }],
    artifact: null, inputs: [C('lib/timeline.cjs'), 'tooling/triggers.mjs'], gate: 'commit' },
  { id: 'strict', title: 'file -> strict audit -> resolve -> gate', purpose: 'every CommonJS file runs strict and every relative require resolves to one exact file inside the console, so a silent failure cannot enter the tree',
    nodes: [{ file: C('lib/strict.cjs'), role: 'produce', what: 'the audit, the strict resolver and the counted-failure helpers' }, { file: C('bin/chronos.cjs'), role: 'consume', what: 'chronos strict, which exits 1 on any finding' }, { file: C('test/strict.test.cjs'), role: 'check', what: 'every rule is proven to catch, and the whole tree is proven clean' }],
    artifact: null, inputs: [C('lib/strict.cjs')], gate: 'commit' },
  { id: 't0', title: 'money file -> cut -> its named test fails -> gap named', purpose: 'the 32 T0 files each carry a test that fails when the file is cut, or a written gap with what would close it, so "money tier" is a measured claim',
    nodes: [{ file: C('lib/t0proof.cjs'), role: 'produce', what: 'the manifest, the cuts and the sweep' }, { file: C('bin/chronos.cjs'), role: 'consume', what: 'chronos t0 --sweep, which exits 1 when a cut does not fail its test' }, { file: C('test/t0proof.test.cjs'), role: 'check', what: 'the manifest is the tier map, and a cut kills the test it names' }],
    artifact: null, inputs: [C('lib/t0proof.cjs')], gate: 'commit' },
  { id: 'inbox', title: 'email -> card -> steps -> clipboard', purpose: 'a notification becomes an ordered walkthrough with its answers saved, and a money email never yields a clickable link',
    nodes: [{ file: C('lib/inbox.cjs'), role: 'produce', what: 'the recipes, the card and the clipboard payload' }, { file: C('bin/chronos.cjs'), role: 'consume', what: 'chronos inbox --from-json --copy' }, { file: C('test/inbox.test.cjs'), role: 'check', what: 'the untrusted money recipe and the redaction' }],
    artifact: null, inputs: [C('lib/inbox.cjs')], gate: 'commit' },
  { id: 'projectloop', title: 'heartbeat/alert -> project_events; instruction -> handler -> close', purpose: 'the engine publishes its heartbeats and alerts into the shared loop in its own mode, and closes each instruction it reads: done by an allowlisted handler, or refused with nothing run',
    nodes: [{ file: C('lib/loop.cjs'), role: 'produce', what: 'mirrors each heartbeat and alert as one project event on the signed ingest route' }, { file: C('server/migrations/2026-12-14-project-loop.sql'), role: 'produce', what: 'the event and instruction streams and their three doors' }, { file: C('lib/agents.cjs'), role: 'consume', what: 'pollInstructions: reads the open instructions and closes each one' }, { file: C('test/loop.test.cjs'), role: 'check', what: 'mode mapping, idempotency, a failing writer, and the refusal of an unknown action' }],
    artifact: null, inputs: [C('lib/loop.cjs'), C('lib/agents.cjs')], gate: 'commit' },
];
function audit({ root = ROOT, nowMs = Date.now() } = {}) {
  const moments = (() => { try { return fs.readFileSync(path.join(root, 'tooling', 'triggers.mjs'), 'utf8'); } catch (e) { return ''; } })();
  const loops = []; const stale = []; const problems = [];
  for (const l of LOOPS) {
    const missing = l.nodes.map((n) => n.file).filter((f) => !exists(f, root));
    const artifactThere = l.artifact ? exists(l.artifact, root) : true;
    if (l.artifact && !artifactThere) missing.push(l.artifact);
    // a moment is named in tooling/triggers.mjs, in any form the file happens to use: a quoted string, an object key
    const gateThere = l.gate ? new RegExp(`\\b${l.gate}\\b`).test(moments) : true;
    const closed = missing.length === 0 && gateThere;
    if (missing.length) problems.push(`${l.id}: missing ${missing.join(', ')}`);
    if (!gateThere) problems.push(`${l.id}: the gate "${l.gate}" is not a moment in tooling/triggers.mjs`);
    if (l.artifact && artifactThere) {
      const art = stat(l.artifact, root); let newest = null; let newestName = '';
      for (const input of l.inputs) { const s = stat(input, root); if (s && (!newest || s.mtimeMs > newest.mtimeMs)) { newest = s; newestName = input; } }
      if (newest && art.mtimeMs < newest.mtimeMs) stale.push({ loop: l.id, artifact: l.artifact, newerThan: newestName, ageHours: Math.round(((newest.mtimeMs - art.mtimeMs) / 3600000) * 10) / 10, why: `${l.artifact} is older than ${newestName}, so it does not describe it` });
    }
    loops.push({ id: l.id, title: l.title, closed, missingFiles: missing, gate: l.gate, gateThere, artifact: l.artifact || null, nodes: l.nodes.length });
  }
  return { loops, stale, problems, checkedAt: new Date(nowMs).toISOString() };
}
function coverage({ root = ROOT } = {}) {
  const libDir = path.join(root, 'ingest', 'chronos-console', 'lib');
  let files = [];
  try { files = fs.readdirSync(libDir).filter((f) => f.endsWith('.cjs')).sort(); } catch (e) { throw new Error(`loops: cannot read ${libDir}: ${e.message}`); }
  const inLoop = new Set();
  for (const l of LOOPS) for (const n of l.nodes) { const m = /^ingest\/chronos-console\/lib\/([\w.-]+\.cjs)$/.exec(n.file); if (m) inLoop.add(m[1]); }
  return { total: files.length, inside: files.filter((f) => inLoop.has(f)), outside: files.filter((f) => !inLoop.has(f)) };
}
function lines(report, { limit = 0 } = {}) {
  const out = [`CLOSED LOOPS — ${report.loops.length} loops · ${report.loops.filter((l) => l.closed).length} closed · ${report.stale.length} stale`, ''];
  for (const l of report.loops) {
    out.push(`  ${l.closed ? 'ok ' : 'OPEN'} ${l.id.padEnd(11)} ${l.title}`);
    if (!l.closed) for (const m of l.missingFiles) out.push(`         missing: ${m}`);
    if (!l.gateThere) out.push(`         gate "${l.gate}" is not a trigger moment`);
  }
  if (report.stale.length) { out.push('', '  stale artifacts:'); for (const s of report.stale) out.push(`    · ${s.loop}: ${s.why} (${s.ageHours} h behind)`); }
  if (report.problems.length) { out.push('', '  problems:'); for (const p of report.problems) out.push(`    ✗ ${p}`); }
  const cov = coverage(); const outside = limit ? cov.outside.slice(0, limit) : cov.outside;
  out.push('', `  coverage: ${cov.inside.length} of ${cov.total} lib modules sit in a loop; ${cov.outside.length} do not`);
  if (outside.length) out.push(`    outside: ${outside.join(', ')}${cov.outside.length > outside.length ? ` … ${cov.outside.length - outside.length} more` : ''}`);
  return out;
}
module.exports = { LOOPS, audit, coverage, lines, ROOT };
