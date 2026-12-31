#!/usr/bin/env node
// PURPOSE: TRIGGERS — every check has a moment, and this file is the moment table.
// TRIGGERS — every check has a moment, and this file is the moment table.
//
// A test that exists but has no trigger is a test that never runs. Each event below names the checks that must pass
// before the event is allowed to happen, in order, blocking: the first failure stops the event and prints the fix.
//
//   node tooling/triggers.mjs list                 # the table: moment → checks
//   node tooling/triggers.mjs run prompt            # what fires the moment a prompt is accepted
//   node tooling/triggers.mjs run commit            # what fires before every commit
//   node tooling/triggers.mjs run push --dry-run    # show what would run, run nothing
//   node tooling/triggers.mjs escalate --files 9 --parts 3   # should this be split? (honeycomb rule)
//
// Parameters (env, all optional):
//   CHRONOS_VOCAB_STRICT   on|off   default on   — off is for diagnosis only and is reported as a violation
//   OPENWORK_STALE_HOURS   number   default 24   — an open item with no progress note after this is stale
//   HONEYCOMB_MIN_FILES    number   default 6    — a change-set touching more files than this must be split
//   HONEYCOMB_MIN_PARTS    number   default 2    — two or more independent parts always means split
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONSOLE = path.join(REPO, 'ingest', 'chronos-console');
const node = process.execPath;
const sh = (cmd, args, cwd = REPO) => [cmd, args, cwd];

// The checks, by name. One implementation each: a trigger never re-implements a check, it names the command.
const CHECKS = {
  openwork: sh(node, [path.join(REPO, 'tooling', 'openwork.mjs'), 'check']),
  ledger: sh(node, [path.join(REPO, 'tooling', 'openwork.mjs'), 'list']),
  plan: sh(node, [path.join(REPO, 'tooling', 'plan.mjs'), 'check']),
  audit: sh(node, [path.join(REPO, 'tooling', 'audit.mjs'), '--strict']),
  // The policy file and the code have to agree; until 2026-12-05 this checker existed and nothing ran it, so four
  // false conflicts sat in it unread. It is a claim made by every commit, so it belongs to the commit moment.
  policy: sh(node, [path.join(REPO, 'tooling', 'lib', 'policy-consistency.mjs')]),
  // Every tracked file has a tier, and the map says so or the commit stops (POLICIES.md §22).
  tiers: sh(node, [path.join(REPO, 'tooling', 'lib', 'tiers.mjs')]),
  verify: sh(node, ['bin/chronos.cjs', 'verify'], CONSOLE),
  docs: sh(node, ['bin/chronos.cjs', 'docs', '--check'], CONSOLE),
  vocab: sh(node, ['--test', 'test/vocabulary.test.cjs'], CONSOLE),
  syntax: sh(node, ['-e', "const S=require('./lib/syntax.cjs');const b=[...S.js(),...S.shell()];for(const f of b)console.log(f);process.exit(b.length?1:0)"], CONSOLE),
  test: sh(node, ['bin/chronos.cjs', 'test'], CONSOLE),
  'gate-fresh': sh(node, ['bin/chronos.cjs', 'release-check', '--fresh'], CONSOLE),
  // There is no `chronos contract --probe`: the probe is the local-EVM test (test/contractv3.test.cjs) and the
  // artifact-versus-source comparison is `chronos provenance`. Naming a command that does not exist made this step
  // exit 2 for every deploy, so the moment had a gate that could never pass (found 2026-12-04 before the V3 deploy).
  contract: sh(node, ['bin/chronos.cjs', 'provenance'], CONSOLE),
  rehearse: sh(node, ['bin/chronos.cjs', 'rehearse'], CONSOLE),
  // Chenzo's standing rule: every policy and rule needs a test. A rule this repo carries with no test in
  // docs/skills/rule-tests.json is a defect, so the map is checked at the same moment as the words and the docs.
  'rule-tests': sh(node, [path.join(REPO, 'scripts', 'check-rule-tests.mjs')]),
  // The shared handoff (AGENTS.md section 0): the ledger's claims, every handoff entry and the hooks are well-formed.
  // The hooks themselves fire inside git; this is the same check for a moment run by hand or on a runner.
  handoff: sh(node, [path.join(REPO, '.agents', 'handoff.mjs'), 'check']),
  // The keeper-parity gates: each has a test (tooling/test/standards-gates.test.cjs) that breaks its guarded thing.
  stats: sh(node, [path.join(REPO, 'tooling', 'lib', 'stats-gate.mjs')]),
  'known-errors': sh(node, [path.join(REPO, 'tooling', 'lib', 'known-errors.mjs')]),
  'money-plan': sh(node, [path.join(REPO, 'tooling', 'lib', 'money-plan.mjs')]),
  'webhook-routing': sh(node, [path.join(REPO, 'tooling', 'lib', 'webhook-routing.mjs')]),
  'rate-budget': sh(node, [path.join(REPO, 'tooling', 'lib', 'rate-budget.mjs')]),
  'proof-register': sh(node, [path.join(REPO, 'tooling', 'lib', 'proof-register.mjs')]),
  'self-maintain': sh(node, [path.join(REPO, 'tooling', 'lib', 'self-maintain.mjs'), '--check']),
};

