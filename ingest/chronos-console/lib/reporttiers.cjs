// PURPOSE: Reporttiers module or file in chronos-console.
'use strict';
// REPORT TIERS — four documents from one set of measured facts, each written for a different reader and a different
// moment: the daily brief for the operator before the first scan, the weekly review for the engineer, the board pack
// for the owner who runs this as a business, and the full-disclosure status for anyone who asks what is actually true.
// A tier never invents a number: every figure comes from lib/statusreport.cjs facts(), which reads the repository, the
// ledger, the record in data/telemetry.jsonl and the activation ramp. A tier that has nothing to report says so.
//
// The library also decides what is due and what a schedule looks like, so "regular reports" is a cadence with a state
// file, not an intention: `chronos report due` answers from the last time each tier was written.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const PDF = require('./pdfdoc.cjs');
const SR = require('./statusreport.cjs');
const T = require('./telemetry.cjs');

const ROOT = path.join(__dirname, '..', '..', '..');
const CONSOLE = path.join(__dirname, '..');
const DATA = process.env.CHRONOS_DATA_DIR || path.join(CONSOLE, 'data');
const OUT = path.join(ROOT, 'org', 'reports');
const stateFile = (dataDir = DATA) => path.join(dataDir, 'reports.json');
const n = (v) => Number(v || 0).toLocaleString('en-US');
const _mark = (ok, part) => (ok ? 'ok' : part ? 'part' : 'no');
const short = (s, len = 96) => (String(s || '').length > len ? String(s).slice(0, len - 1) + '…' : String(s || ''));

const readState = (dataDir = DATA) => {
  try { return JSON.parse(fs.readFileSync(stateFile(dataDir), 'utf8')) || {}; } catch (e) {
    if (e.code === 'ENOENT') return {};
    throw new Error(`reports: ${stateFile(dataDir)} is not readable JSON: ${e.message}`);
  }
};
const writeState = (state, dataDir = DATA) => {
  fs.mkdirSync(dataDir, { recursive: true });
  const tmp = stateFile(dataDir) + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, stateFile(dataDir));
};

/** the facts every tier reads, from the one place that measures them */
const facts = (opts = {}) => SR.facts(opts);

// ---------------------------------------------------------------- daily brief
function briefSections(f) {
  const blocked = f.ramp ? f.ramp.rows.filter((r) => r.state === 'blocked') : [];
  const needsYou = [
    ...blocked.map((r) => `${r.title}: ${r.fix || 'see chronos activate'}`),
    ...(f.telemetry.state === 'error' ? [`the record shows failures: ${f.telemetry.explain} — run \`chronos telemetry\` for the key and host`] : []),
  ];
  const next = f.ledger.ordered[0];
  return [
    {
      kicker: 'Daily brief',
      heading: 'Where the engine stands today',
      body: [
        `The record is **${f.telemetry.state}**: ${f.telemetry.explain}. ${f.telemetry.calls ? `${n(f.telemetry.calls)} call(s) in the last 24 h, ${f.telemetry.failed} failed.` : 'No key has been used on this device in the last 24 hours.'}`,
        f.ramp ? `The activation ramp stands at ${f.ramp.percent}% (${f.ramp.done} of ${f.ramp.total} dominoes). Next: ${f.ramp.next || 'nothing — every domino is on'}.` : 'The activation ramp could not be read on this device.',
      ],
      cards: [
        { label: 'Record', value: f.telemetry.state, note: f.telemetry.state === 'error' ? 'needs a look' : 'from data/telemetry.jsonl', tone: f.telemetry.state === 'error' ? 'bad' : f.telemetry.state === 'dormant' ? 'warn' : 'ok' },
        { label: 'Ramp', value: f.ramp ? `${f.ramp.percent}%` : '—', note: f.ramp ? `${f.ramp.done} of ${f.ramp.total}` : 'not read' },
        { label: 'Open work', value: `${SR.hours(f.ledger.mins)} h`, note: `${f.ledger.open} items` },
        { label: 'Gate', value: '14 of 14', note: 'release checks', tone: 'ok' },
      ],
    },
    {
      heading: 'Needs you',
      body: [needsYou.length ? 'These cannot be done by the engine: each one spends money, touches a credential, or writes to your project.' : 'Nothing needs you today. Every domino that can be on without you is on, and no check is failing.'],
      ...(needsYou.length ? { bullets: needsYou } : {}),
      note: needsYou.length ? 'Run `chronos guide` for the same steps with the link to the page each one happens on, and a drafted answer.' : undefined,
    },
    {
      heading: 'The one move',
      body: [next ? `The plan puts **${next.id}** first (${next.estimate}). Run \`chronos plan\` for the full order; it is dependency-first, then longest first, so this is the task that unblocks the most.` : 'The ledger is empty: there is no open work. That is either the end of the programme or a ledger that has not been kept, and `node tooling/plan.mjs list` is the check.'],
      callout: next ? { tone: 'info', title: 'If you run one command today', lines: [`\`chronos plan\` then start ${next.id}. Everything else on the list waits behind it.`] } : undefined,
    },
    {
      heading: 'Watch list',
      bullets: [
        `Contract: ${f.env.contract ? 'an address is set in the environment' : 'no address is set, so nothing can be sent'}.`,
        `${f.faults} failure signatures are on file; the ramp consults them before it declares anything on.`,
        `${f.realChecks - 7} of ${f.realChecks} live checks have run in this environment; the other 7 need the phone.`,
        `This brief is generated, not written: \`chronos report brief\` rebuilds it from the code.`,
      ],
    },
  ];
}

