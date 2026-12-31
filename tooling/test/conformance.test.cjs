// PURPOSE: Conformance.test module or file in chronos-console.
'use strict';
// Proves the conformance check reads AGENTS.md rules and fails listing each broken rule.
// Green on the repo; red on a temp copy with a broken rule (exit 1, BROKEN Rxx named); green again when restored.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..', '..');
const SCRIPT = path.join(ROOT, 'scripts', 'conformance-check.mjs');
const SKIP = new Set(['node_modules', 'history', 'out', 'dist']);

function run(root) {
  const r = spawnSync(process.execPath, [SCRIPT, '--root', root], { encoding: 'utf8', timeout: 60000 });
  return { code: r.status === null ? 1 : r.status, out: `${r.stdout || ''}${r.stderr || ''}` };
}

function copyTree(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const name of fs.readdirSync(src)) {
    const from = path.join(src, name);
    const rel = path.relative(ROOT, from).split(path.sep).join('/');
    if (SKIP.has(name) || SKIP.has(rel)) continue;
    const to = path.join(dst, name);
    const st = fs.lstatSync(from);
    if (st.isDirectory()) copyTree(from, to);
    else if (st.isFile()) fs.copyFileSync(from, to);
  }
}

function initGit(dir) {
  for (const rel of ['ingest/chronos-console/node_modules', 'tooling/node_modules']) {
    const real = path.join(ROOT, rel);
    if (fs.existsSync(real)) fs.symlinkSync(real, path.join(dir, rel), 'dir');
  }
  const g = (args) => spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
  assert.strictEqual(g(['init', '-q']).status, 0, 'git init in the temp copy');
  assert.strictEqual(g(['add', '-A']).status, 0, 'git add in the temp copy');
}

test('conformance check passes on this repo and names zero broken rules', () => {
  const r = run(ROOT);
  assert.strictEqual(r.code, 0, `conformance must pass:\n${r.out}`);
  assert.match(r.out, /conformance: ok — \d+ rule\(s\) checked/);
});

test('conformance check fails with BROKEN R06 when the R1 rule file is removed, and passes when restored', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-conformance-'));
  try {
    copyTree(ROOT, tmp);
    initGit(tmp);
    const ruleFile = path.join(tmp, 'docs', 'skills', 'R1-money-safe-coding.md');
    const original = fs.readFileSync(ruleFile, 'utf8');
    fs.rmSync(ruleFile);
    const red = run(tmp);
    assert.strictEqual(red.code, 1, `a missing R1 rule file must fail:\n${red.out}`);
    assert.match(red.out, /BROKEN R06: /, `the broken rule id must be listed:\n${red.out}`);
    fs.writeFileSync(ruleFile, original);
    const green = run(tmp);
    assert.strictEqual(green.code, 0, `restored copy must pass:\n${green.out}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('conformance check fails with BROKEN R14 when AGENTS.md states the wrong chain id, and passes when restored', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-conformance-'));
  try {
    copyTree(ROOT, tmp);
    initGit(tmp);
    const agentsPath = path.join(tmp, 'AGENTS.md');
    const original = fs.readFileSync(agentsPath, 'utf8');
    const broken = original.replace('| Chain | Arbitrum One, chain id 42161 |', '| Chain | Arbitrum One, chain id 1 |');
    assert.notStrictEqual(broken, original, 'fixture must change the chain fact');
    fs.writeFileSync(agentsPath, broken);
    const red = run(tmp);
    assert.strictEqual(red.code, 1, `a wrong chain id must fail:\n${red.out}`);
    assert.match(red.out, /BROKEN R14: /, `the broken rule id must be listed:\n${red.out}`);
    fs.writeFileSync(agentsPath, original);
    assert.strictEqual(run(tmp).code, 0, 'restored copy must pass');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('conformance check fails on a lone broken rule even when everything else is intact', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-conformance-'));
  try {
    copyTree(ROOT, tmp);
    initGit(tmp);
    const testFile = path.join(tmp, 'ingest', 'chronos-console', 'test', 'vocabulary.test.cjs');
    const original = fs.readFileSync(testFile, 'utf8');
    fs.rmSync(testFile);
    const red = run(tmp);
    assert.strictEqual(red.code, 1, `a missing vocabulary test must fail:\n${red.out}`);
    assert.match(red.out, /BROKEN R52: /, `R52 must be listed:\n${red.out}`);
    fs.writeFileSync(testFile, original);
    assert.strictEqual(run(tmp).code, 0, 'restored copy must pass');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
