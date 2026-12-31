// PURPOSE: Loops.test module or file in chronos-console.
'use strict';
// The loop registry's proof: every path it names is a real file, every gate is a real trigger moment, the audit finds
// nothing missing in this repository, and a missing file or an out-of-date artifact is reported rather than skipped.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const LP = require('../lib/loops.cjs');

const ROOT = LP.ROOT;
const scaffold = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-loops-'));
  for (const l of LP.LOOPS) {
    for (const n of l.nodes) {
      const p = path.join(dir, n.file);
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, 'x');
    }
    for (const i of l.inputs) {
      const p = path.join(dir, i);
      fs.mkdirSync(path.dirname(p), { recursive: true });
      if (!fs.existsSync(p)) fs.writeFileSync(p, 'x');
    }
    if (l.artifact) {
      const p = path.join(dir, l.artifact);
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, 'x');
    }
  }
  fs.mkdirSync(path.join(dir, 'tooling'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'tooling', 'triggers.mjs'), LP.LOOPS.map((l) => `  '${l.gate}': 1,`).join('\n'));
  return dir;
};

test('every file the registry names exists in this repository', () => {
  for (const l of LP.LOOPS) {
    for (const n of l.nodes) assert.ok(fs.existsSync(path.join(ROOT, n.file)), `${l.id}: ${n.file}`);
    if (l.artifact) assert.ok(fs.existsSync(path.join(ROOT, l.artifact)), `${l.id}: artifact ${l.artifact}`);
    for (const i of l.inputs) assert.ok(fs.existsSync(path.join(ROOT, i)), `${l.id}: input ${i}`);
  }
});

test('loop ids are unique and every loop explains itself', () => {
  const ids = LP.LOOPS.map((l) => l.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const l of LP.LOOPS) {
    assert.ok(l.title && l.purpose, `${l.id} has a title and a purpose`);
    assert.ok(l.nodes.length >= 2, `${l.id} connects at least two files`);
    assert.ok(l.nodes.some((n) => n.role === 'produce'), `${l.id} has a producer`);
    assert.ok(l.nodes.some((n) => n.role === 'consume' || n.role === 'check'), `${l.id} has a consumer or a checker`);
  }
});

test('the audit of this repository reports no missing file and closes every loop', () => {
  const r = LP.audit();
  assert.deepEqual(r.problems, []);
  for (const l of r.loops) assert.equal(l.closed, true, `${l.id} is closed`);
});

test('an audit of a root with a deleted file opens that loop and names the file', () => {
  const dir = scaffold();
  fs.unlinkSync(path.join(dir, 'OPEN-WORK.json'));
  const r = LP.audit({ root: dir });
  const ledger = r.loops.find((l) => l.id === 'ledger');
  assert.equal(ledger.closed, false);
  assert.ok(ledger.missingFiles.includes('OPEN-WORK.json'));
  assert.ok(r.problems.some((p) => p.startsWith('ledger: missing OPEN-WORK.json')));
});

test('an artifact older than its input is reported as stale, with the input that outran it', () => {
  const dir = scaffold();
  const old = new Date('2020-01-01T00:00:00Z');
  const docs = LP.LOOPS.find((l) => l.id === 'docs');
  fs.utimesSync(path.join(dir, docs.artifact), old, old);
  const r = LP.audit({ root: dir });
  const stale = r.stale.find((s) => s.loop === 'docs');
  assert.ok(stale, 'the docs loop is reported stale');
  assert.match(stale.why, /older than/);
  assert.ok(stale.ageHours > 100);
});

test('a gate that is not a trigger moment opens the loop', () => {
  const dir = scaffold();
  fs.writeFileSync(path.join(dir, 'tooling', 'triggers.mjs'), '// no moments');
  const r = LP.audit({ root: dir });
  assert.ok(r.loops.every((l) => l.gateThere === false));
  assert.ok(r.problems.some((p) => /is not a moment/.test(p)));
});

test('coverage names the modules inside a loop and the ones outside every loop', () => {
  const c = LP.coverage();
  assert.ok(c.total > 100, 'the library is read from disk');
  assert.ok(c.inside.includes('telemetry.cjs'));
  assert.ok(c.inside.includes('reporttiers.cjs'));
  assert.ok(c.inside.includes('liqpolicy.cjs'));
  assert.ok(c.outside.length > 0, 'modules outside every loop are reported, not hidden');
  assert.equal(c.inside.length + c.outside.length, c.total);
});

test('the printed view names every loop and the coverage line', () => {
  const out = LP.lines(LP.audit(), { limit: 6 }).join('\n');
  for (const l of LP.LOOPS) assert.ok(out.includes(l.id), `${l.id} appears in the view`);
  assert.match(out, /CLOSED LOOPS/);
  assert.match(out, /coverage:/);
});