// The moment table. `blocking` must all pass; `note` says why the moment needs them.
const TRIGGERS = {
  prompt: {
    when: 'the moment a prompt is accepted, before any new work',
    blocking: ['ledger', 'plan', 'openwork', 'vocab', 'docs'],
    note: 'open work outranks new work (POLICIES.md §18); a word that already drifted is cheaper to fix before editing',
  },
  'first-edit': {
    when: 'before the first edit of a change-set',
    blocking: [],
    note: 'chronos unlock first (sealed code is read-only); syntax after the last edit',
  },
  'last-edit': {
    when: 'after the last edit, before sealing',
    blocking: ['syntax', 'vocab', 'docs', 'rule-tests'],
    note: 'a file that does not parse must never be sealed',
  },
  seal: {
    when: 'before chronos seal --yes',
    blocking: ['syntax', 'vocab', 'docs', 'test'],
    note: 'sealing locks the tree; the suite is the last thing that can still be changed',
  },
  commit: {
    when: 'before every commit',
    blocking: ['vocab', 'docs', 'rule-tests', 'openwork', 'audit', 'policy', 'tiers', 'handoff', 'stats', 'known-errors', 'money-plan', 'webhook-routing', 'rate-budget', 'proof-register', 'self-maintain'],
    note: 'a commit is a claim; these are the claim being true: the words, the docs, the ledger, no orphaned test or trigger, the policy file agreeing with the code, every tracked file having a tier, the shared handoff well-formed, and the seven keeper-parity gates (stored stats and version claims, known errors, money plan, webhook routing, rate budget, proof register, self-maintain) passing',
  },
  push: {
    when: 'before every push',
    blocking: ['gate-fresh'],
    note: 'the gate includes the suite, vocabulary and the ledger; nothing is pushed ungated',
  },
  publish: {
    when: 'before every publish (a device can install it)',
    blocking: ['gate-fresh', 'rehearse'],
    note: 'publishing is the only step that reaches other people',
  },
  deploy: {
    when: 'before any on-chain action (contract, allowlist, payout)',
    blocking: ['gate-fresh', 'contract'],
    note: 'chain actions are irreversible; the shipped artifact must be a clean build of its own source and the owner types YES',
  },
  merge: {
    when: 'on every merge',
    blocking: ['syntax', 'vocab', 'docs', 'test'],
    note: 'both sides regenerate the same documents; the code decides the words',
  },
  update: {
    when: 'on every device update, after extraction',
    blocking: ['verify'],
    note: 'an archive that does not match its seal is not installable',
  },
};

const arg = (flag) => { const i = process.argv.indexOf(flag); return i > -1 ? process.argv[i + 1] : null; };