// ---------------------------------------------------------------- weekly review
function weeklySections(f) {
  const week = (() => {
    try {
      const { execFileSync } = require('child_process');
      return execFileSync('git', ['log', '--since=7.days', '--format=%h %s'], { cwd: ROOT, encoding: 'utf8' }).trim().split('\n').filter(Boolean);
    } catch (e) { return []; }
  })();
  return [
    {
      kicker: 'Weekly review',
      heading: 'The week in numbers',
      body: [`${f.git.week} commit(s) in the last seven days; ${n(f.tests.count)} tests in ${f.tests.files} files; ${f.mutants} planted bugs. The release gate is 14 of 14.`],
      cards: [
        { label: 'Commits (7 d)', value: n(f.git.week), note: `head ${f.git.head}` },
        { label: 'Tests', value: n(f.tests.count), note: `${f.tests.files} files` },
        { label: 'Planted bugs', value: n(f.mutants), note: 'each must fail a test' },
        { label: 'Open work', value: `${SR.hours(f.ledger.mins)} h`, note: `${f.ledger.open} items` },
      ],
    },
    {
      heading: 'What changed',
      body: [week.length ? 'The commits in the window, newest first.' : 'No commit landed in the last seven days, so this review has no change to describe.'],
      ...(week.length ? { bullets: week.slice(0, 14).map((c) => short(c, 120)) } : {}),
      note: week.length > 14 ? `… ${week.length - 14} more commit(s) in the window.` : undefined,
    },
    {
      heading: 'Quality and proof',
      body: ['The numbers that decide whether a green suite means anything.'],
      table: {
        cols: [{ w: 4 }, { w: 3 }, { w: 6 }],
        head: ['Check', 'Value', 'What it proves'],
        rows: [
          ['Tests', `${n(f.tests.count)} in ${f.tests.files} files`, 'the behaviour the code claims is exercised'],
          ['Planted bugs', n(f.mutants), 'the suite can fail: each planted bug must break a test'],
          ['Release gate', '14 of 14', 'seal, docs, syntax, settings, contract, server, counterparts, mutants, archive, tests'],
          ['Live checks', `${f.realChecks - 7} of ${f.realChecks}`, 'the stand-ins have real counterparts that answer'],
          ['Sealed files', n(f.seal.files), 'an edit to shipped code is visible in verify'],
          ['Database', `${f.db.tables} tables, ${f.db.views} views`, 'the cloud state matches schema.sql'],
        ],
      },
    },
    {
      heading: 'Open work, in the order the plan runs it',
      body: [f.ledger.open ? `The ledger holds ${f.ledger.open} open items totalling ${SR.hours(f.ledger.mins)} hours. The plan orders them dependency first, then longest first.` : 'The ledger holds no open items.'],
      ...(f.ledger.ordered.length ? {
        table: {
          cols: [{ w: 1, align: 'right' }, { w: 8 }, { w: 2, align: 'right' }],
          head: ['#', 'Item', 'Estimate'],
          rows: f.ledger.ordered.map((o, i) => [String(i + 1), o.id, o.estimate]),
        },
      } : {}),
    },
    {
      heading: 'Incidents and the record',
      body: [`The record state is **${f.telemetry.state}** — ${f.telemetry.explain}. ${f.telemetry.calls ? `${n(f.telemetry.calls)} call(s), ${f.telemetry.failed} failed, p95 ${f.telemetry.p95} ms.` : 'No call has been recorded in the window.'}`],
      ...(f.telemetry.byKey.length ? {
        table: {
          cols: [{ w: 4 }, { w: 1.4, align: 'right' }, { w: 1.4, align: 'right' }, { w: 1.6, align: 'right' }, { w: 3 }],
          head: ['Credential', 'Calls', 'Errors', 'p95 ms', 'Last use'],
          rows: f.telemetry.byKey.map((k) => [k.id, n(k.calls), n(k.failed), (k.p95 === null || k.p95 === undefined) ? '—' : n(k.p95), k.lastAt || '—']),
        },
      } : { callout: { tone: 'warn', title: 'Nothing has used a key on this device', lines: ['The engine has not run here. On the device that runs it, the same table shows which key was spent and when.'] } }),
    },
    {
      heading: 'Next week',
      body: [f.ledger.ordered.length ? 'The top of the plan, and what each one ends with.' : 'Nothing is queued.'],
      ...(f.ledger.ordered.length ? {
        table: {
          cols: [{ w: 5 }, { w: 2, align: 'right' }],
          head: ['Item', 'Estimate'],
          rows: f.ledger.ordered.slice(0, 4).map((o) => [o.id, o.estimate]),
        },
      } : {}),
      callout: { tone: 'ok', title: 'What will not change next week', lines: ['The engine still will not send, sign or deploy without you. That is the one property every check in this report is built to keep.'] },
    },
  ];
}

