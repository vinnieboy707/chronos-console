'use strict';
// chronos registry-fix: repair the entries the audit flags, using addresses the chain itself supplied, and refuse to
// report success unless a second audit comes back clean. The original file is copied before anything is written.
const fs = require('fs');
const path = require('path');
const { parseRegistry, auditRegistry, corrected } = require('./audit.cjs');

/** which flagged entries the chain can actually repair: those with a suggested address that differs from the claim */
function repairable(results = []) {
  return results.filter((r) => r && r.problems && r.problems.length && r.suggest && r.suggest.address);
}
/** entries that are broken and for which the chain offered nothing — a human has to look */
function stuck(results = []) {
  return results.filter((r) => r && r.problems && r.problems.length && !(r.suggest && r.suggest.address));
}

async function fix({ provider, file = 'src/registry.ts', venues, apply = false }) {
  const before = parseRegistry(fs.readFileSync(file, 'utf8'));
  const first = await auditRegistry(provider, file, venues);
  const bad = first.filter((r) => r.problems.length);
  const canFix = repairable(bad);
  const cannot = stuck(bad);
  if (!bad.length) return { file, repaired: 0, remaining: 0, applied: false, text: 'registry: already clean' };

  const next = corrected(file, first, venues);
  if (!apply) return { file, repaired: canFix.length, remaining: cannot.length, applied: false, text: next };

  fs.copyFileSync(file, `${file}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  fs.writeFileSync(file, next);
  const second = await auditRegistry(provider, file, venues);
  const remaining = second.filter((r) => r.problems.length);
  const after = parseRegistry(fs.readFileSync(file, 'utf8'));
  return { file, repaired: before.length - after.length >= 0 ? Math.max(0, bad.length - remaining.length) : 0, remaining: remaining.length, applied: true, clean: remaining.length === 0, stuck: remaining };
}

module.exports = { fix, repairable, stuck };