function runOne(name) {
  const c = CHECKS[name];
  if (!c) return { name, ok: false, ms: 0, detail: `no such check (known: ${Object.keys(CHECKS).join(', ')})` };
  const t0 = Date.now();
  const r = spawnSync(c[0], c[1], { cwd: c[2], encoding: 'utf8', stdio: 'pipe' });
  const ms = Date.now() - t0;
  const out = ((r.stdout || '') + (r.stderr || '')).trim();
  return { name, ok: r.status === 0, ms, detail: out.split('\n').filter(Boolean).slice(-2).join(' · ') };
}

const cmd = process.argv[2] || 'list';

if (cmd === 'list' || cmd === 'table') {
  console.log('TRIGGERS — the moment a check fires (POLICIES.md §19)\n');
  for (const [event, t] of Object.entries(TRIGGERS)) {
    console.log(`${event.padEnd(11)} ${t.when}`);
    console.log(`${' '.repeat(11)} runs: ${t.blocking.length ? t.blocking.join(' → ') : 'nothing (a reminder only)'}`);
    console.log(`${' '.repeat(11)} why:  ${t.note}\n`);
  }
  const strict = String(process.env.CHRONOS_VOCAB_STRICT || 'on').toLowerCase();
  console.log(`vocab strict: ${strict}${strict === 'on' ? '' : '  ← a violation: vocabulary is only advisory while this is off'}`);
  console.log(`honeycomb: split at >${process.env.HONEYCOMB_MIN_FILES || 6} files or ≥${process.env.HONEYCOMB_MIN_PARTS || 2} independent parts`);
} else if (cmd === 'run') {
  const event = process.argv[3];
  const t = TRIGGERS[event];
  if (!t) { console.error(`no such trigger: ${event} (known: ${Object.keys(TRIGGERS).join(', ')})`); process.exit(2); }
  const dry = process.argv.includes('--dry-run');
  console.log(`◆ trigger: ${event} — ${t.when}`);
  if (dry) { console.log(`  would run: ${t.blocking.join(' → ') || 'nothing'}`); process.exit(0); }
  if (String(process.env.CHRONOS_VOCAB_STRICT || 'on').toLowerCase() !== 'on') {
    console.error('✗ CHRONOS_VOCAB_STRICT is off: vocabulary is not enforced, so this trigger refuses to report success'); process.exit(1);
  }
  let failed = null; const done = [];
  for (const name of t.blocking) {
    process.stdout.write(`  ${name.padEnd(11)} `);
    const r = runOne(name);
    console.log(`${r.ok ? '✓' : '✗'} ${(r.ms / 1000).toFixed(1)}s · ${r.detail}`);
    if (!r.ok) { failed = r; break; }
    done.push(name);
  }
  if (failed) { console.error(`\n✗ ${event} blocked at ${failed.name}. Fix that, then run this trigger again.`); process.exit(1); }
  console.log(`\n✓ ${event}: ${done.length ? done.join(' → ') + ' passed' : 'nothing to run'}`);
} else if (cmd === 'escalate') {
  const files = Number(arg('--files') || 0);
  const parts = Number(arg('--parts') || 1);
  const minFiles = Number(process.env.HONEYCOMB_MIN_FILES || 6);
  const minParts = Number(process.env.HONEYCOMB_MIN_PARTS || 2);
  const split = files > minFiles || parts >= minParts;
  console.log(`files ${files} (split above ${minFiles}) · independent parts ${parts} (split at ${minParts})`);
  if (!split) { console.log('→ one agent: this is a single-threaded change-set'); process.exit(0); }
  console.log(`→ honeycomb: split into ${Math.min(Math.max(parts, 2), 6)} cells, one per independent part,`);
  console.log('  no two cells on the same file, each reporting before the next phase (POLICIES.md §19.3).');
  process.exit(0);
} else {
  console.error(`unknown command: ${cmd} (list | run <event> | escalate)`);
  process.exit(2);
}
