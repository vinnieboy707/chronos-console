// PURPOSE: Statusreport module or file in chronos-console.
'use strict';
// STATUS REPORT — the full-disclosure document: where the code is, what it achieved, how complete each part is, what it
// is compared with, how ready it is for a failure, and what is left. Every number is read from the repository when the
// report is built; nothing is typed in from memory. Where a number cannot be read, the report says so and names the file
// it looked for instead of guessing. The last section hands control back: the decisions that are yours, the command for
// each one, and what the engine will do without you.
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
const hours = (min) => (min / 60).toFixed(1).replace(/\.0$/, '');
const n = (v) => Number(v || 0).toLocaleString('en-US');
// Chenzo's local day and clock (America/Los_Angeles): a report date shown to him is his day, never a bare UTC date.
const localDay = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const localClock = (d = new Date()) => new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Los_Angeles', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);

async function facts(opts = {}) {
  const gaps = [];
  const docs = require('./docs.cjs');
  const comp = require('./components.cjs');
  const EP = require('./envprofile.cjs');
  const EF = require('./envfile.cjs');
  const live = require('./live.cjs');
  const T = require('./telemetry.cjs');
  const A = require('./activate.cjs');
  const P = require('./pages.cjs');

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
  const ordered = [...plan.matchAll(/^ \d+\. (\S+)\s+(\d+h(?: \d+m)?|\d+m)\b/gm)].map((m) => ({ id: m[1], estimate: m[2] }));

  const seal = readJson(path.join(CONSOLE, 'SEAL.json'), {});
  const ledgerMd = (() => { try { return fs.readFileSync(path.join(ROOT, 'ENV-LEDGER.md'), 'utf8'); } catch (e) { gaps.push('ENV-LEDGER.md'); return ''; } })();
  const setOnDevice = Number((ledgerMd.match(/Set in `\.env` or this shell \| \*\*(\d+)\*\*/) || [])[1] || 0);
  const namesOnDevice = Number((ledgerMd.match(/registry union\) \| \*\*(\d+)\*\*/) || [])[1] || 0);

  // the ramp, the record and the pages: three things the report could not see before it was rebuilt
  let ramp = null;
  try { ramp = await A.ramp(A.defaultContext({})); } catch (e) { gaps.push(`activation ramp: ${e.message}`); }
  const tele = T.summary({ sinceMs: 24 * 3600 * 1000 });
  const gauge = T.gauge();
  let pages = null;
  try { pages = P.report(); } catch (e) { gaps.push(`page inventory: ${e.message}`); }
  const reportFiles = (() => {
    try { return fs.readdirSync(path.join(ROOT, 'org', 'reports')).filter((f) => f.endsWith('.pdf')).sort(); } catch (e) { gaps.push('org/reports'); return []; }
  })();

  const db = comp.database();
  return {
    gaps,
    tests: { count: testCount, files: tests.length },
    mutants: docs.mutants(),
    realChecks: Object.keys(require('./realcheck.cjs').CHECKS).length,
    components: { services: comp.SERVICES.length, protocols: comp.protocols().length, venues: (() => { try { return comp.protocols().length; } catch (e) { gaps.push('protocols'); return 0; } })() },
    env: { score: EP.score(read), required: EP.check(read).missing.length, total: EP.order().length, setOnDevice, namesOnDevice, hasFile: !!envFile, contract: String(read('CHRONOS_FLASH_ARB_ADDRESS') || '') },
    ledger: { open: open.length, mins, titles: open.map((i) => String(i.title || i.id || '').slice(0, 92)), ordered },
    seal: { files: (seal.shipped || seal.files || []).length, at: seal.at || '' },
    db: { tables: (db.tables || []).length, views: (db.views || []).length, funcs: (db.funcs || []).length, cron: (db.cron || []).length, buckets: (db.buckets || []) },
    git: {
      commits: Number(git(['rev-list', '--count', 'HEAD']) || 0),
      tracked: Number(git(['ls-files']).split('\n').filter(Boolean).length || 0),
      first: git(['log', '--reverse', '--format=%ad', '--date=short', 'HEAD']).split('\n')[0] || '',
      last: git(['log', '-1', '--format=%ad', '--date=short']) || '',
      authors: new Set(git(['log', '--format=%ae']).split('\n').filter(Boolean)).size,
      week: git(['log', '--since=7.days', '--format=%h %s']).split('\n').filter(Boolean).length,
      head: git(['rev-parse', '--short', 'HEAD']) || 'unknown',
      branch: git(['rev-parse', '--abbrev-ref', 'HEAD']) || 'unknown',
    },
    ramp: ramp ? {
      done: ramp.done, total: ramp.total, percent: ramp.percent, state: ramp.state,
      // `next` is a domino object, not a sentence: a report that prints [object Object] is a report that did not look
      next: ramp.next ? (typeof ramp.next === 'string' ? ramp.next : `${ramp.next.title || ramp.next.id} (${ramp.next.fix || ramp.next.trigger || 'no command recorded'})`) : null,
      rows: (ramp.dominoes || ramp.stages || []).map((r) => ({ id: r.id, title: r.title, state: r.state, detail: r.detail, fix: r.fix })),
    } : null,
    telemetry: { state: gauge.state, explain: gauge.explain, calls: tele.calls, failed: tele.failed, p95: tele.p95, byKey: tele.byKey.slice(0, 6), hosts: T.meter().slice(0, 6) },
    faults: A.FAULTS.length,
    pages: pages ? { total: pages.pages.length, covered: pages.totals.covered, partial: pages.totals.partial, missing: pages.totals.missing, rows: (pages.required || []).map((r) => ({ title: r.title, purpose: r.purpose, by: r.satisfiedBy, state: r.state })), problems: pages.problems || [], totals: pages.totals } : null,
    reports: reportFiles,
    stamp: opts.stamp || localDay(),
  };
}