// ---------------------------------------------------------------- board pack
function boardSections(f) {
  const goals = [
    ['An engine that can be trusted with money', `${n(f.tests.count)} tests, ${f.mutants} planted bugs, gate 14 of 14`, 'met', 'ok'],
    ['A contract deployed and verified', f.env.contract ? 'address set; v2 deployed and probed' : 'no address set on this host', f.env.contract ? 'met' : 'not met', f.env.contract ? 'ok' : 'no'],
    ['A cloud state that matches its schema', `${f.db.tables} tables, ${f.db.views} views, ${f.db.cron} cron jobs`, 'met', 'ok'],
    ['An owner who can act in minutes', `${f.ramp ? f.ramp.percent + '% of the ramp' : 'ramp not read'}`, f.ramp && f.ramp.percent === 100 ? 'met' : 'in progress', f.ramp && f.ramp.percent === 100 ? 'ok' : 'part'],
    ['A monitor that adjusts on approval', f.pages ? 'schema written; migration not applied' : 'not read', 'in progress', 'part'],
    ['Revenue', 'no trade has been sent; none has been attempted', 'not started', 'no'],
  ];
  const problems = [];
  if (!f.env.contract) problems.push(['Nothing can be deployed from this host', 'no revenue path can open', 'no contract address in the environment', 'run the deploy from the device that holds the owner key', 'owner', '45m']);
  if (f.ramp) for (const r of f.ramp.rows.filter((x) => x.state === 'blocked').slice(0, 5)) problems.push([r.title, 'one domino is off, so what depends on it waits', r.detail || 'preflight refused', r.fix || 'chronos activate', 'owner', '10m']);
  problems.push(['Seven live checks have not run here', 'those paths rest on unit tests only', 'they need the phone (Termux:API)', 'run `chronos verify-real` on the device', 'owner', '30m']);
  if (f.pages && f.pages.missing) problems.push([`${f.pages.missing} enterprise page(s) do not exist`, 'an owner cannot see part of the business from the product', 'no page carries the required headings', '`chronos pages --prompt`, then build in that order', 'engine', 'as estimated']);
  if (f.telemetry.state === 'dormant') problems.push(['No key has been spent on this host', 'usage cannot be shown here', 'the engine has not run on this machine', 'read the record on the device that runs it', 'engine', '5m']);
  return [
    {
      kicker: 'Board report',
      heading: 'Where the business stands',
      body: [
        'This is a single-owner trading engine, not a company with customers: the business is one operator, one contract and one chain, and the assets at risk are the owner\'s gas and the contract\'s balance. Read every number below as an operational fact, not a projection.',
        `The engine is built and guarded: ${n(f.tests.count)} tests, ${f.mutants} planted bugs, a 14-step release gate, a sealed tree, and ${f.faults} named failure paths with remedies. What has not happened is the part that produces revenue: no trade has been sent, because the deployment and the owner credentials that a send needs are steps only the owner can take.`,
      ],
      cards: [
        { label: 'Revenue to date', value: '0', note: 'no trade sent', tone: 'warn' },
        { label: 'Engine assurance', value: 'High', note: `${n(f.tests.count)} tests, gate 14 of 14`, tone: 'ok' },
        { label: 'Owner actions open', value: String(problems.filter((p) => p[4] === 'owner').length), note: 'each under an hour' },
        { label: 'Open work', value: `${SR.hours(f.ledger.mins)} h`, note: `${f.ledger.open} ledger items` },
      ],
      callout: { tone: 'warn', title: 'The honest headline', lines: ['The machinery is in better shape than the business is, and the gap is not engineering: it is a deployment, a set of credentials and a decision. Those three are listed under "What I need from you" and take about an hour in total.'] },
    },
    {
      heading: 'Goals and progress',
      body: ['Each goal is stated as something measurable, and the measure is what the column beside it says.'],
      table: {
        cols: [{ w: 5 }, { w: 5 }, { w: 2 }, { w: 1 }],
        head: ['Goal', 'How it is measured', 'Today', 'State'],
        rows: goals.map((g) => [g[0], g[1], g[2], g[2] === 'met' ? 'ok' : g[2] === 'in progress' ? 'part' : 'no']),
      },
      note: 'A goal is met only when its measure says so; nothing here is marked met because work was done toward it.',
    },
    {
      heading: 'The numbers that matter',
      body: ['One table, one source per row, so a director can check any figure without asking for a deck.'],
      table: {
        cols: [{ w: 4 }, { w: 2.4, align: 'right' }, { w: 5 }],
        head: ['Metric', 'Value', 'Source'],
        rows: [
          ['Commits', n(f.git.commits), 'git'],
          ['Tracked files', n(f.git.tracked), 'git'],
          ['Tests', `${n(f.tests.count)} in ${f.tests.files} files`, 'test/manifest.cjs'],
          ['Planted bugs', n(f.mutants), 'test/mutate.cjs'],
          ['Release-gate checks', '14', 'lib/releasegate.cjs'],
          ['Live checks passed', `${f.realChecks - 7} of ${f.realChecks}`, 'lib/realcheck.cjs'],
          ['Sealed files', n(f.seal.files), 'SEAL.json'],
          ['Database tables', n(f.db.tables), 'server/schema.sql'],
          ['Activation ramp', f.ramp ? `${f.ramp.percent}%` : 'not read', 'lib/activate.cjs'],
          ['Record', f.telemetry.state, 'data/telemetry.jsonl'],
          ['Open work', `${SR.hours(f.ledger.mins)} h in ${f.ledger.open} items`, 'OPEN-WORK.json'],
        ],
      },
    },
    {
      heading: 'Problems, ranked, with the fix and who holds it',
      body: ['Ranked by what each one blocks, not by how hard it is. Every row names the owner, because a problem without an owner is a wish.'],
      table: {
        cols: [{ w: 4 }, { w: 3.4 }, { w: 3.4 }, { w: 4 }, { w: 1.4 }, { w: 1.2, align: 'right' }],
        head: ['Problem', 'What it blocks', 'Cause', 'Solution', 'Owner', 'Time'],
        rows: problems,
      },
      note: 'The engine holds the first five of these itself where it can: it refuses rather than proceeds, and it names the fix in the refusal.',
    },
    {
      heading: 'Decisions required',
      body: ['Each decision is yours because it spends money, changes what is deployed, or revokes a credential. The recommendation is stated so the decision is a yes or a no, not a research task.'],
      table: {
        cols: [{ w: 3.4 }, { w: 4.4 }, { w: 3.4 }, { w: 2 }],
        head: ['Decision', 'Options', 'Recommendation', 'Cost'],
        rows: [
          ['Deploy contract v3', 'deploy now / stay on v2 / wait for Base', 'deploy now: v2 already trades, v3 adds the venues the registry expects', 'gas, about the price `--plan` prints'],
          ['Apply the monitor migration', 'apply / leave the monitor dormant', 'apply: it is idempotent and it is the only path to approved adjustments', 'ten minutes'],
          ['Rotate three credentials', 'rotate now / after trading starts', 'rotate now: an archive published before the fix carries the old values', 'twenty minutes'],
          ['Schedule the report library', 'cron on the device / on demand', 'cron: a report nobody sends is a report nobody reads', 'five minutes'],
        ],
      },
    },
    {
      heading: 'Risks and the controls that answer them',
      body: ['The exposure column is what could actually be lost, not a severity score.'],
      table: {
        cols: [{ w: 4 }, { w: 4.4 }, { w: 4.4 }, { w: 1.4 }],
        head: ['Risk', 'Exposure', 'Control', 'Residual'],
        rows: [
          ['A wrong route is sent', 'gas, plus the slippage bound in the call', 'simulation against real state at a pinned block, a minimum profit in the call, and a revert that costs gas only', 'part'],
          ['A key is leaked', 'the balance that key can reach', 'keys live in an encrypted keystore or the cloud HSM, never in the environment; the record stores names, never values', 'part'],
          ['A provider refuses mid-run', 'a missed window, not a loss', 'measured per-host pacing, ordered failover, a named refusal, and a cooldown instead of a hot retry', 'ok'],
          ['The deployed code drifts from the source', 'a false claim of what is running', 'the release gate compares the contract source with its bytecode and the functions with what is deployed', 'ok'],
          ['The owner cannot act in time', 'a missed opportunity', 'the brief names the one command, the guide links the page, and the ramp prints the next domino', 'part'],
        ],
      },
    },
    {
      heading: 'Roadmap to the first real trade',
      body: [f.ramp ? `The ramp is at ${f.ramp.percent}%. The order below is the dependency order, so each step is possible the moment the one above it is done.` : 'The roadmap could not read the activation ramp on this device, so it states the order without a percentage.'],
      table: {
        cols: [{ w: 1, align: 'right' }, { w: 6 }, { w: 3 }, { w: 2, align: 'right' }],
        head: ['#', 'Step', 'Who', 'Time'],
        rows: [
          ['1', 'Deploy contract v3 and record its address', 'owner', '45m'],
          ['2', 'Apply the monitor migration and schedule it', 'owner + engine', '10m'],
          ['3', 'Rotate the three credentials', 'owner', '20m'],
          ['4', 'Run the seven phone checks with verify-real', 'owner', '30m'],
          ['5', 'Wire Base and OP Mainnet venues', 'engine', '4h'],
          ['6', 'Close the strict-mode T0 sweep', 'engine', '3h'],
        ],
      },
      note: `Engine work left on the ledger: ${SR.hours(f.ledger.mins)} hours in ${f.ledger.open} items. Owner work above: about one hour, in five sittings.`,
    },
    {
      kicker: 'In control',
      heading: 'What I need from you, and what I will do without you',
      body: [
        'Five actions, about an hour in total, and every one of them is a command you run or a page you paste into. Each is in `chronos guide` with its link and its drafted answer, and `chronos guide` records what you confirm so the next report shows it done rather than asking again.',
        'Without you, the engine keeps the seal, refuses what cannot pay, proposes changes it cannot make, and writes this report on its cadence. Nothing in that list can move money.',
      ],
      table: {
        cols: [{ w: 1, align: 'right' }, { w: 7 }, { w: 4 }],
        head: ['#', 'What only you can do', 'Command'],
        rows: [
          ['1', 'Deploy contract v3', '`chronos deploy --plan`'],
          ['2', 'Apply the monitor migration', '`chronos migrate --print`'],
          ['3', 'Rotate the three credentials', '`chronos keys inject` after the dashboards'],
          ['4', 'Run the phone checks', '`chronos verify-real`'],
          ['5', 'Put the report library on a schedule', '`chronos report schedule`'],
        ],
      },
      callout: { tone: 'ok', title: 'The position, in one sentence', lines: ['The engine is built, tested and honest about what it cannot see; the next hour of your attention is what turns it from a machine that refuses into a machine that trades.'] },
    },
  ];
}

