// PURPOSE: Reports3.test module or file in chronos-console.
'use strict';
// Group "reports", third batch: the .env editor, the path a run resolves to, the guarded call, the roster the genie
// screen counts, and the mutant count. Fixed input, exact result.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const EF = require('../lib/envfile.cjs');
const LIVE = require('../lib/live.cjs');
const STRICT = require('../lib/strict.cjs');
const ROS = require('../lib/roster.cjs');
const HV = require('../lib/hive.cjs');
const DOCS = require('../lib/docs.cjs');

test('envfile.unset: it removes every line that sets the key, and no line that merely starts with it', () => {
  const doc = { lines: ['A=1', '# keep this comment', 'B=2', 'export D=4', 'A_EXTRA=5', '', 'C=3'] };
  EF.unset(doc, 'A');
  assert.deepStrictEqual(doc.lines, ['# keep this comment', 'B=2', 'export D=4', 'A_EXTRA=5', '', 'C=3'], 'A=1 goes, A_EXTRA=5 stays');
  EF.unset(doc, 'D');
  assert.ok(!doc.lines.some((l) => /^\s*(export\s+)?D=/.test(l)), 'an exported form is the same key');
  assert.strictEqual(doc.lines.length, 5);
  EF.unset(doc, 'NOT_THERE');
  assert.strictEqual(doc.lines.length, 5, 'a key that is not set changes nothing');
});

test('live: ENV_FILE is the file a run uses, the workspace is its folder, and CHRONOS_WORKSPACE overrides it', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-live-'));
  const file = path.join(dir, '.env'); fs.writeFileSync(file, 'A=1\n');
  const keep = { ENV_FILE: process.env.ENV_FILE, CHRONOS_WORKSPACE: process.env.CHRONOS_WORKSPACE };
  process.env.ENV_FILE = file;
  try {
    assert.strictEqual(LIVE.findEnvFile(), file);
    assert.strictEqual(LIVE.defaultEnvFile(), file, 'a file that exists is the default');
    assert.strictEqual(LIVE.workspaceDir(file), dir, 'the workspace is the folder that holds the .env');
    process.env.CHRONOS_WORKSPACE = '/tmp/somewhere-else';
    assert.strictEqual(LIVE.workspaceDir(file), '/tmp/somewhere-else', 'CHRONOS_WORKSPACE wins');
    delete process.env.CHRONOS_WORKSPACE;
    assert.strictEqual(LIVE.workspaceDir(null), process.cwd(), 'no env file falls back to where the run started');
  } finally {
    if (keep.ENV_FILE === undefined) delete process.env.ENV_FILE; else process.env.ENV_FILE = keep.ENV_FILE;
    if (keep.CHRONOS_WORKSPACE === undefined) delete process.env.CHRONOS_WORKSPACE; else process.env.CHRONOS_WORKSPACE = keep.CHRONOS_WORKSPACE;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('strict.guarded: a call that works returns its value, a call that throws returns null and is counted', async () => {
  const before = Object.values(STRICT.suppressedCounts()).reduce((a, n) => a + n, 0);
  assert.strictEqual(await STRICT.guarded(async () => 7, 'reports3:ok'), 7);
  const seen = [];
  const got = await STRICT.guarded(async () => { throw new Error('boom'); }, 'reports3:fail', (m) => seen.push(m));
  assert.strictEqual(got, null, 'a failure gives null, never a made-up value');
  assert.deepStrictEqual(seen, ['reports3:fail: boom'], 'the log line names the place and the reason');
  const after = Object.values(STRICT.suppressedCounts()).reduce((a, n) => a + n, 0);
  assert.strictEqual(after - before, 1, 'the suppressed failure is counted, so it is not silent');
});

test('roster.cells: the fifteen engine cells plus the specialties, each with its own id', () => {
  const cells = ROS.cells();
  assert.strictEqual(HV.CELLS.length, 15);
  assert.strictEqual(cells.length, 20, 'fifteen engine cells and five specialties');
  assert.strictEqual(cells.filter((c) => c.class === 'engine').length, 15);
  assert.deepStrictEqual(cells.filter((c) => c.class === 'engine').map((c) => c.id), HV.CELLS.map((c) => c.id));
  assert.strictEqual(new Set(cells.map((c) => c.id)).size, cells.length, 'no two cells share an id');
  for (const c of cells) { assert.ok(c.name, `${c.id} has a name`); assert.ok(c.duty || c.purpose, `${c.id} has a duty`); }
});

test('roster.agents: the overseer first, twenty-eight agents, every id its own', () => {
  const a = ROS.agents();
  assert.strictEqual(a[0].id, 'genie', 'the overseer speaks first');
  assert.strictEqual(a.length, 28);
  assert.strictEqual(new Set(a.map((x) => x.id)).size, 28);
  for (const x of a) { assert.ok(x.title, `${x.id} has a title`); assert.ok(x.purpose, `${x.id} has a purpose`); }
  assert.ok(a.some((x) => x.id === 'dept:risk'), 'the departments are on the roster');
});

test('docs.mutants: the number printed is the number of mutation cases in the file', () => {
  const file = path.join(__dirname, '..', 'test', 'mutate.cjs');
  const real = (fs.readFileSync(file, 'utf8').match(/^ \[["']/gm) || []).length; // an entry may be single or double quoted
  assert.strictEqual(DOCS.mutants(), real);
  assert.ok(real > 100, `the file holds the cases (${real})`);
});
