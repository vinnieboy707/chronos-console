#!/usr/bin/env node
// PURPOSE: Operator script that runs check all for chronos-console.
// check-all.mjs — one command that runs every check for this repository and exits non-zero on any failure.
// Order: policy/vocabulary consistency, open-work ledger, rule-test map, conformance check (AGENTS.md rules),
// the new tooling tests, then the repo's own gate (lint, typecheck, strict, standards, full console suite).
import { spawnSync } from 'node:child_process';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const STEPS = [
  ['policy consistency', ['tooling/lib/policy-consistency.mjs']],
  ['open work ledger', ['tooling/openwork.mjs', 'check']],
  ['rule-test map', ['scripts/check-rule-tests.mjs']],
  ['conformance check', ['scripts/conformance-check.mjs']],
  ['tooling coverage tests', ['--test', 'tooling/test/conformance.test.cjs', 'tooling/test/tooling-coverage.test.cjs']],
  ['repo verify gate', ['tooling/verify.mjs', 'verify']],
];

let failed = 0;
for (const [label, args] of STEPS) {
  process.stdout.write(`\n[check:all] ${label}: node ${args.join(' ')}\n`);
  const r = spawnSync(process.execPath, args, { cwd: ROOT, stdio: 'inherit', env: process.env });
  const code = r.status === null ? 1 : r.status;
  if (code !== 0) {
    console.error(`\n[check:all] ${label} FAILED (exit ${code}); stopping.`);
    failed = code || 1;
    break;
  }
  console.log(`[check:all] ${label} PASS (exit 0)`);
}
if (failed !== 0) {
  process.exit(failed);
}
console.log('\n[check:all] ALL CHECKS PASS');