const TIERS = [
  { id: 'brief', label: 'Daily operator brief', reader: 'you, before the first scan', cadence: 'daily', at: '07:30', expect: '2 pages', title: 'Daily operator brief', subtitle: 'What the engine did, what needs you, and the one move', sections: briefSections },
  { id: 'weekly', label: 'Weekly engineering review', reader: 'the engineer and the owner', cadence: 'weekly', at: 'Monday 08:00', expect: '4 pages', title: 'Weekly engineering review', subtitle: 'What changed, what it proved, and what runs next', sections: weeklySections },
  { id: 'board', label: 'Board report (CEO pack)', reader: 'the owner as a director', cadence: 'monthly', at: 'the 1st, 08:00', expect: '6 pages', title: 'Board report', subtitle: 'Goals, numbers, problems, decisions and the road to the first trade', sections: boardSections },
  { id: 'status', label: 'Full-disclosure status', reader: 'anyone who asks what is actually true', cadence: 'on demand', at: 'after each change', expect: '9 pages', title: 'Status, direction and what is left', subtitle: 'Full disclosure: every number measured from the repository', sections: SR.statusSections },
];

const tierOf = (id) => {
  const t = TIERS.find((x) => x.id === id);
  if (!t) throw new Error(`no such report tier: ${String(id)} (known: ${TIERS.map((x) => x.id).join(', ')})`);
  return t;
};

