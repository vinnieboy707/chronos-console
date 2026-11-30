'use strict';
// chronos registry-fix: repair the entries the audit flags, using addresses the chain itself supplied, and refuse to
// report success unless a second audit comes back clean. The original file is copied before anything is written.
const fs = require('fs');
const path = require('path');
const { parseRegistry, auditRegistry, corrected, sameVenue } = require('./audit.cjs');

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

  const addressPass = corrected(file, first, venues);
  const relabelled = relabel(addressPass.text, bad, venues);
  const next = relabelled.text;
  if (!apply) return { file, repaired: canFix.length, relabelled: relabelled.changed, remaining: cannot.length, applied: false, text: next, changes: relabelled.changes };

  fs.copyFileSync(file, `${file}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  fs.writeFileSync(file, next);
  const second = await auditRegistry(provider, file, venues);
  const remaining = second.filter((r) => r.problems.length);
  const after = parseRegistry(fs.readFileSync(file, 'utf8'));
  return { file, repaired: Math.max(0, bad.length - remaining.length), relabelled: relabelled.changed, remaining: remaining.length, applied: true, clean: remaining.length === 0, stuck: remaining, changes: relabelled.changes };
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
    const lines = out.split(
);
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].toLowerCase().includes(String(r.claim.address).toLowerCase()) && lines[i].includes(String(r.claim.exchange))) {
        lines[i] = lines[i].replace(String(r.claim.exchange), label); changes.push({ from: r.claim.exchange, to: label, at: i + 1 }); break;
      }
    }
    out = lines.join(
);
  }
  return { text: out, changed: changes.length, changes };
}

module.exports = { fix, repairable, stuck, labelFor, relabel };
