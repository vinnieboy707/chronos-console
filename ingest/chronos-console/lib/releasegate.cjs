'use strict';
// Release gate: every check must pass before packaging. Small, real, verbatim.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const LIVE = require('./live.cjs');
const STRICT = require('./strict.cjs');
const CHECKS = [
  { name: 'doctor', run },
  { name: 'eth', run },
  { name: 'deploy-plan', run },
  { name: 'keys', run },
  { name: 'seal', run },
  { name: 'tests', run },
  { name: 'docs', run },
  { name: 'limits', run },
  { name: 'profit-note', run },
  { name: 'sign-scan', run },
];
function sh(cmd, args, opts = {}) {
  return execFileSync(cmd, args, { encoding: 'utf8', cwd: ROOT, ...opts }).trim();
}
function run(name, log) {
  if (name === 'tests') {
    const out = sh(process.execPath, ['bin/chronos.cjs', 'test']);
    const m = out.match(/(\d+)\s+pass/);
    if (!m) throw new Error('no passing tests detected');
    return `${m[1]} tests pass`;
  }
  if (name === 'seal') {
    const I = require('./integrity.cjs');
    const v = I.verify();
    if (!v.ok) throw new Error(v.reason || 'seal mismatch');
    return `${v.count} files sealed`;
  }
  if (name === 'docs') {
    const D = require('./docs.cjs');
    const pending = D.check();
    if (pending.length) throw new Error(`docs stale: ${pending.join(', ')}`);
    return 'docs current';
  }
  if (name === 'doctor' || name === 'eth' || name === 'deploy-plan' || name === 'keys' || name === 'limits') {
    sh(process.execPath, ['bin/chronos.cjs', name === 'doctor' ? 'doctor' : name]);
    return `${name} OK`;
  }
  if (name === 'profit-note') {
    const rel = process.env.CHRONOS_RELEASE_NOTES || '';
    if (!/profit/i.test(rel)) throw new Error('release notes must state the profit path');
    return 'profit note present';
  }
  if (name === 'sign-scan') {
    const hit = STRICT.findRawKeys(process.env).filter((k) => /WALLET_PRIVATE_KEY|MNEMONIC|SEED_PHRASE|^SEED$/.test(k));
    if (hit.length) throw new Error(`raw signing key in env: ${hit.join(', ')}`);
    return 'no raw signing keys';
  }
  throw new Error(`unknown gate check: ${name}`);
}
function check({ log = () => {}, only = null } = {}) {
  const list = only ? CHECKS.filter((c) => only.includes(c.name)) : CHECKS;
  const results = [];
  let ok = true;
  for (const c of list) {
    try { const detail = run(c.name, log); results.push({ name: c.name, ok: true, detail }); log(`PASS ${c.name}: ${detail}`); }
    catch (e) { ok = false; results.push({ name: c.name, ok: false, detail: e.message }); log(`FAIL ${c.name}: ${e.message}`); }
  }
  return { ok, results };
}
module.exports = { check, CHECKS: CHECKS.map((c) => c.name) };