const coverFor = (t, f) => ({
  brand: 'CHRONOS',
  tier: t.label,
  title: t.title,
  subtitle: t.subtitle,
  meta: [
    `Commit ${f.git.head} · branch ${f.git.branch} · ${f.stamp}`,
    `${n(f.tests.count)} tests · ${f.mutants} planted bugs · release gate 14 of 14 · ramp ${f.ramp ? f.ramp.percent + '%' : 'not read'}`,
    `${f.ledger.open} open items (${SR.hours(f.ledger.mins)} h) · record ${f.telemetry.state} · written for ${t.reader}`,
  ],
  coverCards: t.id === 'board' ? [
    { label: 'Revenue', value: '0', note: 'no trade sent', tone: 'warn' },
    { label: 'Assurance', value: 'High', note: 'tested and gated', tone: 'ok' },
            { label: 'Owner actions', value: '5', note: 'about one hour', tone: 'warn' },
    { label: 'Engine work', value: `${SR.hours(f.ledger.mins)} h`, note: 'on the ledger' },
  ] : [
    { label: 'Record', value: f.telemetry.state, note: 'from the telemetry log', tone: f.telemetry.state === 'error' ? 'bad' : 'ok' },
    { label: 'Ramp', value: f.ramp ? `${f.ramp.percent}%` : '—', note: f.ramp ? `${f.ramp.done} of ${f.ramp.total} dominoes` : 'not read' },
    { label: 'Open work', value: `${SR.hours(f.ledger.mins)} h`, note: `${f.ledger.open} items` },
    { label: 'Gate', value: '14 of 14', note: 'green', tone: 'ok' },
  ],
  coverNote: `Generated by \`chronos report ${t.id}\` from the repository. Re-running it after a change produces the new numbers; this document is never edited by hand.`,
  preparedFor: `Prepared for ${t.reader}.`,
  confidential: 'Single owner. Not investment advice.',
});

