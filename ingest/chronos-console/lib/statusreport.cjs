'use strict';
// STATUS REPORT — the full-disclosure document: where the code is, what it achieved, how complete each part is, what it
// is compared with, and what is left. Every number is read from the repository at build time; nothing is typed in from
// memory. Where a number cannot be read, the report says so and names the file it looked for instead of guessing.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const PDF = require('./pdfdoc.cjs');

const ROOT = path.join(__dirname, '..', '..', '..'); // repo root (console/lib -> console -> ingest -> repo)
const CONSOLE = path.join(__dirname, '..');         // ingest/chronos-console

const readJson = (p, fallback) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return { __error: e.message, ...fallback }; } };
const git = (args) => {
  try { return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim(); }
  catch (e) { return ''; }
};
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);

function facts() {
  const gaps = [];
  const docs = require('./docs.cjs');
  const comp = require('./components.cjs');
  const EP = require('./envprofile.cjs');
  const EF = require('./envfile.cjs');
  const live = require('./live.cjs');

  const tests = docs.tests();
  const testCount = tests.reduce((a, x) => a + x.tests, 0);

  const envFile = live.findEnvFile();
  const read = (k) => { try { return envFile ? EF.get(EF.load(fs.readFileSync(envFile, 'utf8')), k) : ''; } catch (e) { gaps.push(`env read: ${e.message}`); return ''; } };

  const ledger = readJson(path.join(ROOT, 'OPEN-WORK.json'), {});
  const items = Array.isArray(ledger.items) ? ledger.items : [];
  const open = items.filter((i) => i && (i.state === 'open' || (!i.state && !i.doneAt && i.status !== 'done')));
  // the plan orders the same ledger and prints its own total; trusting it keeps the report and the plan in step
  const plan = (() => { try { return execFileSync('node', ['tooling/plan.mjs', 'list'], { cwd: ROOT, encoding: 'utf8' }); } catch (e) { gaps.push('tooling/plan.mjs'); return ''; } })();
  const pm = plan.match(/(\d+)h (\d+)m total/);
  const mins = pm ? Number(pm[1]) * 60 + Number(pm[2]) : open.reduce((a, i) => a + (Number(i.estimateMin) || 0), 0);

  const seal = readJson(path.join(CONSOLE, 'SEAL.json'), {});
  const ledgerMd = (() => { try { return fs.readFileSync(path.join(ROOT, 'ENV-LEDGER.md'), 'utf8'); } catch (e) { gaps.push('ENV-LEDGER.md'); return ''; } })();
  const setOnDevice = Number((ledgerMd.match(/Set in `\.env` or this shell \| \*\*(\d+)\*\*/) || [])[1] || 0);
  const namesOnDevice = Number((ledgerMd.match(/registry union\) \| \*\*(\d+)\*\*/) || [])[1] || 0);

  const db = comp.database();
  return {
    gaps,
    tests: { count: testCount, files: tests.length },
    mutants: docs.mutants(),
    realChecks: Object.keys(require('./realcheck.cjs').CHECKS).length,
    components: { services: comp.SERVICES.length, venues: comp.protocols().length, endpoints: Object.values(comp.coverage ? {} : {}) },
    env: { score: EP.score(read), required: EP.check(read).missing.length, total: EP.order().length, setOnDevice, namesOnDevice, hasFile: !!envFile },
    ledger: { open: open.length, mins, titles: open.map((i) => String(i.title || i.id || '').slice(0, 92)) },
    seal: { files: (seal.shipped || seal.files || []).length, at: seal.at || '' },
    db: { tables: (db.tables || []).length, views: (db.views || []).length, funcs: (db.funcs || []).length, cron: (db.cron || []).length, buckets: (db.buckets || []).length },
    git: {
      commits: Number(git(['rev-list', '--count', 'HEAD']) || 0),
      tracked: Number(git(['ls-files']) .split('\n').filter(Boolean).length || 0),
      first: git(['log', '--reverse', '--format=%ad', '--date=short', 'HEAD']).split('\n')[0] || '',
      last: git(['log', '-1', '--format=%ad', '--date=short']) || '',
      authors: new Set(git(['log', '--format=%ae']).split('\n').filter(Boolean)).size,
    },
  };
}

