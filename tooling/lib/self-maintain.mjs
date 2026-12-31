#!/usr/bin/env node
// PURPOSE: SELF-MAINTAIN — the jobs that keep Chronos running each have a named home, their files exist and are not empty, and.
// SELF-MAINTAIN — the jobs that keep Chronos running each have a named home, their files exist and are not empty, and
// a document names the job; every gate script named in package.json exists.
//
//   node tooling/lib/self-maintain.mjs --check [--root DIR]   offline validation (exit 0 pass, 1 fail)
//   node tooling/lib/self-maintain.mjs --list                 list the job homes
//   node tooling/lib/self-maintain.mjs --run [--root DIR]     check, then write data/self-maintain.json and print it
//
// Nothing here sends, signs, moves money, reads a key or calls the network.
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { rootArg, isMain, fileText, report } from './gate-common.mjs';

const C = 'ingest/chronos-console';

export const JOBS = [
  {
    id: 'cloud-engine',
    title: 'the read-only cloud engine pass and its minute schedule',
    files: [`${C}/server/functions/cloud-engine/index.ts`, `${C}/server/functions/cloud-engine/engine.mjs`, `${C}/server/migrations/2026-12-27-cloud-engine.sql`, `${C}/tools/cloudloop-live.mjs`, `${C}/tools/cloudloop-setup.mjs`],
    docs: [`${C}/docs/OPERATIONS.md`],
    marker: 'cloud-engine',
  },
  {
    id: 'cloud-watch',
    title: 'the 5-minute cloud watchdog and its alert',
    files: [`${C}/server/migrations/2026-12-27-cloud-engine.sql`, `${C}/tools/cloudloop-live.mjs`],
    docs: [`${C}/docs/OPERATIONS.md`],
    marker: 'chronos-cloud-watch',
  },
  {
    id: 'command-center',
    title: 'the read-only command center page build',
    files: ['deploy/centerapp/build.mjs', `${C}/web/center/index.html`, 'site/index.html'],
    docs: ['README.md'],
    marker: 'Command center page',
  },
  {
    id: 'journal',
    title: 'the receipts journal, its lock and its import',
    files: [`${C}/lib/journal.cjs`, `${C}/test/journal.test.cjs`, `${C}/test/journallock.test.cjs`],
    docs: [`${C}/docs/OPERATIONS.md`],
    marker: 'receipts journal',
  },
  {
    id: 'gate-runner',
    title: 'the trigger table, the verify runner and the policy checker',
    files: ['tooling/triggers.mjs', 'tooling/verify.mjs', 'tooling/lib/policy-consistency.mjs'],
    docs: ['TOOLING.md'],
    marker: 'triggers',
  },
  {
    id: 'standards-gates',
    title: 'the seven keeper-parity gates and their tests',
    files: ['tooling/lib/stats-gate.mjs', 'tooling/lib/known-errors.mjs', 'tooling/lib/money-plan.mjs', 'tooling/lib/webhook-routing.mjs', 'tooling/lib/rate-budget.mjs', 'tooling/lib/proof-register.mjs', 'tooling/lib/self-maintain.mjs'],
    docs: ['TOOLING.md'],
    marker: 'keeper-parity gates',
  },
  {
    id: 'release',
    title: 'the seal, the build and the release gate',
    files: [`${C}/SEAL.json`, `${C}/lib/build.cjs`, `${C}/lib/releasegate.cjs`],
    docs: [`${C}/docs/RELEASING.md`],
    marker: 'seal',
  },
];

function gateScripts(root) {
  const pkg = fileText(root, 'package.json');
  if (!pkg.ok) return { errors: [pkg.why], list: [] };
  let scripts;
  try { scripts = JSON.parse(pkg.text).scripts || {}; }
  catch (e) { return { errors: [`package.json is not valid JSON: ${e.message}`], list: [] }; }
  const list = [];
  const errors = [];
  for (const [name, cmd] of Object.entries(scripts)) {
    if (!name.startsWith('gate:')) continue;
    const m = /^node\s+(\S+)/.exec(String(cmd));
    if (!m) { errors.push(`script ${name} is not a node <file> command: ${JSON.stringify(cmd)}`); continue; }
    list.push({ name, file: m[1] });
    const t = fileText(root, m[1]);
    if (!t.ok) errors.push(`script ${name} points at ${m[1]}: ${t.why}`);
  }
  return { errors, list };
}

export function check(root) {
  const failures = [];
  const jobs = [];
  for (const job of JOBS) {
    let ok = true;
    for (const rel of job.files) {
      const p = join(root, rel);
      if (!existsSync(p)) { failures.push(`${job.id}: missing file ${rel}`); ok = false; continue; }
      if (statSync(p).size === 0) { failures.push(`${job.id}: empty file ${rel}`); ok = false; }
    }
    let docOk = false;
    for (const doc of job.docs) {
      const t = fileText(root, doc);
      if (!t.ok) { failures.push(`${job.id}: missing doc ${doc}`); ok = false; continue; }
      if (t.text.includes(job.marker) || t.text.includes(job.id)) docOk = true;
    }
    if (!docOk) { failures.push(`${job.id}: no document names it (looked for "${job.marker}" or "${job.id}" in ${job.docs.join(', ')})`); ok = false; }
    jobs.push({ id: job.id, title: job.title, files: job.files.length, docs: job.docs, ok });
  }
  const gates = gateScripts(root);
  for (const e of gates.errors) failures.push(e);
  if (gates.list.length === 0) failures.push('package.json has no gate:* script');
  return { failures, jobs, gates: gates.list };
}

if (isMain(import.meta.url)) {
  const root = rootArg();
  const args = process.argv.slice(2);
  if (args.includes('--list')) {
    for (const job of JOBS) console.log(`${job.id.padEnd(16)} ${job.title} · ${job.files.length} file(s) · docs ${job.docs.join(', ')}`);
    process.exit(0);
  }
  const result = check(root);
  const ok = report('self-maintain', result.failures, `✓ self-maintain OK: ${result.jobs.length} job homes complete · ${result.gates.length} gate script(s) exist · every job has a doc home`);
  if (args.includes('--run')) {
    const out = join(root, 'ingest/chronos-console/data/self-maintain.json');
    mkdirSync(dirname(out), { recursive: true });
    const record = { at: new Date().toISOString(), ok, jobs: result.jobs, gates: result.gates, failures: result.failures };
    writeFileSync(out, JSON.stringify(record, null, 2) + '\n');
    console.log(`  wrote ${out}`);
  }
  if (!ok) process.exitCode = 1;
}