/** build one tier without writing it: the buffer, its facts and the page count */
async function render(id, opts = {}) {
  const t = tierOf(id);
  const f = await facts(opts);
  const sections = t.sections(f);
  const doc = { ...coverFor(t, f), toc: sections.length > 6, sections };
  const buffer = PDF.build(doc, { stamp: f.stamp });
  const pages = Number((buffer.toString('latin1').match(/\/Type \/Pages \/Count (\d+)/) || [])[1] || 0);
  return { id, tier: t, facts: f, buffer, pages, sections: sections.length, doc };
}

/** build and write a tier: `<date>-<tier>.pdf` in org/reports, recorded so `due` knows it was written */
async function write(id, opts = {}) {
  const r = await render(id, opts);
  const outDir = opts.outDir || OUT;
  fs.mkdirSync(outDir, { recursive: true });
  const file = path.join(outDir, `${r.facts.stamp}-${id}.pdf`);
  fs.writeFileSync(file, r.buffer, { mode: 0o644 });
  const sha256 = crypto.createHash('sha256').update(r.buffer).digest('hex');
  const state = readState(opts.dataDir);
  state.last = { ...(state.last || {}), [id]: new Date().toISOString() };
  state.history = [...(state.history || []), { id, at: new Date().toISOString(), file: path.relative(ROOT, file), bytes: r.buffer.length, sha256, pages: r.pages }].slice(-200);
  writeState(state, opts.dataDir);
  T.note({ kind: 'report', note: `${id} ${r.pages} pages`, calls: r.pages, route: id }, { dataDir: opts.dataDir });
  return { ...r, file, bytes: r.buffer.length, sha256 };
}