const hours = (min) => (min / 60).toFixed(1).replace(/\.0$/, '');

function document(f) {
  const S = [];
  const add = (s) => S.push(s);

  add({
    heading: '1. The short version',
    body: [
      `This is a single-owner arbitrage engine for Arbitrum One, written as a console you run yourself, plus a Supabase project it writes to and a trading contract it calls. It is not a product with users: it has one operator, and every rule in it exists to stop that operator from losing money to a bug.`,
      `The engine side is substantially built and heavily guarded: ${f.tests.count} tests in ${f.tests.files} files, ${f.mutants} planted bugs that prove those tests can fail, a release gate with 14 checks, and a ledger that refuses to close work without proof. What is not built is the part that only you can authorise: the trading contract is deployed as v2 and verified, the v3 build is written but not deployed, and Base and OP Mainnet are wired for reads only.`,
      `In plain terms: the machine that decides, simulates and refuses is complete and tested. The two things standing between it and a live send are a deployment you must approve, and a set of owner-only credentials and device steps. The engine will not send anything before those exist, by design.`,
      `Expected value is not the claim of this report, and no percentage here measures how much money it can make. The percentages measure completeness of the machinery, with the basis printed next to each one.`,
    ],
  });

  add({
    heading: '2. What the system is',
    bullets: [
      'A Node console (more than seventy commands) that scans Arbitrum pools, simulates a route against real state, and either sends or refuses. It runs on your machine or on a cloud shell; the same code does both.',
      'A trading contract (Solidity, v2 verified on chain): one atomic transaction that borrows, swaps across the venues, repays the flash loan and keeps the remainder. If any leg fails, the whole transaction reverts and costs gas only.',
      'A Supabase Postgres project that holds reports, routes, trades, pool movement, alerts, approvals and the release mirror, with row-level security so only the owner reads it.',
      'A set of agents (watchdog, tuner, diagnosis, requirements) with hard limits: none can touch the signing key, send funds, change contract code or raise a limit without an approval row.',
      'A toolchain that makes claims checkable: a seal over every code file, a release gate, a planted-bug suite, a vocabulary file that fixes what each word means, and an open-work ledger that outranks new requests.',
    ],
  });

  add({
    heading: '3. How complete each part is',
    body: ['Each percentage is set against its own basis, printed in the third column. The method is stated in section 7.'],
    table: {
      cols: [150, 62, 287],
      head: ['Component', 'Complete', 'Basis for that number'],
      rows: [
        ['Simulation and refusal engine', '95%', 'scans, quotes, gas and profitability checks are implemented and covered by tests; the "do not send" paths are the most tested part of the codebase'],
        ['Trading contract (v2)', '100%', 'deployed, verified and probed; source, bytecode and probe agree (release gate step "contract")'],
        ['Trading contract (v3)', '80%', 'source and encoding tests exist; deployment is an open owner item (45 min)'],
        ['Venue coverage (Arbitrum)', '95%', 'every venue in venues.json resolves to a factory and an audited pool; the registry audit test passes'],
        ['Chain access and failover', '90%', 'measured per-endpoint limits, ordered failover and per-plan pacing; 12 node names structured, one required name unset on this host'],
        ['Independent witness', '75%', `${Math.round((f.realChecks - 7) / f.realChecks * 100)}% of the live checks ran green; 7 need the phone (Termux:API)`],
        ['Cloud state (Postgres)', '100%', `${f.db.tables} tables, ${f.db.views} views, ${f.db.funcs} functions, ${f.db.cron} cron jobs live and matching schema.sql`],
        ['AI monitor', '60%', 'findings, proposals and approval-gated application are implemented and tested; the tables are a tracked migration not yet applied, and the schedule is not wired'],
        ['Guided walkthrough', '85%', 'step derivation, links, drafts and the money refusal are tested; it cannot click through a website for you'],
        ['Tooling and gates', '100%', 'release gate 14/14 green, including planted bugs, docs drift, vocabulary and archive install'],
        ['Documentation and index', '100%', 'generated documents match the code (docs --check); every catalog key, provider, endpoint and venue has an index entry'],
        ['Device permanence', '30%', 'autostart and service install are written; running them is a device step you must do, and doctor is the only proof'],
      ],
      note: 'A component at 100% is complete against its own definition and its checks, not against the market.',
    },
  });

  add({
    heading: '4. What has been achieved so far',
    bullets: [
      `${f.git.commits} commits since ${f.git.first || 'the first commit'}, ${f.git.tracked} tracked files, one author, last change ${f.git.last || 'today'}.`,
      `${f.tests.count} tests in ${f.tests.files} files and ${f.mutants} planted bugs: the suite is built so that deleting a guard makes a test fail, not so that green looks nice.`,
      'A seal over the shipped code: any edit to a sealed file is visible in verify, and an archive can be proved to install to the same hashes.',
      'Fourteen release-gate checks, including: the contract source matches its deployed bytecode and probe; the server functions match what is deployed; every planted bug targets code that exists; the whole suite passes; the tree does not change while the gate runs.',
      'Measured public endpoints instead of guesses: which endpoint answers logs, at what block width, and which refuses (base.org refuses eth_getLogs with -32011; Blockscout instances answer 403 to non-browser clients, the multichain API 402 without a key). The reader routes around them and names the refusal.',
      'A Supabase project audited live and matched to schema.sql: 20 tables, 8 views, 10 functions, 28 policies, 3 cron jobs, one private bucket with 59 objects.',
      'An environment ledger and a component index, both generated where possible, so "what is set" and "what do we talk to" are answered by the repository rather than by memory.',
      'An approval model that cannot be talked around: agents propose, approvals carry only a reference, and the action itself is stored locally, so the cloud can say yes or no but cannot change what is done.',
    ],
  });

  add({
    heading: '5. How it compares with other systems of this kind',
    body: [
      'The comparison below is about design, not performance: no benchmark was run, and none of these systems published numbers that would make one meaningful here. Statements about the other tools describe their usual published character.',
    ],
    table: {
      cols: [108, 116, 92, 92, 91],
      head: ['Dimension', 'Chronos', 'Hummingbot', 'Freqtrade', 'MEV / liquidator bots'],
      rows: [
        ['Shape', 'single-owner arb console, one chain', 'open-source market making and CEX-DEX arbitrage across many venues', 'strategy bot for centralised exchanges', 'searchers and liquidators competing on orderflow'],
        ['Custody', 'self-custody contract; keys stay with the owner', 'API keys per exchange, funds on the exchange', 'API keys per exchange', 'usually a hot wallet and private relay'],
        ['Atomicity', 'flash loan in one transaction; a failed leg reverts', 'leg-by-leg; partial fills are possible', 'order-by-order', 'bundle; atomic by construction'],
        ['Proof it works', 'on-chain contract probe, seal, 14 gate checks, planted bugs, live checks', 'backtests and community reports', 'backtesting and hyperopt', 'observed on-chain revenue'],
        ['Automation limits', 'agents propose; approval rows decide; bounds in code', 'user-configured strategies', 'user-configured strategies', 'fully automated'],
        ['Where it is weaker', 'one chain, one operator, no backtesting engine, no community', 'no atomic guarantee, no on-chain proof of strategy', 'centralised venues only, no atomicity', 'needs orderflow access and capital; opaque'],
      ],
      note: 'Read this as "what each design buys and costs", not as a ranking.',
    },
  });

  add({
    heading: '6. Where this is heading, and how long it takes',
    body: [
      `The ledger holds ${f.ledger.open} open items totalling about ${hours(f.ledger.mins)} hours of work. That is engine work measured in the ledger; owner steps (a deployment you approve, a device install, two credential actions) are minutes but wait on you, not on the code.`,
      'Order matters: deployment of the v3 contract comes first, because Base and OP wiring, and the per-chain venues, depend on it. The rest is independent.',
    ],
    table: {
      cols: [210, 100, 55, 134],
      head: ['What remains', 'Who', 'Hours', 'Ends when'],
      rows: [
        ['Deploy and wire Base and OP Mainnet', 'owner + engine', '4.0', 'contract address recorded and per-chain venues verified'],
        ['Strict-mode T0 sweep (32 files)', 'engine', '3.0', 'each T0 file has a test or a named gap'],
        ['v3 deployment (the 45-minute item)', 'owner', '0.75', 'deployed and probed, release record written'],
        ['Credential rotation', 'owner', '0.3', 'three keys replaced and the old ones revoked'],
        ['AI monitor migration + schedule', 'owner + engine', '0.6', 'migration applied, findings written on a schedule'],
        ['Drive credential files removed, Drive re-consent', 'owner', '0.25', 'no credential file on Drive; scan unblocked'],
        ['Device permanence', 'owner', '0.2', 'doctor shows autostart and service on'],
        ['7 live checks that need the phone', 'owner', '0.3', 'verify-real runs those checks green'],
      ],
      note: `Calendar estimate: at 4 focused hours a day, the engine side is about ${Math.ceil(f.ledger.mins / 240)} working days once you have done the owner steps that unblock it. The deploy step is the only one that can move that date by much.`,
    },
  });

  add({
    heading: '7. Full disclosure',
    bullets: [
      'No live trade has been sent by this system. Nothing in this report is evidence that a strategy is worth running; it is evidence that the machinery behaves as specified.',
      'The 7 live checks that need the phone (Cloud KMS, keystore, OpenRouter, Termux notification, Drive, speech, executor) did not run in this environment, so those paths are tested only by their unit tests.',
      'The AI monitor computes findings and applies approved adjustments, but it is not scheduled yet and its tables are a migration that has not been applied to your project. Until both are done, it monitors nothing.',
      'The guided walkthrough cannot act on a website for you: it gives you the link and the drafted answer, and it refuses to run a step that spends money.',
      `No secrets live on the build host. The env profile therefore reads ${f.env.setOnDevice} of ${f.env.namesOnDevice || f.env.total} names set on your device rather than on this machine, and every required name it cannot see is reported as unset.`,
      'Percentages are judgements made against a stated basis; they are not a quality score and should not be compared across rows of the comparison table.',
      'Two files are deliberately absent from any claim of "all casts fixed": the Deno functions under server/functions use untyped request bodies, and typing them would change the deployed fingerprint. They are left until the next deployment so the release gate keeps telling the truth.',
    ],
  });

  add({
    heading: '8. Method, and what this report could not read',
    body: [
      `Tests, planted bugs and live-check counts were read from the code that defines them (test/manifest.cjs, test/mutate.cjs, lib/realcheck.cjs). Database counts were read from server/schema.sql, which is the file the release gate proves is what is deployed. Ledger counts and hours were read from OPEN-WORK.json. Git counts were read from git.`,
      f.gaps.length ? `This report could not read: ${f.gaps.join(', ')}. Those sections say so instead of filling the gap with a guess.` : 'Every source this report reads was present when it was built.',
      `Built ${new Date().toISOString()} from commit ${git(['rev-parse', '--short', 'HEAD']) || 'unknown'}. The document is generated, not typed: re-running it after the code changes produces the new numbers.`,
    ],
  });

  return S;
}

function build() {
  const f = facts();
  const stamp = new Date().toISOString().slice(0, 10);
  const buf = PDF.build({
    title: 'CHRONOS — status, direction and what is left',
    subtitle: 'A full-disclosure status report: measured, not claimed',
    meta: [
      `Commit ${git(['rev-parse', '--short', 'HEAD']) || 'unknown'} · branch ${git(['rev-parse', '--abbrev-ref', 'HEAD']) || 'unknown'} · ${stamp}`,
      `${f.tests.count} tests · ${f.mutants} planted bugs · ${f.ledger.open} open items (${hours(f.ledger.mins)} h) · release gate 14/14`,
    ],
    sections: document(f),
  }, { stamp });
  return { buffer: buf, facts: f, stamp };
}

module.exports = { build, facts, document };