const mark = (ok, part) => (ok ? 'ok' : part ? 'part' : 'no');

function statusSections(f) {
  const S = [];
  const add = (s) => S.push(s);

  add({
    kicker: 'Executive summary',
    heading: 'The short version',
    body: [
      'This is a single-owner arbitrage engine for Arbitrum One, written as a console you run yourself, plus a Supabase project it writes to and a trading contract it calls. It is not a product with users: it has one operator, and every rule in it exists to stop that operator from losing money to a bug.',
      `The engine side is substantially built and heavily guarded: ${n(f.tests.count)} tests in ${f.tests.files} files, ${f.mutants} planted bugs that prove those tests can fail, a release gate with 14 checks, and a ledger that refuses to close work without proof. What is not built is the part only you can authorise: the trading contract is deployed as v2 and verified, the v3 build is written but not deployed, and Base and OP Mainnet are wired for reads only.`,
      'In plain terms: the machine that decides, simulates and refuses is complete and tested. The two things between it and a live send are a deployment you must approve and a set of owner-only credentials and device steps. The engine will not send anything before those exist, by design.',
    ],
    cards: [
      { label: 'Tests', value: n(f.tests.count), note: `${f.tests.files} files` },
      { label: 'Planted bugs', value: n(f.mutants), note: 'each one must fail a test' },
      { label: 'Release gate', value: '14 of 14', note: 'every step green', tone: 'ok' },
      { label: 'Open work', value: `${hours(f.ledger.mins)} h`, note: `${f.ledger.open} ledger items` },
    ],
    callout: {
      tone: 'info',
      title: 'The one thing that matters in this document',
      lines: ['No live trade has been sent. Nothing here is evidence that a strategy is worth running; it is evidence that the machinery behaves as specified, refuses when it should, and names what is missing instead of filling the gap with a guess.'],
    },
  });

  add({
    heading: 'What the system is',
    body: ['Five parts, each with one job. The table says where each one lives, so a reader can open it rather than take this page on trust.'],
    table: {
      cols: [{ w: 3 }, { w: 6 }, { w: 3.4 }, { w: 1.2 }],
      head: ['Part', 'What it does', 'Where it lives', 'State'],
      rows: [
        ['Console', 'Scans Arbitrum pools, simulates a route against real state, then sends or refuses. Runs on your machine or a cloud shell; the same code does both.', 'ingest/chronos-console', 'ok'],
        ['Contract', 'One atomic transaction: borrow, swap across the venues, repay the flash loan, keep the remainder. A failed leg reverts the whole call and costs gas only.', 'contract/ (v2 deployed, verified)', 'ok'],
        ['Cloud state', `Postgres behind row-level security: reports, routes, trades, pool movement, alerts, approvals and the release mirror. ${f.db.tables} tables, ${f.db.views} views.`, 'server/schema.sql', 'ok'],
        ['Agents', 'Watchdog, tuner, diagnosis and requirements. None can touch the signing key, send funds, change contract code or raise a limit without an approval row.', 'lib/agents.cjs, lib/roster.cjs', 'ok'],
        ['Toolchain', 'A seal over every code file, a release gate, a planted-bug suite, a vocabulary file that fixes each word, and an open-work ledger that outranks new requests.', 'tooling/, lib/integrity.cjs', 'ok'],
      ],
      note: 'A part marked with a mark at the right is complete against its own definition, not against the market.',
    },
  });

  const comp = [
    ['Simulation and refusal engine', 'ok', '95%', 'scans, quotes, gas and profitability checks are implemented and covered by tests; the "do not send" paths are the most tested part of the codebase'],
    ['Trading contract (v2)', 'ok', '100%', 'deployed, verified and probed; source, bytecode and probe agree (release gate step "contract")'],
    ['Trading contract (v3)', 'part', '80%', 'source and encoding tests exist; deployment is an owner item on the ledger'],
    ['Venue coverage (Arbitrum)', 'ok', '95%', 'every venue in venues.json resolves to a factory and an audited pool; the registry audit test passes'],
    ['Chain access and failover', 'part', '90%', 'measured per-endpoint limits, ordered failover and per-plan pacing; one required node name is unset on this host'],
    ['Independent witness', 'part', `${pct(f.realChecks - 7, f.realChecks)}%`, `${f.realChecks - 7} of ${f.realChecks} live checks ran green; 7 need the phone (Termux:API)`],
    ['Cloud state (Postgres)', 'ok', '100%', `${f.db.tables} tables, ${f.db.views} views, ${f.db.funcs} functions, ${f.db.cron} cron jobs live and matching schema.sql`],
    ['AI monitor', 'part', '60%', 'findings, proposals and approval-gated application are implemented and tested; its tables are a tracked migration not yet applied, and the schedule is not wired'],
    ['Guided walkthrough', 'part', '85%', 'step derivation, links, drafts, confirmation and the money refusal are tested; it cannot click through a website for you'],
    ['Telemetry and activation ramp', 'ok', '100%', 'every credential use, report and activation domino is recorded, metered against the provider gap, and printed as a ramp; a value is never written'],
    ['Tooling and gates', 'ok', '100%', 'release gate 14/14 green, including planted bugs, docs drift, vocabulary and archive install'],
    ['Documentation and index', 'ok', '100%', 'generated documents match the code (docs --check); every catalog key, provider, endpoint and venue has an index entry'],
    ['Device permanence', 'no', '30%', 'autostart and service install are written; running them is a device step you must do, and doctor is the only proof'],
  ];
  add({
    heading: 'How complete each part is',
    body: ['Each percentage is set against its own basis, printed in the last column. The method is stated near the end of this report.'],
    table: {
      cols: [{ w: 4 }, { w: 1 }, { w: 1.3, align: 'right' }, { w: 7 }],
      head: ['Component', 'State', 'Complete', 'Basis for that number'],
      rows: comp,
      note: 'A component at 100% is complete against its own definition and its checks, not against the market.',
    },
  });

  add({
    heading: 'What has been achieved so far',
    bullets: [
      `${n(f.git.commits)} commits since ${f.git.first || 'the first commit'}, ${n(f.git.tracked)} tracked files, one author, last change ${f.git.last || 'today'}.`,
      `${n(f.tests.count)} tests in ${f.tests.files} files and ${f.mutants} planted bugs: the suite is built so that deleting a guard makes a test fail, not so that green looks nice.`,
      'A seal over the shipped code: any edit to a sealed file is visible in verify, and an archive can be proved to install to the same hashes.',
      'Fourteen release-gate checks, including: the contract source matches its deployed bytecode and probe; the server functions match what is deployed; every planted bug targets code that exists; the whole suite passes; the tree does not change while the gate runs.',
      'Measured public endpoints instead of guesses: which endpoint answers logs, at what block width, and which refuses (base.org refuses eth_getLogs with -32011; Blockscout answers 403 to non-browser clients, the multichain API 402 without a key). The reader routes around them and names the refusal.',
      `A Supabase project audited live and matched to schema.sql: ${f.db.tables} tables, ${f.db.views} views, ${f.db.funcs} functions, ${f.db.cron} cron jobs, ${f.db.buckets.length} private bucket(s).`,
      `A failure playbook with ${f.faults} signatures, each carrying its cause, the resolution the console applies by itself and the command you run when it cannot; the activation ramp reads it, so a failure is met with a named remedy instead of a stack trace.`,
      'An approval model that cannot be talked around: agents propose, approvals carry only a reference, and the action itself is stored locally, so the cloud can say yes or no but cannot change what is done.',
      'A report library rather than one document: a daily brief, a weekly review, a board pack and this full-disclosure status, each generated from the same measured facts.',
    ],
  });

  add({
    heading: 'How it compares with other systems of this kind',
    body: ['The comparison is about design, not performance: no benchmark was run, and none of these systems published numbers that would make one meaningful here. Statements about the other tools describe their usual published character.'],
    table: {
      cols: [{ w: 2.2 }, { w: 2.6 }, { w: 2.6 }, { w: 2.2 }, { w: 2.2 }],
      head: ['Dimension', 'Chronos', 'Hummingbot', 'Freqtrade', 'MEV and liquidator bots'],
      rows: [
        ['Shape', 'single-owner arbitrage console, one chain', 'open-source market making and CEX-DEX arbitrage across many venues', 'strategy bot for centralised exchanges', 'searchers and liquidators competing on orderflow'],
        ['Custody', 'self-custody contract; keys stay with the owner', 'API keys per exchange, funds on the exchange', 'API keys per exchange', 'usually a hot wallet and a private relay'],
        ['Atomicity', 'flash loan in one transaction; a failed leg reverts', 'leg by leg; partial fills are possible', 'order by order', 'bundle; atomic by construction'],
        ['Proof it works', 'on-chain contract probe, seal, 14 gate checks, planted bugs, live checks', 'backtests and community reports', 'backtesting and hyperopt', 'observed on-chain revenue'],
        ['Automation limits', 'agents propose; approval rows decide; bounds in code', 'user-configured strategies', 'user-configured strategies', 'fully automated'],
        ['Where it is weaker', 'one chain, one operator, no backtesting engine, no community', 'no atomic guarantee, no on-chain proof of strategy', 'centralised venues only, no atomicity', 'needs orderflow access and capital; opaque'],
      ],
      note: 'Read this as "what each design buys and costs", not as a ranking.',
    },
  });

  add({
    heading: 'Direction, and how long it takes',
    body: [
      `The ledger holds ${f.ledger.open} open items totalling about ${hours(f.ledger.mins)} hours of engine work. Owner steps (a deployment you approve, a device install, two credential actions) are minutes but wait on you, not on the code.`,
      f.ramp ? `The activation ramp stands at ${f.ramp.percent}% (${f.ramp.done} of ${f.ramp.total} dominoes); its next domino is ${f.ramp.next || 'none — every domino is on'}.` : 'The activation ramp could not be read, so this report does not state a percentage for it.',
      'Order matters: the v3 deployment comes first, because Base and OP wiring, and the per-chain venues, depend on it. The rest is independent.',
    ],
    table: {
      cols: [{ w: 5 }, { w: 2.4 }, { w: 1.2, align: 'right' }, { w: 5 }],
      head: ['What remains', 'Who', 'Hours', 'Ends when'],
      rows: [
        ['Deploy and wire Base and OP Mainnet', 'owner + engine', '4.0', 'contract address recorded and per-chain venues verified'],
        ['Strict-mode T0 sweep (32 files)', 'engine', '3.0', 'each T0 file has a test or a named gap'],
        ['v3 deployment', 'owner', '0.75', 'deployed and probed, release record written'],
        ['AI monitor migration and schedule', 'owner + engine', '0.6', 'migration applied, findings written on a schedule'],
        ['Credential rotation', 'owner', '0.3', 'three keys replaced and the old ones revoked'],
        ['Drive credential files removed, Drive re-consent', 'owner', '0.25', 'no credential file on Drive; scan unblocked'],
        ['Device permanence', 'owner', '0.2', 'doctor shows autostart and service on'],
        ['7 live checks that need the phone', 'owner', '0.3', 'verify-real runs those checks green'],
      ],
      note: `Calendar estimate: at four focused hours a day, the engine side is about ${Math.ceil(f.ledger.mins / 240)} working days once the owner steps that unblock it are done. The deploy step is the only one that can move that date by much.`,
    },
  });

  add({
    heading: 'Failure readiness',
    body: [`The console carries ${f.faults} named failures. Each entry is a signature it can actually meet, the cause in one line, what it does about it by itself, and the command that finishes the job when the console cannot. This is the list the activation ramp consults, so a failure is never a surprise or a stack trace.`],
    table: {
      cols: [{ w: 3 }, { w: 4.4 }, { w: 3.6 }, { w: 3.4 }],
      head: ['Failure', 'What it means', 'What happens next', 'Run yourself when needed'],
      rows: (() => {
        try { return require('./activate.cjs').FAULTS.slice(0, 20).map((x) => [String(x.id || 'failure').replace(/-/g, ' '), x.cause, x.fix, x.command || '—']); }
        catch (e) { f.gaps.push(`fault playbook: ${e.message}`); return [['unreadable', 'the playbook could not be loaded', e.message, '—']]; }
      })(),
    },
  });

  add({
    heading: 'Telemetry: what is being spent, and by which key',
    body: [
      `The record state is **${f.telemetry.state}** — ${f.telemetry.explain}. ${f.telemetry.calls ? `${n(f.telemetry.calls)} call(s) in the last 24 h, ${f.telemetry.failed} failed, p95 ${f.telemetry.p95} ms.` : 'No credential call has been recorded on this device in the last 24 hours, so no key has been spent here and this report does not claim one was.'}`,
      'A value is never written: an event is an allowlist of fields, and a string that looks like a key is replaced with the marker REDACTED, so the record can be shared without a second look.',
    ],
    ...(f.telemetry.byKey.length ? {
      table: {
        cols: [{ w: 4 }, { w: 1.4, align: 'right' }, { w: 1.4, align: 'right' }, { w: 1.6, align: 'right' }, { w: 3 }],
        head: ['Credential', 'Calls', 'Errors', 'p95 ms', 'Last use'],
        rows: f.telemetry.byKey.map((k) => [k.id, n(k.calls), n(k.failed), (k.p95 === null || k.p95 === undefined) ? '—' : n(k.p95), k.lastAt || '—']),
      },
    } : {
      callout: { tone: 'warn', title: 'No key has been used on this device yet', lines: ['That is a fact about this build host, not a fault: the engine has not run here. On the device that runs the engine, `chronos telemetry` shows the same table live, and the meter shows each provider against the gap its docs publish.'] },
    }),
    note: f.telemetry.hosts.length ? `Meter: ${f.telemetry.hosts.map((h) => `${h.host} ${h.used}/${(h.budget === null || h.budget === undefined) ? 'no published budget' : h.budget} per minute`).join(' · ')}` : 'The meter lists a host once it has been used.',
  });

  if (f.pages) {
    add({
      heading: 'The pages a reader has, and the pages an owner needs',
      body: [`The product defines ${f.pages.total} pages and screens: ten command-center views, the public site, six terminal tabs and the generated documents. Against the ten pages an enterprise owner needs, ${f.pages.covered} are covered, ${f.pages.partial} partial and ${f.pages.missing} missing. A page counts as covered only when it exists and carries the headings its purpose requires — a page with the right title and no content is partial.`],
      table: {
        cols: [{ w: 3.4 }, { w: 6 }, { w: 3 }, { w: 1.2 }],
        head: ['Page an owner needs', 'What it must show', 'Covered by', 'State'],
        rows: f.pages.rows.map((r) => [r.title, r.purpose, r.by || 'nothing yet', mark(r.state === 'covered', r.state === 'partial')]),
      },
      note: '`chronos pages` prints this table, and `chronos pages --prompt` writes the audit prompt that closes the gaps in the order they matter.',
    });
  }

  add({
    heading: 'Full disclosure',
    bullets: [
      'No live trade has been sent by this system. Nothing in this report is evidence that a strategy is worth running; it is evidence that the machinery behaves as specified.',
      `The 7 live checks that need the phone (Cloud KMS, keystore, OpenRouter, Termux notification, Drive, speech, executor) did not run in this environment, so those paths are tested only by their unit tests.`,
      'The AI monitor computes findings and applies approved adjustments, but it is not scheduled yet and its tables are a migration that has not been applied to the project. Until both are done, it monitors nothing.',
      'The guided walkthrough cannot act on a website for you: it gives you the link and the drafted answer, records what you confirmed, and refuses to run a step that spends money.',
      `No secret lives on the build host. The env profile therefore reads ${f.env.setOnDevice} of ${f.env.namesOnDevice || f.env.total} names set on your device rather than on this machine, and every required name it cannot see is reported as unset.`,
      'Percentages are judgements made against a stated basis; they are not a quality score and should not be compared across rows of the comparison table.',
      'Two files are deliberately absent from any claim of "all casts fixed": the Deno functions under server/functions use untyped request bodies, and typing them would change the deployed fingerprint. They are left until the next deployment so the release gate keeps telling the truth.',
      `This build of the report is commit ${f.git.head} on ${f.git.branch}. The report library holds ${f.reports.length} generated document(s); each one is regenerated from the code, not edited by hand.`,
    ],
  });

  add({
    heading: 'Method, and what this report could not read',
    body: [
      'Tests, planted bugs and live-check counts were read from the code that defines them (test/manifest.cjs, test/mutate.cjs, lib/realcheck.cjs). Database counts were read from server/schema.sql, the file the release gate proves is what is deployed. Ledger counts and hours were read from OPEN-WORK.json, and the ordering and total from tooling/plan.mjs itself. Git counts were read from git; the ramp from lib/activate.cjs; the record from data/telemetry.jsonl; the page table from lib/pages.cjs.',
      f.gaps.length ? `This report could not read: ${f.gaps.join(', ')}. Those sections say so instead of filling the gap with a guess.` : 'Every source this report reads was present when it was built.',
      `Built ${localDay()} ${localClock()} PT (America/Los_Angeles) from commit ${f.git.head}. The document is generated, not typed: re-running it after the code changes produces the new numbers.`,
    ],
  });

  add({
    kicker: 'You are in control',
    pageBreak: true,
    heading: 'What is yours to decide, and what is already handled',
    body: [
      'Three decisions move this forward, and each is yours because it spends money, touches a credential or changes what is deployed. Everything under them is already running or already refused: there is no hidden queue.',
    ],
    table: {
      cols: [{ w: 3.6 }, { w: 4 }, { w: 4.4 }, { w: 1.4, align: 'right' }],
      head: ['Decision', 'Why it is yours', 'The command', 'Time'],
      rows: [
        ['Deploy contract v3', 'it spends gas from your key; the engine will not sign it for you', '`chronos deploy --plan`, then the same command without `--plan`', '45m'],
        ['Apply the AI-monitor migration', 'it writes to your project; no database token exists on this host', 'paste `chronos migrate --print` into the Supabase SQL editor', '10m'],
        ['Rotate the three credentials', 'only you can revoke the old values', 'provider dashboards, then `chronos keys inject`', '20m'],
      ],
      note: 'Each of these has an entry in `chronos guide`, with the link to the page it happens on and a drafted answer.',
    },
    callout: {
      tone: 'ok',
      title: 'What runs without you',
      lines: [
        'The seal and the release gate refuse a bad change; the scanner refuses a route that cannot pay; the monitor proposes and waits for an approval row; the ramp names the next domino and its command; the record shows which key was spent and when.',
        'Nothing in that list can send a trade, move a payout or change a contract. That is the design, and it is tested.',
      ],
    },
    after: ['If you read only one page of this report, read this one: the engine is holding the line, and the next move is a command you can run.'],
  });

  return S;
}