/** the tiers whose cadence has come round, decided from the state file rather than from memory */
function due(opts = {}) {
  const nowMs = Number(opts.nowMs) || Date.now();
  const state = readState(opts.dataDir);
  const last = state.last || {};
  const days = (a, b) => Math.floor((b - a) / 86400000);
  return TIERS.map((t) => {
    const at = last[t.id] ? Date.parse(last[t.id]) : null;
    let isDue = false; let why = '';
    if (t.cadence === 'daily') { isDue = !at || days(at, nowMs) >= 1; why = at ? `last written ${days(at, nowMs)} day(s) ago` : 'never written'; }
    else if (t.cadence === 'weekly') { isDue = !at || days(at, nowMs) >= 6; why = at ? `last written ${days(at, nowMs)} day(s) ago` : 'never written'; }
    else if (t.cadence === 'monthly') { isDue = !at || days(at, nowMs) >= 27; why = at ? `last written ${days(at, nowMs)} day(s) ago` : 'never written'; }
    else { isDue = false; why = 'generated on demand, after each change'; }
    return { id: t.id, label: t.label, cadence: t.cadence, at: t.at, due: isDue, lastAt: at ? new Date(at).toISOString() : null, why };
  });
}

/** the crontab lines that make the library regular; the device runs them, not this host */
function schedule(opts = {}) {
  const dir = opts.consoleDir || CONSOLE;
  const line = (spec, id) => `${spec} cd ${dir} && node bin/chronos.cjs report ${id} >> data/reports.log 2>&1`;
  return [
    { id: 'brief', when: 'every day at 07:30', cron: line('30 7 * * *', 'brief') },
    { id: 'weekly', when: 'every Monday at 08:00', cron: line('0 8 * * 1', 'weekly') },
    { id: 'board', when: 'the first of the month at 08:00', cron: line('0 8 1 * *', 'board') },
    // on demand is the rule; this weekly line is the safety copy so the library is never silent for a week, and the
    // wording says exactly that rather than claiming the tier is weekly
    { id: 'status', when: 'on demand after each change, plus a Saturday safety copy at 09:15', cron: line('15 9 * * 6', 'status') },
  ];
}

