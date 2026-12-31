#!/usr/bin/env node
// PURPOSE: PLAN — every prompt starts with a time-boxed plan, and the plan is ordered by dependency first, then longest first.
// PLAN — every prompt starts with a time-boxed plan, and the plan is ordered by dependency first, then longest first.
//
// The rule (POLICIES.md §21): a task is worked only after the tasks it depends on, and among the tasks that are ready
// the longest one starts first. The shortest work finishes last, so the tail of a change-set is small edits, not a
// half-finished rewrite. No task is planned twice: an open item already in the ledger is the only place it appears.
//
//   node tooling/plan.mjs list            # the order to work in, with minutes and the running total
//   node tooling/plan.mjs next            # the one task to start (id only, for scripting)
//   node tooling/plan.mjs check           # exits 1 if the plan cannot be ordered honestly
//   node tooling/plan.mjs list --json     # the same plan, machine-readable
//
// A violation is any of:
//   · an open item with no `estimateMin` (a task without a time cannot be ordered)
//   · an `estimateMin` that is not a positive whole number of minutes
//   · a `dependsOn` naming an item that does not exist
//   · a dependency cycle (no honest first task)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const flag = (f) => { const i = process.argv.indexOf(f); return i > -1 ? process.argv[i + 1] : null; };
const LEDGER = flag('--ledger') || path.join(REPO, 'OPEN-WORK.json');

const read = () => JSON.parse(fs.readFileSync(LEDGER, 'utf8'));
const mins = (n) => {
  const h = Math.floor(n / 60), m = n % 60;
  return h ? `${h}h${m ? ` ${m}m` : ''}` : `${m}m`;
};

/** order the open items: dependencies before dependents, longest estimate first among those ready */
export function order(db) {
  const items = (db.items || []).filter((x) => x.state === 'open');
  const byId = new Map(items.map((x) => [x.id, x]));
  const deps = new Map(items.map((x) => [x.id, (x.dependsOn || []).filter((d) => byId.has(d))]));
  const done = new Set();
  const out = [];
  while (out.length < items.length) {
    const ready = items.filter((x) => !done.has(x.id) && deps.get(x.id).every((d) => done.has(d)));
    if (!ready.length) throw new Error('dependency cycle among: ' + items.filter((x) => !done.has(x.id)).map((x) => x.id).join(', '));
    ready.sort((a, b) => (b.estimateMin || 0) - (a.estimateMin || 0) || String(a.opened).localeCompare(String(b.opened)) || a.id.localeCompare(b.id));
    const pick = ready[0];
    out.push(pick);
    done.add(pick.id);
  }
  return out;
}

/** → { ok, violations[] }. The plan is honest or it is refused; there is no "roughly ordered". */
export function check(db) {
  const items = (db.items || []).filter((x) => x.state === 'open');
  const known = new Set((db.items || []).map((x) => x.id));
  const bad = [];
  for (const x of items) {
    if (!Number.isInteger(x.estimateMin) || x.estimateMin < 1) bad.push(`${x.id}: open with no whole-minute estimate (estimateMin)`);
    for (const d of x.dependsOn || []) if (!known.has(d)) bad.push(`${x.id}: dependsOn ${d}, which is not in the ledger`);
  }
  try { order(db); } catch (e) { bad.push(e.message); }
  return { ok: bad.length === 0, violations: bad };
}

const cmd = process.argv[2] || 'list';
const db = read();

if (cmd === 'check') {
  const r = check(db);
  if (!r.ok) {
    console.error('PLAN — cannot be ordered:');
    for (const v of r.violations) console.error('  ✗ ' + v);
    console.error('\nEvery open item needs an estimateMin and a dependency list that exists (POLICIES.md §21).');
    process.exit(1);
  }
  const open = (db.items || []).filter((x) => x.state === 'open');
  console.log(`✓ plan: ${open.length} open, ${mins(open.reduce((s, x) => s + x.estimateMin, 0))} of estimated work, order is dependency-then-longest`);
} else if (cmd === 'next') {
  const list = order(db);
  if (!list.length) console.log('no open work');
  else console.log(list[0].id);
} else {
  const list = order(db);
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(list.map((x, i) => ({ order: i + 1, id: x.id, estimateMin: x.estimateMin, dependsOn: x.dependsOn || [], next: x.next })), null, 2));
  } else if (!list.length) {
    console.log('no open work');
  } else {
    const total = list.reduce((s, x) => s + x.estimateMin, 0);
    console.log(`PLAN — dependencies first, then longest first. ${list.length} open, ${mins(total)} total.\n`);
    for (const [i, x] of list.entries()) {
      const dep = (x.dependsOn || []).length ? ` after ${x.dependsOn.join(', ')}` : '';
      console.log(`${String(i + 1).padStart(2)}. ${x.id}  ${mins(x.estimateMin)}${dep}`);
      console.log(`    ${String(x.next || '(no next action)').slice(0, 160)}`);
    }
    console.log(`\nThe shortest tasks are last: ${list.slice(-2).map((x) => `${x.id} (${mins(x.estimateMin)})`).join(', ')}.`);
  }
}
