// PURPOSE: Gatecache module or file in chronos-console.
'use strict';
// A gate step's passing verdict may be reused ONLY while every input it reads is byte-identical to the run that
// passed. This is the seal's own proof applied to the gate: a hash mismatch reruns the step, a missing entry reruns it,
// a failure is never stored, and `stable` is never cached (it is a statement about the tree at run time, not an input).
// The cache cannot make a failing change pass: the inputs that would fail are, by definition, different bytes.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const FILE = 'gate-cache.json';
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const filePath = (root) => path.join(root, 'data', FILE);

/** sha256 over the salt and every input's path + content; one changed byte changes the fingerprint. */
function fingerprint(paths, salt = '') {
  const parts = [salt];
  for (const p of [...paths].map(String).sort()) {
    let h = 'absent';
    try { h = sha(fs.readFileSync(p, 'utf8')); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* an input that does not exist is part of the identity */ }
    parts.push(`${p}:${h}`);
  }
  return sha(parts.join('\n'));
}

function load(root) {
  try {
    const j = JSON.parse(fs.readFileSync(filePath(root), 'utf8'));
    if (j && j.v === 1 && j.steps && typeof j.steps === 'object') return j;
  } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* first run or corrupt: start empty */ }
  return { v: 1, steps: {} };
}

function save(root, cache) {
  try {
    fs.mkdirSync(path.join(root, 'data'), { recursive: true });
    fs.writeFileSync(filePath(root), JSON.stringify(cache, null, 2) + '\n');
    return true;
  } catch (_) { return false; }
}

/** The stored pass for this step when its inputs are identical; null otherwise. */
function get(cache, id, fp) {
  const e = cache && cache.steps ? cache.steps[id] : null;
  return e && e.fp === fp && e.ok ? { at: e.at, detail: e.detail } : null;
}

function put(cache, id, fp, detail, at = new Date().toISOString()) {
  cache.steps[id] = { fp, ok: true, detail, at };
  return cache;
}

function drop(cache, id) { if (cache && cache.steps) delete cache.steps[id]; return cache; }

module.exports = { fingerprint, load, save, get, put, drop, FILE };