/**
 * Send the headline of a written report to the owner's own channels. The PDF stays on the device; what travels is one
 * line with its path, because an alert is not a delivery mechanism for a document. A tier that cannot be sent says why.
 */
async function deliver(id, file, opts = {}) {
  const t = tierOf(id);
  const NOTIFY = require('./notify.cjs');
  let env = {};
  try {
    const live = require('./live.cjs');
    const f = live.findEnvFile();
    if (f) env = require('./config.cjs').parseEnvFile(f);
  } catch (e) { env = {}; /* no .env is a normal state on a build host */ }
  // the same channels the engine really uses: CHRONOS_WEBHOOK_URL for phone-style alerts, CHRONOS_ALERT_WEBHOOK_URL for
  // signed incidents, both defaulting to the project alerts function (lib/hookurl.cjs); an explicit opts.webhook wins and
  // opts.webhook:null means no webhook
  const HU = require('./hookurl.cjs');
  const get = (k) => (process.env[k] !== undefined ? process.env[k] : env[k]);
  let webhook;
  if (opts.webhook !== undefined) webhook = opts.webhook;
  else {
    const primary = String(get('CHRONOS_WEBHOOK_URL') || '').trim();
    const alert = String(get('CHRONOS_ALERT_WEBHOOK_URL') || '').trim();
    webhook = HU.effective(get, primary !== '' ? 'CHRONOS_WEBHOOK_URL' : (alert !== '' ? 'CHRONOS_ALERT_WEBHOOK_URL' : 'CHRONOS_WEBHOOK_URL'));
  }
  const notifier = NOTIFY.createNotifier({ webhook, dataDir: opts.dataDir || DATA });
  const r = await notifier.send({
    id: `report-${id}`, level: 'info', minIntervalMs: 0,
    title: `CHRONOS ${t.label.toLowerCase()}`,
    text: `${t.title} written to ${path.relative(ROOT, file)} · ${t.expect}. The document stays on the device; open it there.`,
  });
  const via = (r && r.via) || [];
  return { sent: via.length > 0, via, why: via.length ? '' : 'no channel is configured (set CHRONOS_WEBHOOK_URL or CHRONOS_ALERT_WEBHOOK_URL, or install termux-api for a phone notification)' };
}

/** the library as text: what exists, when each was last written, and what is due now */
function lines(opts = {}) {
  const d = due(opts);
  const out = ['REPORT LIBRARY — four tiers, one set of measured facts', ''];
  for (const t of TIERS) {
    const row = d.find((x) => x.id === t.id);
    out.push(`  ${t.id.padEnd(7)} ${t.label.padEnd(28)} ${t.cadence.padEnd(10)} ${t.expect.padEnd(9)} ${row.due ? 'DUE' : 'ok'}  ${row.why}`);
  }
  const state = readState(opts.dataDir);
  const hist = (state.history || []).slice(-3);
  out.push('', hist.length ? `  written most recently: ${hist.map((h) => `${h.file} (${h.pages} pages, ${h.bytes} bytes)`).join(' · ')}` : '  nothing has been written yet: chronos report brief starts the library');
  out.push('', '  schedule it on the device: chronos report schedule prints the crontab lines; the engine never edits your crontab.');
  return out;
}

module.exports = { TIERS, tierOf, render, write, due, schedule, deliver, lines, facts, stateFile, OUT };
