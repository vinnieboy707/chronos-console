// PURPOSE: Standards gates.test module or file in chronos-console.
'use strict';
// Proves each keeper-parity gate fails when the thing it guards is broken and passes when restored.
// Every test builds a small fixture root, runs the real gate CLI against it (--root), sees exit 1 on the break,
// restores the fixture and sees exit 0.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..', '..');
const GATE = (name) => path.join(ROOT, 'tooling', 'lib', name);

function makeRoot(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-gate-'));
  writeFiles(dir, files);
  return dir;
}
function writeFiles(dir, files) {
  for (const [rel, body] of Object.entries(files)) {
    const p = path.join(dir, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, body);
  }
}
function runGate(name, dir, args = []) {
  const r = spawnSync(process.execPath, [GATE(name), '--root', dir, ...args], { encoding: 'utf8', timeout: 30000 });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
}
function withRoot(files, fn) {
  const dir = makeRoot(files);
  try { return fn(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test('stats gate fails when a stored figure or a version claim drifts from the tree', () => {
  const base = {
    'ingest/chronos-console/package.json': JSON.stringify({ name: 'fixture', version: '9.9.9' }) + '\n',
    'ingest/chronos-console/test/manifest.cjs': "module.exports = { files: ['test/one.test.cjs'] };\n",
    'ingest/chronos-console/test/one.test.cjs': "test('a', () => {});\nt('b', () => {});\n",
    'ingest/chronos-console/test/mutate.cjs': "const M = [\n ['a','b','c'],\n ['d','e','f'],\n];\n",
    'ingest/chronos-console/SEAL.json': JSON.stringify({ files: { a: 'x', b: 'y', c: 'z' } }) + '\n',
    'ingest/chronos-console/docs/README.md': '<!-- GENERATED:version -->\nVersion **9.9.9**.\n<!-- /GENERATED:version -->\n',
    'README.md': 'Current console version: **9.9.9**.\n- **Release:** `ingest/chronos-console` package 9.9.9 (`package.json`);\n<!-- GENERATED:counts -->\n| Count | Value | Where it comes from |\n| --- | --- | --- |\n| Tests | 2 in 1 files | `x` |\n| Planted bugs | 2 | `x` |\n| Sealed code files | 3 | `x` |\n<!-- /GENERATED:counts -->\n',
    'site/index.html': '<span class="ver">v9.9.9 · Arbitrum One · chain 42161</span>\n<div class="mono">Chronos v9.9.9</div>\n',
    'POLICIES.md': '# POLICIES.md — Chronos 9.9.9: every rule\n',
    'tooling/lib/stats-baseline.json': JSON.stringify({ figures: {
      test_files: { value: 1, n: 1, window: 'w', source: 'ingest/chronos-console/test/manifest.cjs', bound: 'b' },
      declared_tests: { value: 2, n: 1, window: 'w', source: 'ingest/chronos-console/test/manifest.cjs', bound: 'b' },
      planted_bugs: { value: 2, n: 1, window: 'w', source: 'ingest/chronos-console/test/mutate.cjs', bound: 'b' },
      sealed_code_files: { value: 3, n: 3, window: 'w', source: 'ingest/chronos-console/SEAL.json', bound: 'b' },
    } }) + '\n',
  };
  withRoot(base, (dir) => {
    const good = runGate('stats-gate.mjs', dir);
    assert.equal(good.code, 0, good.out);
    const basePath = path.join(dir, 'tooling/lib/stats-baseline.json');
    const original = fs.readFileSync(basePath, 'utf8');
    const drifted = JSON.parse(original); drifted.figures.declared_tests.value = 3;
    fs.writeFileSync(basePath, JSON.stringify(drifted) + '\n');
    const red = runGate('stats-gate.mjs', dir);
    assert.equal(red.code, 1, 'stored figure drift must fail:\n' + red.out);
    assert.match(red.out, /declared_tests stores 3 but the tree has 2/);
    fs.writeFileSync(basePath, original);
    const sitePath = path.join(dir, 'site/index.html');
    fs.writeFileSync(sitePath, fs.readFileSync(sitePath, 'utf8').replace('Chronos v9.9.9', 'Chronos v2.9.80'));
    const redVersion = runGate('stats-gate.mjs', dir);
    assert.equal(redVersion.code, 1, 'a stale version claim must fail:\n' + redVersion.out);
    assert.match(redVersion.out, /site\/index\.html footer does not say Chronos v9\.9\.9/);
    fs.writeFileSync(sitePath, base['site/index.html']);
    assert.equal(runGate('stats-gate.mjs', dir).code, 0, 'restored fixture must pass');
  });
});

test('known-errors ledger fails when a guarding test title or source stops resolving', () => {
  const base = {
    'docs/KNOWN-ERRORS.md': '# Known errors\n\n| ID | Fault | Fix commit | Guarding test | Source |\n| --- | --- | --- | --- | --- |\n| KE-1 | a row was lost | c7166bd0 | `test/guard.test.cjs :: guards the fault` | `lib/fix.cjs` |\n',
    'test/guard.test.cjs': "test('guards the fault', () => {});\n",
    'lib/fix.cjs': '// fixed\n',
  };
  withRoot(base, (dir) => {
    assert.equal(runGate('known-errors.mjs', dir).code, 0);
    const guardPath = path.join(dir, 'test/guard.test.cjs');
    const original = fs.readFileSync(guardPath, 'utf8');
    fs.writeFileSync(guardPath, "test('renamed', () => {});\n");
    const red = runGate('known-errors.mjs', dir);
    assert.equal(red.code, 1, 'a missing guarding test title must fail:\n' + red.out);
    assert.match(red.out, /guarding test "guards the fault" not found/);
    fs.writeFileSync(guardPath, original);
    fs.rmSync(path.join(dir, 'lib/fix.cjs'));
    const redSource = runGate('known-errors.mjs', dir);
    assert.equal(redSource.code, 1, 'a missing source file must fail:\n' + redSource.out);
    assert.match(redSource.out, /source lib\/fix\.cjs does not exist/);
    writeFiles(dir, { 'lib/fix.cjs': '// fixed\n' });
    assert.equal(runGate('known-errors.mjs', dir).code, 0, 'restored fixture must pass');
  });
});

test('money plan fails when a required blocker row is missing or a source stops resolving', () => {
  const rows = [
    '| MP-1 | Executor key | unset | `lib/state.md` | 2026-12-27 12:25 PT | chenzo | yes |',
    '| MP-2 | Gas money on the operator | 0.005 ETH | `lib/state.md` | 2026-12-27 12:25 PT | chenzo | yes |',
    '| MP-3 | Contract V4 is not deployed | artifact only | `lib/state.md` | 2026-12-27 12:25 PT | chenzo | yes |',
    '| MP-4 | 24/7 host | shadow only | `lib/state.md` | 2026-12-27 12:25 PT | chenzo | yes |',
  ];
  const doc = (list) => '# Money plan\n\n| ID | Blocker | Exact state | Source | Read at (PT) | Owner | On shortest path |\n| --- | --- | --- | --- | --- | --- | --- |\n' + list.join('\n') + '\n';
  withRoot({ 'docs/MONEY-PLAN.md': doc(rows), 'lib/state.md': 'state\n' }, (dir) => {
    assert.equal(runGate('money-plan.mjs', dir).code, 0);
    const p = path.join(dir, 'docs/MONEY-PLAN.md');
    fs.writeFileSync(p, doc(rows.slice(0, 3)));
    const red = runGate('money-plan.mjs', dir);
    assert.equal(red.code, 1, 'missing required blocker must fail:\n' + red.out);
    assert.match(red.out, /required blocker missing from the plan: 24\/7 host/);
    fs.writeFileSync(p, doc(rows).replace('2026-12-27 12:25 PT', '12:25 UTC'));
    const redTime = runGate('money-plan.mjs', dir);
    assert.equal(redTime.code, 1, 'a non-PT read time must fail:\n' + redTime.out);
    assert.match(redTime.out, /Read at \(PT\) must be a PT time/);
    fs.writeFileSync(p, doc(rows));
    assert.equal(runGate('money-plan.mjs', dir).code, 0, 'restored fixture must pass');
  });
});

test('webhook routing fails when a code event kind has no row or a receiver file is missing', () => {
  const events = ['escalated', 'resolved', 'alert', 'daily-report', 'mirror', 'verify', 'device', 'spend-cap', 'watchdog', 'blocked', 'safe-mode', 'init', 'start', 'exec', 'executor-ready', 'grants', 'exec-failing'];
  const rows = events.map((event) => ({ event, sender: 'daemon', goesTo: 'chenzo', route: 'CHRONOS_ALERT_WEBHOOK_URL', receiverFile: 'lib/recv.ts' }));
  const doc = '# Webhook routing\n\n' + rows.map((r) => `| ${r.event} | ${r.sender} | ${r.goesTo} | ${r.route} | ${r.receiverFile} |`).join('\n') + '\n';
  const base = {
    'tooling/lib/webhook-routing.json': JSON.stringify(rows) + '\n',
    'docs/WEBHOOK-ROUTING.md': doc,
    'lib/recv.ts': '// receiver\n',
    'ingest/chronos-console/lib/daemon.cjs': "if (webhook) webhook('alert', p);\nif (kind === 'escalated') notify();\n",
  };
  withRoot(base, (dir) => {
    assert.equal(runGate('webhook-routing.mjs', dir).code, 0);
    const dataPath = path.join(dir, 'tooling/lib/webhook-routing.json');
    const original = fs.readFileSync(dataPath, 'utf8');
    fs.writeFileSync(dataPath, JSON.stringify(rows.filter((r) => r.event !== 'alert')) + '\n');
    const red = runGate('webhook-routing.mjs', dir);
    assert.equal(red.code, 1, 'a missing event row must fail:\n' + red.out);
    assert.match(red.out, /required event alert has no routing row/);
    assert.match(red.out, /event kind "alert" appears in the console code but has no routing row/);
    fs.writeFileSync(dataPath, original);
    fs.rmSync(path.join(dir, 'lib/recv.ts'));
    const redFile = runGate('webhook-routing.mjs', dir);
    assert.equal(redFile.code, 1, 'a missing receiver file must fail:\n' + redFile.out);
    assert.match(redFile.out, /receiverFile lib\/recv\.ts does not exist/);
    writeFiles(dir, { 'lib/recv.ts': '// receiver\n' });
    assert.equal(runGate('webhook-routing.mjs', dir).code, 0, 'restored fixture must pass');
  });
});

test('rate budget fails when a pacer gap differs from the code or a budget exceeds its limit', () => {
  const row = (over) => JSON.stringify(Object.assign({
    id: 'alchemy', host: 'alchemy.com', calledFor: 'reads', limitStatus: 'FAILED', limit: null,
    sourceFile: 'docs/PROVIDERS.md', sourceReadAt: '2026-12-27 12:25 PT', gapMs: 250, note: 'no published limit', fallbacks: [],
  }, over));
  const infura = row({
    id: 'infura', host: 'infura', provider: 'infura', calledFor: 'reads', limitStatus: 'OK', limit: 3000000,
    windowSeconds: 86400, headroomPct: 20, budgetPerMinute: 1666, sourceFile: 'docs/PROVIDERS.md',
    sourceReadAt: '2026-12-27 12:25 PT', gapMs: null, note: 'free plan credits per day', fallbacks: [],
  });
  const doc = '# Rate budget\n\n`alchemy.com` and `infura` are the hosts.\n';
  const base = {
    'ingest/chronos-console/lib/components.cjs': "module.exports = { GAPS: { 'alchemy.com': 250, DEFAULT: 120 }, SERVICES: [{ providers: ['infura'] }] };\n",
    'tooling/lib/rate-budget.json': `{"readAtPt":"2026-12-27 12:25 PT","rows":[${row({})},${infura}]}\n`,
    'docs/RATE-BUDGET.md': doc,
    'docs/PROVIDERS.md': '# providers\n',
  };
  withRoot(base, (dir) => {
    assert.equal(runGate('rate-budget.mjs', dir).code, 0);
    const dataPath = path.join(dir, 'tooling/lib/rate-budget.json');
    const original = fs.readFileSync(dataPath, 'utf8');
    fs.writeFileSync(dataPath, `{"readAtPt":"2026-12-27 12:25 PT","rows":[${row({ gapMs: 200 })},${infura}]}\n`);
    const red = runGate('rate-budget.mjs', dir);
    assert.equal(red.code, 1, 'a gap mismatch must fail:\n' + red.out);
    assert.match(red.out, /alchemy\.com: row gapMs 200 does not match components\.cjs GAPS 250/);
    fs.writeFileSync(dataPath, `{"readAtPt":"2026-12-27 12:25 PT","rows":[${row({})},${infura.replace('"budgetPerMinute":1666', '"budgetPerMinute":9999')}]}\n`);
    const redBudget = runGate('rate-budget.mjs', dir);
    assert.equal(redBudget.code, 1, 'a budget over its limit must fail:\n' + redBudget.out);
    assert.match(redBudget.out, /budgetPerMinute 9999 exceeds 1666/);
    fs.writeFileSync(dataPath, original);
    assert.equal(runGate('rate-budget.mjs', dir).code, 0, 'restored fixture must pass');
  });
});

test('proof register fails when a source line no longer says its quote or a test title is missing', () => {
  const row = { id: 'PR-1', kind: 'policy', plain: 'the rule stands', source: { file: 'lib/source.txt', line: 1, readAt: '2026-12-27 12:25 PT' }, quote: 'the rule stands', link: 'lib/source.txt#L1', test: 'test/t.test.cjs :: guards it' };
  const base = {
    'tooling/lib/proof-register.json': JSON.stringify({ rows: [row] }) + '\n',
    'docs/PROOF-REGISTER.md': '# Proof register\n\n| ID | Kind | Claim |\n| --- | --- | --- |\n| PR-1 | policy | the rule stands |\n',
    'lib/source.txt': 'the rule stands\n',
    'test/t.test.cjs': "test('guards it', () => {});\n",
  };
  withRoot(base, (dir) => {
    assert.equal(runGate('proof-register.mjs', dir).code, 0);
    const srcPath = path.join(dir, 'lib/source.txt');
    fs.writeFileSync(srcPath, 'the rule changed\n');
    const red = runGate('proof-register.mjs', dir);
    assert.equal(red.code, 1, 'a changed source line must fail:\n' + red.out);
    assert.match(red.out, /quote no longer matches lib\/source\.txt:1/);
    fs.writeFileSync(srcPath, 'the rule stands\n');
    const testPath = path.join(dir, 'test/t.test.cjs');
    fs.writeFileSync(testPath, "test('other', () => {});\n");
    const redTest = runGate('proof-register.mjs', dir);
    assert.equal(redTest.code, 1, 'a missing test title must fail:\n' + redTest.out);
    assert.match(redTest.out, /test title "guards it" not found/);
    fs.writeFileSync(testPath, base['test/t.test.cjs']);
    assert.equal(runGate('proof-register.mjs', dir).code, 0, 'restored fixture must pass');
  });
});

test('self-maintain fails when a job home file is missing and passes when restored', async () => {
  const { JOBS } = await import('../lib/self-maintain.mjs');
  const files = {};
  for (const job of JOBS) {
    for (const f of job.files) files[f] = `// ${job.id}\n`;
    for (const d of job.docs) files[d] = (files[d] || '') + `\n${job.marker} ${job.id}\n`;
  }
  files['package.json'] = JSON.stringify({ name: 'fixture', private: true, scripts: { 'gate:sample': 'node tooling/lib/sample.mjs' } }) + '\n';
  files['tooling/lib/sample.mjs'] = '// gate\n';
  withRoot(files, (dir) => {
    assert.equal(runGate('self-maintain.mjs', dir, ['--check']).code, 0);
    const journal = path.join(dir, 'ingest/chronos-console/lib/journal.cjs');
    const original = fs.readFileSync(journal, 'utf8');
    fs.rmSync(journal);
    const red = runGate('self-maintain.mjs', dir, ['--check']);
    assert.equal(red.code, 1, 'a missing job home file must fail:\n' + red.out);
    assert.match(red.out, /journal: missing file ingest\/chronos-console\/lib\/journal\.cjs/);
    fs.writeFileSync(journal, original);
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'fixture', private: true, scripts: { 'gate:sample': 'node tooling/lib/missing.mjs' } }) + '\n');
    const redGate = runGate('self-maintain.mjs', dir, ['--check']);
    assert.equal(redGate.code, 1, 'a gate script pointing at a missing file must fail:\n' + redGate.out);
    assert.match(redGate.out, /script gate:sample points at tooling\/lib\/missing\.mjs/);
    fs.writeFileSync(path.join(dir, 'package.json'), files['package.json']);
    assert.equal(runGate('self-maintain.mjs', dir, ['--check']).code, 0, 'restored fixture must pass');
  });
});

test('check-env alerting tier names every webhook setting the engine uses', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-check-env-'));
  try {
    fs.writeFileSync(path.join(dir, '.env'), 'CHRONOS_WEBHOOK_URL=https://hook.example/x\nCHRONOS_ALERT_WEBHOOK_URL=https://alerts.example/y\n');
    const r = spawnSync(process.execPath, [path.join(ROOT, 'tooling', 'lib', 'check-env.mjs'), '--json', '--dir', dir], { encoding: 'utf8', timeout: 30000 });
    const j = JSON.parse(r.stdout || '{}');
    const t3 = (j.tiers || []).find((t) => t.id === 'T3-advisory');
    assert.ok(t3, 'the advisory tier is reported');
    const keys = t3.rows.map((x) => x.key);
    assert.ok(keys.includes('CHRONOS_WEBHOOK_URL'), 'CHRONOS_WEBHOOK_URL is in the alerting gate, not only the incident webhook');
    assert.ok(keys.includes('CHRONOS_ALERT_WEBHOOK_URL'), 'CHRONOS_ALERT_WEBHOOK_URL stays in the alerting gate');
    assert.equal(t3.rows.find((x) => x.key === 'CHRONOS_WEBHOOK_URL').state, 'set');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
