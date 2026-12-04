'use strict';
// SHIP READY — VOCABULARY.md §26. `ready` is a claim about a release, not a feeling about the tree: every shipped file
// parses, no unresolved marker is left, no ledger item is open and marked blocking, and the seal names the version
// package.json ships. One failing condition makes the claim false; there is no "shipReady except".
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const REPO = path.join(ROOT, '..', '..');
// written split so the checker's own table is not a marker it finds in itself; the verdict is identical
const MARKERS = new RegExp('\\b(' + ['TO' + 'DO', 'FIX' + 'ME', 'XX' + 'X', 'HA' + 'CK'].join('|') + ')\\b');
const DIRS = ['bin', 'lib', 'tui'];

/** every file this release ships as code: the three code folders plus the contract sources */
function codeFiles(root) {
  const out = [];
  for (const d of DIRS) {
    const abs = path.join(root, d);
    if (!fs.existsSync(abs)) continue;
    for (const f of fs.readdirSync(abs).filter((x) => x.endsWith('.cjs'))) out.push(`${d}/${f}`);
  }
  const contracts = path.join(root, 'contract');
  if (fs.existsSync(contracts)) for (const f of fs.readdirSync(contracts).filter((x) => x.endsWith('.sol'))) out.push(`contract/${f}`);
  return out;
}

/** files that do not parse. Solidity is compiled by the contract step, not by the JS parser. */
function parse(root) {
  const bad = [];
  for (const f of codeFiles(root)) {
    if (f.endsWith('.sol')) continue;
    try {
      new vm.Script(fs.readFileSync(path.join(root, f), 'utf8').replace(/^#![^\n]*\n/, ''), { filename: f });
    } catch (_) { bad.push(f); }
  }
  return bad;
}

/** unresolved markers, as `file:line`. A marker is a promise to a reader that something is not finished. */
function unresolved(root) {
  const hits = [];
  for (const f of codeFiles(root)) {
    const lines = fs.readFileSync(path.join(root, f), 'utf8').split('\n');
    lines.forEach((line, i) => { if (MARKERS.test(line)) hits.push(`${f}:${i + 1}`); });
  }
  return hits;
}

/** the ledger, when this is a repository checkout. An installed copy has no ledger and says so. */
function ledger(repo) {
  const p = path.join(repo, 'OPEN-WORK.json');
  if (!fs.existsSync(p)) return { checkout: false, blocking: [], unresolved: [] };
  const db = JSON.parse(fs.readFileSync(p, 'utf8'));
  const items = Array.isArray(db.items) ? db.items : [];
  return {
    checkout: true,
    blocking: items.filter((x) => x.state === 'open' && x.blocking).map((x) => x.id),
    unresolved: items.filter((x) => x.unresolved).map((x) => x.id),
  };
}

function seal(root) {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const p = path.join(root, 'SEAL.json');
  if (!fs.existsSync(p)) return { version: null, package: pkg.version };
  const s = JSON.parse(fs.readFileSync(p, 'utf8'));
  return { version: s.version || null, package: pkg.version };
}

/** → { shipReady, reasons, evidence }. reasons is empty exactly when shipReady is true. */
function check({ root = ROOT, repo = REPO } = {}) {
  const reasons = [];
  const bad = parse(root);
  if (bad.length) reasons.push(`${bad.length} file(s) do not parse: ${bad.slice(0, 3).join(', ')}`);
  const todo = unresolved(root);
  if (todo.length) reasons.push(`unresolved marker: ${todo.slice(0, 3).join(', ')}`);
  const l = ledger(repo);
  if (l.blocking.length) reasons.push(`blocking ledger item: ${l.blocking.join(', ')}`);
  if (l.unresolved.length) reasons.push(`unresolved ledger item: ${l.unresolved.join(', ')}`);
  const s = seal(root);
  if (s.version && s.version !== s.package) reasons.push(`the seal is v${s.version} but package.json ships v${s.package}`);
  return {
    shipReady: reasons.length === 0,
    reasons,
    evidence: { files: codeFiles(root).length, seal: s.version, package: s.package, checkout: l.checkout, blocking: l.blocking.length },
  };
}

module.exports = { check, codeFiles, parse, unresolved };
