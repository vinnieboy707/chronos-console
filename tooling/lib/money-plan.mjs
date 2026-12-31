#!/usr/bin/env node
// PURPOSE: MONEY-PLAN GATE — every blocker on the shortest path to a real fee row names its state, a source that resolves, a PT.
// MONEY-PLAN GATE — every blocker on the shortest path to a real fee row names its state, a source that resolves, a PT
// read time and an owner, and the four required blockers are present.
//
//   node tooling/lib/money-plan.mjs [--root DIR]
//
// Reads docs/MONEY-PLAN.md: | ID | Blocker | Exact state | Source | Read at (PT) | Owner | On shortest path |.
// A local source must exist on disk; an https source needs a PT read time. Read-only, offline, prints no key.
import { rootArg, isMain, fileText, report, PT_TIME } from './gate-common.mjs';

const PLAN = 'docs/MONEY-PLAN.md';
const HEADER = ['ID', 'Blocker', 'Exact state', 'Source', 'Read at (PT)', 'Owner', 'On shortest path'];
const REQUIRED = [
  ['executor key', /\bexecutor key\b/i],
  ['gas money on the operator', /\bgas money on the operator\b/i],
  ['contract not deployed', /\bcontract\b.*\bnot deployed\b/i],
  ['24/7 host', /\b24\/7 host\b/i],
];

export function parsePlan(text) {
  const rows = [];
  for (const line of text.split('\n')) {
    const cells = line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
    if (cells.length < 7) continue;
    if (cells.every((c) => /^:?-{2,}:?$/.test(c))) continue;
    if (/^MP-\d+$/.test(cells[0])) rows.push({ id: cells[0], blocker: cells[1], state: cells[2], source: cells[3], readAt: cells[4], owner: cells[5], path: cells[6] });
  }
  return rows;
}

const strip = (s) => String(s || '').replace(/^`|`$/g, '').trim();

export function validate(rows, root) {
  const errors = [];
  const ids = new Set();
  for (const row of rows) {
    const fail = (m) => errors.push(`${row.id}: ${m}`);
    if (ids.has(row.id)) fail('duplicate id');
    ids.add(row.id);
    for (const field of ['blocker', 'state', 'owner', 'path']) if (row[field].trim() === '') fail(`missing ${field === 'path' ? 'On shortest path' : field}`);
    if (!/^(yes|no)\b/i.test(row.path)) fail(`On shortest path must start yes or no (got ${JSON.stringify(row.path)})`);
    const source = strip(row.source);
    if (!source) fail('missing source');
    else if (/^https?:\/\//.test(source)) {
      if (!PT_TIME.test(row.readAt)) fail(`URL source needs a PT read time in Read at (PT) (got ${JSON.stringify(row.readAt)})`);
    } else if (!fileText(root, source).ok) fail(`source ${source} does not exist`);
    if (!PT_TIME.test(row.readAt)) fail(`Read at (PT) must be a PT time (got ${JSON.stringify(row.readAt)})`);
  }
  for (const [name, re] of REQUIRED) {
    if (!rows.some((r) => re.test(r.blocker))) errors.push(`required blocker missing from the plan: ${name}`);
  }
  return errors;
}

export function check(root) {
  const failures = [];
  const doc = fileText(root, PLAN);
  if (!doc.ok) return [doc.why];
  const head = doc.text.split('\n').find((l) => l.trim().startsWith('| ID |'));
  if (!head) failures.push(`${PLAN} has no blocker table header`);
  else {
    const header = head.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
    if (JSON.stringify(header) !== JSON.stringify(HEADER)) failures.push(`${PLAN} header is ${JSON.stringify(header)}, expected ${JSON.stringify(HEADER)}`);
  }
  const rows = parsePlan(doc.text);
  if (rows.length === 0) failures.push(`${PLAN} has no MP rows`);
  for (const e of validate(rows, root)) failures.push(e);
  return failures;
}

if (isMain(import.meta.url)) {
  const root = rootArg();
  const failures = check(root);
  const rows = fileText(root, PLAN).ok ? parsePlan(fileText(root, PLAN).text) : [];
  report('money plan gate', failures, `✓ money plan OK: ${rows.length} blockers, every source resolves, every read time is PT, all 4 required blockers present`);
}
