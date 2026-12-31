// PURPOSE: Shipready.test module or file in chronos-console.
'use strict';
// VOCABULARY.md §26: shipReady is a claim with four proofs, and one failing proof makes it false. Each case below is a
// tree that looks finished and is not — the point of the word is that the gate refuses it.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SR = require('../lib/shipready.cjs');

function tree() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-ship-'));
  fs.mkdirSync(path.join(dir, 'console', 'bin'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'console', 'lib'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'console', 'tui'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'console', 'contract'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'console', 'package.json'), JSON.stringify({ version: '9.9.9' }));
  fs.writeFileSync(path.join(dir, 'console', 'SEAL.json'), JSON.stringify({ version: '9.9.9', sealedAt: '2026-12-04T00:00:00.000Z' }));
  fs.writeFileSync(path.join(dir, 'console', 'lib', 'ok.cjs'), "'use strict';\nmodule.exports = 1;\n");
  fs.writeFileSync(path.join(dir, 'OPEN-WORK.json'), JSON.stringify({ version: 1, items: [] }));
  return { dir, root: path.join(dir, 'console'), repo: dir };
}

test('a tree with no open work and no marker is shipReady', () => {
  const t = tree();
  try {
    const r = SR.check({ root: t.root, repo: t.repo });
    assert.strictEqual(r.shipReady, true, r.reasons.join(' | '));
    assert.deepStrictEqual(r.reasons, []);
    assert.strictEqual(r.evidence.files, 1);
  } finally { fs.rmSync(t.dir, { recursive: true, force: true }); }
});

test('a file that does not parse is not shipReady', () => {
  const t = tree();
  try {
    fs.writeFileSync(path.join(t.root, 'lib', 'broken.cjs'), 'function ( {');
    const r = SR.check({ root: t.root, repo: t.repo });
    assert.strictEqual(r.shipReady, false);
    assert.match(r.reasons.join(' '), /do not parse: lib\/broken\.cjs/);
  } finally { fs.rmSync(t.dir, { recursive: true, force: true }); }
});

test('an unresolved marker is not shipReady, and a solidity marker counts too', () => {
  const t = tree();
  try {
    fs.writeFileSync(path.join(t.root, 'contract', 'A.sol'), '// TODO: settle this before shipping\ncontract A {}\n');
    const r = SR.check({ root: t.root, repo: t.repo });
    assert.strictEqual(r.shipReady, false);
    assert.match(r.reasons.join(' '), /unresolved marker: contract\/A\.sol:1/);
  } finally { fs.rmSync(t.dir, { recursive: true, force: true }); }
});

test('an open blocking ledger item, or an unresolved one, is not shipReady', () => {
  const t = tree();
  try {
    fs.writeFileSync(path.join(t.repo, 'OPEN-WORK.json'), JSON.stringify({ version: 1, items: [
      { id: 'a', state: 'open', blocking: true, next: 'do it' },
      { id: 'b', state: 'open', unresolved: true, next: 'find out' },
      { id: 'c', state: 'done', proof: 'x' },
    ] }));
    const r = SR.check({ root: t.root, repo: t.repo });
    assert.strictEqual(r.shipReady, false);
    assert.match(r.reasons.join(' '), /blocking ledger item: a/);
    assert.match(r.reasons.join(' '), /unresolved ledger item: b/);
    assert.ok(!/ledger item: c/.test(r.reasons.join(' ')), 'a closed item never blocks');
  } finally { fs.rmSync(t.dir, { recursive: true, force: true }); }
});

test('a seal that names another version is not shipReady', () => {
  const t = tree();
  try {
    fs.writeFileSync(path.join(t.root, 'SEAL.json'), JSON.stringify({ version: '9.9.8', sealedAt: '2026-12-04T00:00:00.000Z' }));
    const r = SR.check({ root: t.root, repo: t.repo });
    assert.strictEqual(r.shipReady, false);
    assert.match(r.reasons.join(' '), /seal is v9\.9\.8 but package\.json ships v9\.9\.9/);
  } finally { fs.rmSync(t.dir, { recursive: true, force: true }); }
});

test('an installed copy with no ledger is judged on its own files, not excused or failed', () => {
  const t = tree();
  try {
    fs.rmSync(path.join(t.repo, 'OPEN-WORK.json'));
    const r = SR.check({ root: t.root, repo: t.repo });
    assert.strictEqual(r.shipReady, true, r.reasons.join(' | '));
    assert.strictEqual(r.evidence.checkout, false);
  } finally { fs.rmSync(t.dir, { recursive: true, force: true }); }
});