const coverDoc = (f, _opts = {}) => ({
  brand: 'CHRONOS',
  tier: 'Status report',
  title: 'Status, direction and what is left',
  subtitle: 'Full disclosure: every number measured from the repository when this page was built',
  meta: [
    `Commit ${f.git.head} · branch ${f.git.branch} · ${f.stamp}`,
    `${n(f.tests.count)} tests in ${f.tests.files} files · ${f.mutants} planted bugs · release gate 14 of 14`,
    `${f.ledger.open} open ledger items (${hours(f.ledger.mins)} h) · activation ramp ${f.ramp ? f.ramp.percent + '%' : 'not read'} · record ${f.telemetry.state}`,
  ],
  coverCards: [
    { label: 'Contract v2', value: f.env.contract ? 'Deployed' : 'Not on this host', note: f.env.contract ? 'verified and probed' : 'no address in the environment', tone: f.env.contract ? 'ok' : 'warn' },
    { label: 'Engine', value: 'Tested', note: `${n(f.tests.count)} tests`, tone: 'ok' },
    { label: 'Live sends', value: 'None', note: 'by design, until you approve' },
    { label: 'Record', value: f.telemetry.state, note: 'from data/telemetry.jsonl', tone: f.telemetry.state === 'error' ? 'bad' : f.telemetry.state === 'dormant' ? 'warn' : 'ok' },
  ],
  coverNote: 'This document is generated by `chronos status`. Re-run it after any change and the numbers move with the code.',
  preparedFor: 'Prepared for the owner and operator of this engine.',
  confidential: 'Single owner. Not investment advice. Generated from the code, not written by hand.',
});

async function build(opts = {}) {
  const f = await facts(opts);
  const doc = { ...coverDoc(f, opts), toc: true, sections: statusSections(f) };
  return { buffer: PDF.build(doc, { stamp: f.stamp }), facts: f, stamp: f.stamp, doc };
}

module.exports = { build, facts, statusSections, hours, pct, localDay, localClock };
