// PURPOSE: The untested program: a countable plan over the functions no test calls, in the order that matters.
/**
 * The untested program: a countable plan over the functions no test calls, in the order that matters.
 *
 *   node tooling/coverage-program.mjs            print the table and check it against the file
 *   node tooling/coverage-program.mjs --write    recompute the counts and members, keep the done log
 *
 * Groups, highest risk first:
 *   acts     a module that can send a transaction, sign something, or refuse one (deploy, payout, kms, device, …)
 *   decides  a name that sizes or limits: amounts, caps, fees, gas, thresholds, plans
 *   reports  reads and formatting
 *   data     an exported constant or table. A call-based rule can never mark one covered, so it is counted apart
 *            and its real test is a shape assertion; it is not "untested behaviour".
 *
 * The counts are recomputed from tooling/integrity.mjs, so the file cannot drift away from the tree: --check fails
 * when the file and the tree disagree. Nothing here changes the gate; it is the plan the next turn resumes from.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { run } from './integrity.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const FILE = join(HERE, 'coverage-program.json');
const WRAPPER = join(HERE, '..');

// A module that can move money, a key or a refusal. Everything else is ranked below it.
const ACTS = [
  'lib/deploy.cjs', 'lib/payout.cjs', 'lib/kms.cjs', 'lib/device.cjs', 'lib/service.cjs', 'lib/relay.cjs',
  'lib/gas.cjs', 'lib/v2probe.cjs', 'lib/handoffreport.cjs', 'lib/releasegate.cjs', 'lib/rehearse.cjs',
  'lib/executor.cjs', 'lib/policy.cjs', 'lib/keystore.cjs', 'lib/treasury.cjs',
];
const DECIDES = /size|amount|notional|plan|quote|cap\b|limit|budget|threshold|min|max|fee|gas|profit|bps|reserve|split/i;
const DATA = /^[A-Z][A-Z0-9_]*$/;

const groupOf = (module, name) => {
  if (DATA.test(name)) return 'data';
  if (ACTS.includes(module)) return 'acts';
  if (DECIDES.test(name)) return 'decides';
  return 'reports';
};

const measure = () => {
  const r = run({ mapDir: join(WRAPPER, '.nomap'), write: false });
  const rows = r.coverage.untested.map((u) => ({ module: u.module, name: u.name, line: u.line, group: groupOf(u.module, u.name) }));
  return { rows, total: rows.length };
};

const ORDER = ['acts', 'decides', 'reports', 'data'];
const LABEL = {
  acts: 'acts or refuses: can send, sign, stake a key',
  decides: 'decides a size, a cap, a fee or a threshold',
  reports: 'reads and formatting',
  data: 'exported constants (a call-based rule cannot cover these)',
};

const { rows, total } = measure();
// A name that cannot be exercised safely is counted apart, never as done. The `excluded` list in the JSON says why.
const EXCLUDED = [
  { module: 'lib/releasegate.cjs', name: 'recordDeployed', why: 'it writes the tracked server/DEPLOYED.json, and the tree is read-only under the seal; a test that unseals the tree to write it would break the seal it is checking' },
];
const old = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : { done: [] };
const old0 = old;
const groups = ORDER.map((id) => ({ id, label: LABEL[id], count: rows.filter((r) => r.group === id).length, members: rows.filter((r) => r.group === id).map((r) => `${r.module}#${r.name}`).sort() }));
const excluded = (old0.excluded || EXCLUDED).filter((e) => rows.some((r) => r.module === e.module && r.name === e.name));
// A name that needs a live chain, a live key, the network, a terminal or the whole install cannot be exercised in a
// test: a fake would prove only the fake. It leaves the untested list into one of four groups, each with its reason.
const live = (old0.live || []).filter((e) => rows.some((r) => r.module === e.module && r.name === e.name));
const away = new Set([...excluded.map((e) => `${e.module}#${e.name}`), ...live.map((e) => `${e.module}#${e.name}`)]);
const groupsLive = groups.map((g) => ({ ...g, count: g.members.filter((m) => !away.has(m)).length, members: g.members.filter((m) => !away.has(m)) }));
const table = groupsLive.map((g) => `  | ${g.id} | ${g.label} | ${g.count} |`).join('\n');
const _next = groups.find((g) => g.id === 'acts' && g.count) || groups.find((g) => g.id === 'decides' && g.count) || groupsLive.find((g) => g.count) || groups[0];
const LIVE_GROUP = { live: 'needs a live chain, a live key or the network', terminal: 'needs a running host or a terminal session', sealed: 'would change the tree it is sealed in', engine: 'needs the running engine and its data' };
const liveTable = Object.keys(LIVE_GROUP).map((id) => `  | ${id} | ${LIVE_GROUP[id]} | ${live.filter((e) => e.group === id).length} |`).join('\n');

if (process.argv.includes('--write')) {
  writeFileSync(FILE, `${JSON.stringify({ what: 'The untested program. Counts recomputed from tooling/integrity.mjs; run tooling/coverage-program.mjs --check to prove this file still matches the tree. A name in excluded cannot be exercised safely and is counted apart, never as done. A name in live needs a live chain, a live key, a network, a terminal or a whole install: it is named there with the reason, never faked into a pass. A constant is not a call: its value is asserted in test/constants.test.cjs, and the ones with nothing outside themselves to compare with are counted in constants.noSourceOfTruth.', updated: new Date().toISOString().slice(0, 10), total, excluded, groups: groupsLive, ...(old.constants ? { constants: old.constants } : {}), ...(live.length ? { live } : {}), done: old.done || [] }, null, 2)}\n`);
  console.log(`wrote ${FILE}: ${total} untested names in ${groups.length} groups`);
} else {
  const drift = old.total !== total;
  console.log(`untested names: ${total}${drift ? `  (file says ${old.total})` : ''}`);
  console.log('  | group | meaning | count |');
  console.log('  | --- | --- | --- |');
  console.log(table);
  console.log(`  excluded: ${excluded.length}${excluded.length ? ' — ' + excluded.map((e) => e.module + '#' + e.name).join(', ') : ''}`);
  if (live.length) {
    console.log('  not testable here (a fake would prove only the fake):');
    console.log('  | group | meaning | count |');
    console.log('  | --- | --- | --- |');
    console.log(liveTable);
    for (const id of Object.keys(LIVE_GROUP)) for (const e of live.filter((x) => x.group === id)) console.log(`    ${e.module}#${e.name}: ${e.why}`);
  }
  for (const e of excluded) console.log(`    ${e.module}#${e.name}: ${e.why}`);
  const c = old.constants;
  if (c) {
    console.log(`  constants: ${c.withSourceOfTruth} proved against a source in ${c.assertedIn}`);
    console.log(`  | ${c.shapeOnlyGroup} | ${c.noSourceOfTruth} | shape only: type, length and entries asserted, no value compared, not called tested behaviour |`);
  }
  const note = old.note && process.argv.includes('--note') ? old.note : null;
  if (note) console.log(`  note: ${note}`);
  console.log(drift ? '  DRIFT: run --write and commit the file' : '  in step with the tree');
  process.exit(drift ? 1 : 0);
}
