#!/usr/bin/env node
// PURPOSE: OPEN WORK — the ledger that makes an interruption cost something.
// OPEN WORK — the ledger that makes an interruption cost something.
//
// The rule (POLICIES.md §18): work that is interrupted is not cancelled. It becomes an open item here, and it outranks
// new work on the next prompt: the new prompt is input to finishing the old item, never a replacement for it.
//
//   node tooling/openwork.mjs list
//   node tooling/openwork.mjs add  "<what was interrupted>" --next "<the exact next action>"
//   node tooling/openwork.mjs done <id> --proof "<the command output that shows it finished>"
//   node tooling/openwork.mjs check          # exits 1 on a violation; this is the enforcer
//
// A violation is any of:
//   · an item that is open with no `next` action (it cannot be resumed, so it will be lost)
//   · an item closed with no `proof` (closing without evidence is the same as deleting)
//   · an item open longer than STALE_HOURS with no progress note (interrupted, forgotten, still "in progress")
//
// The file is plain JSON so a human can read it and a test can assert on it. Nothing here holds a secret: titles and
// next actions only, never a value.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const LEDGER = path.join(ROOT, 'OPEN-WORK.json');
const STALE_HOURS = Number(process.env.OPENWORK_STALE_HOURS || 24);

const read = () => (fs.existsSync(LEDGER) ? JSON.parse(fs.readFileSync(LEDGER, 'utf8')) : { version: 1, items: [] });
const write = (db) => {
  db.items.sort((a, b) => String(a.state).localeCompare(String(b.state)) || String(a.opened).localeCompare(String(b.opened)));
  fs.writeFileSync(LEDGER, JSON.stringify(db, null, 2) + '\n');
};
const now = () => new Date().toISOString();
const id = (title) => title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'item';

function arg(flag) { const i = process.argv.indexOf(flag); return i > -1 ? process.argv[i + 1] : null; }

function check(db) {
  const bad = [];
  for (const it of db.items) {
    const age = (Date.now() - Date.parse(it.opened)) / 3600e3;
    if (it.state === 'open' && !it.next) bad.push(`${it.id}: open with no next action — it cannot be resumed`);
    // A blocker is a claim, and POLICIES.md §25 makes it a claim that has to be paid for: the route that was tried, or
    // the exact action only the owner can perform and why no program here can. "Blocked" with nothing behind it is how
    // work gets quietly dropped.
    if (it.state === 'open' && !String(it.route || '').trim()) bad.push(`${it.id}: open with no route — name the route taken, or the exact action only the owner can perform and why nothing here can (POLICIES.md §25)`);
    if (it.state === 'open' && it.blocking) bad.push(`${it.id}: open and marked blocking — shipReady is false until it is closed (VOCABULARY.md §26)`);
    if (it.unresolved) bad.push(`${it.id}: marked unresolved — shipReady is false while it is unresolved`);
    if (it.state === 'done' && !it.proof) bad.push(`${it.id}: closed without proof — closing is not finishing`);
    if (it.state === 'open' && age > STALE_HOURS && !(it.progress || []).length) bad.push(`${it.id}: open ${age.toFixed(1)}h with no progress note — stale`);
  }
  return bad;
}

const cmd = process.argv[2] || 'list';
const db = read();

if (cmd === 'add') {
  const title = process.argv[3];
  if (!title || title.startsWith('--')) { console.error('usage: add "<what was interrupted>" --next "<next action>"'); process.exit(2); }
  const next = arg('--next');
  if (!next) { console.error('refused: an interrupted item needs --next, or it is already lost'); process.exit(2); }
  const route = String(arg('--route') || '').trim();
  if (!route) { console.error('refused: an interrupted item needs --route — what was tried, or the exact owner action and why nothing here can (POLICIES.md §25)'); process.exit(2); }
  const it = { id: id(title), title, state: 'open', opened: now(), next, route, progress: [] };
  db.items = db.items.filter((x) => x.id !== it.id).concat(it);
  write(db);
  console.log(`open · ${it.id} · ${title}`);
  console.log(`  next: ${next}`);
  console.log(`  route: ${route}`);
} else if (cmd === 'done') {
  const key = process.argv[3];
  const it = db.items.find((x) => x.id === key);
  if (!it) { console.error(`no such item: ${key}`); process.exit(2); }
  const proof = arg('--proof');
  if (!proof) { console.error('refused: finishing needs --proof (the command output that shows it)'); process.exit(2); }
  it.state = 'done'; it.closed = now(); it.proof = proof;
  write(db);
  console.log(`done · ${it.id}\n  proof: ${proof}`);
} else if (cmd === 'progress') {
  const key = process.argv[3];
  const it = db.items.find((x) => x.id === key);
  if (!it) { console.error(`no such item: ${key}`); process.exit(2); }
  const note = arg('--note');
  if (!note) { console.error('refused: a progress note is required'); process.exit(2); }
  it.progress = (it.progress || []).concat({ at: now(), note });
  it.next = arg('--next') || it.next;
  write(db);
  console.log(`progress · ${it.id}: ${note}`);
} else if (cmd === 'check') {
  const bad = check(db);
  const open = db.items.filter((x) => x.state === 'open');
  if (bad.length) { console.error('OPEN WORK — violations:'); for (const b of bad) console.error('  ✗ ' + b); console.error(`\n${open.length} open item(s) outrank the next prompt (POLICIES.md §18).`); process.exit(1); }
  console.log(`✓ open work: ${open.length} open, ${db.items.length - open.length} closed, nothing stale`);
} else {
  const open = db.items.filter((x) => x.state === 'open');
  if (!open.length) { console.log('no open work'); }
  else for (const it of open) console.log(`open · ${it.id}\n  ${it.title}\n  next: ${it.next}`);
  const bad = check(db);
  if (bad.length) { console.error(`\n${bad.length} violation(s): run  node tooling/openwork.mjs check`); process.exit(1); }
}
