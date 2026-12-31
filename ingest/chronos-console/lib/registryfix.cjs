// PURPOSE: Registryfix module or file in chronos-console.
'use strict';
// chronos registry-fix: repair the entries the audit flags, using addresses the chain itself supplied, and refuse to
// report success unless a second audit comes back clean. The original file is copied before anything is written.
// deps.audit lets a test drive the whole backup/re-audit path with an independent oracle instead of a chain.
const fs = require('fs');
const _path = require('path');
const { parseRegistry: _parseRegistry, auditRegistry, corrected, sameVenue } = require('./audit.cjs');

/** which flagged entries the chain can actually repair: those with a suggested address that differs from the claim */
function repairable(results = []) {
  return results.filter((r) => r && r.problems && r.problems.length && r.suggest && r.suggest.address);
}
/** entries that are broken and for which the chain offered nothing — a human has to look */
function stuck(results = []) {
  return results.filter((r) => r && r.problems && r.problems.length && !(r.suggest && r.suggest.address));
}

/** the venue whose factory the pool itself reports — proven, not inferred from the label */
function labelFor(factory, venues = []) {
  const f = String(factory || '').toLowerCase();
  const v = venues.find((x) => x && x.factory && String(x.factory).toLowerCase() === f);
  return v ? v.id : null;
}

/** rewrite the exchange literal on the line that carries a mislabelled pool, to the venue its factory proves */
function relabel(src, bad, venues = [], same = sameVenue) {
  let out = src; const changes = [];
  for (const r of bad) {
    const onchain = r.onchain || {};
    const label = labelFor(onchain.factory, venues);
    if (!label || !r.claim || !r.claim.address || !r.claim.exchange) continue;
    if (same(r.claim.exchange, label, onchain.kind)) continue;
    const lines = out.split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].toLowerCase().includes(String(r.claim.address).toLowerCase()) && lines[i].includes(String(r.claim.exchange))) {
        lines[i] = lines[i].replace(String(r.claim.exchange), label); changes.push({ from: r.claim.exchange, to: label, at: i + 1 }); break;
      }
    }
    out = lines.join('\n');
  }
  return { text: out, changed: changes.length, changes };
}

/** the process code the command must exit with: 2 nothing written, 0 clean, 1 written but still broken */
function exitCode(result = {}) {
  if (result.missing) return 2;
  if (!result.applied) return 0;
  return result.clean ? 0 : 1;
}

async function fix({ provider, file = 'src/registry.ts', venues, apply = false, deps = {} }) {
  if (!fs.existsSync(file)) return { file, missing: true, applied: false, clean: false, repaired: 0, relabelled: 0, remaining: 0, text: 'no registry' };
  const audit = deps.audit || auditRegistry;
  const src = fs.readFileSync(file, 'utf8');
  const first = await audit(provider, file, venues);
  const bad = first.filter((r) => r.problems && r.problems.length);
  if (!bad.length) return { file, repaired: 0, relabelled: 0, remaining: 0, applied: false, clean: true, text: 'registry: already clean' };

  // labels first (the lines still carry the old addresses), then the address pass
  const relabelled = relabel(src, bad, venues);
  const addressPass = corrected(relabelled.text, first);
  const next = addressPass.text;

  if (!apply) {
    return { file, repaired: repairable(bad).length, relabelled: relabelled.changed, remaining: stuck(bad).length, applied: false, clean: false, text: next, changes: relabelled.changes };
  }

  const backup = `${file}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  fs.copyFileSync(file, backup);
  fs.writeFileSync(file, next);

  const second = await audit(provider, file, venues);
  const remaining = second.filter((r) => r.problems && r.problems.length);
  return { file, backup, repaired: Math.max(0, bad.length - remaining.length), relabelled: relabelled.changed, remaining: remaining.length, applied: true, clean: remaining.length === 0, stuck: remaining, changes: relabelled.changes, text: next };
}

module.exports = { fix, repairable, stuck, labelFor, relabel, exitCode };
