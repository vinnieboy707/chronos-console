#!/usr/bin/env node
// PURPOSE: STATS GATE — the stored figures keep their four fields and match the tree, and every version claim matches package.json.
// STATS GATE — the stored figures keep their four fields and match the tree, and every version claim matches package.json.
//
//   node tooling/lib/stats-gate.mjs [--root DIR]
//
// Baseline: tooling/lib/stats-baseline.json. Each figure has a value plus non-empty n, window, source and bound, and the
// value must equal what the tree computes now. The counts in README.md's GENERATED:counts block must equal the tree.
// The version in ingest/chronos-console/package.json must match every GENERATED:version block in the console docs,
// the root README, site/index.html and the POLICIES.md title. Read-only, offline, prints no key.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { rootArg, isMain, fileText, report } from './gate-common.mjs';

const CONSOLE = 'ingest/chronos-console';

export function compute(root) {
  const out = { errors: [] };
  const manifest = fileText(root, `${CONSOLE}/test/manifest.cjs`);
  if (!manifest.ok) { out.errors.push(manifest.why); return out; }
  const files = [...manifest.text.matchAll(/'([^']+\.test\.cjs)'/g)].map((m) => m[1]);
  let tests = 0;
  for (const f of files) {
    const t = fileText(root, `${CONSOLE}/${f}`);
    if (!t.ok) { out.errors.push(t.why); continue; }
    tests += (t.text.match(/^(?:test|t)\(/gm) || []).length;
  }
  const mutate = fileText(root, `${CONSOLE}/test/mutate.cjs`);
  const mutants = mutate.ok ? (mutate.text.match(/^ \[/gm) || []).length : 0;
  if (!mutate.ok) out.errors.push(mutate.why);
  const seal = fileText(root, `${CONSOLE}/SEAL.json`);
  let sealed = 0;
  if (seal.ok) {
    try { sealed = Object.keys(JSON.parse(seal.text).files || {}).length; }
    catch (e) { out.errors.push(`SEAL.json is not valid JSON: ${e.message}`); }
  } else out.errors.push(seal.why);
  out.values = { test_files: files.length, declared_tests: tests, planted_bugs: mutants, sealed_code_files: sealed };
  return out;
}

export function check(root) {
  const failures = [];
  const fail = (m) => failures.push(m);

  // 1. stored figures: value + n + window + source + bound, value matches the tree
  const base = fileText(root, 'tooling/lib/stats-baseline.json');
  if (!base.ok) { fail(base.why); return failures; }
  let baseline;
  try { baseline = JSON.parse(base.text); }
  catch (e) { fail(`tooling/lib/stats-baseline.json is not valid JSON: ${e.message}`); return failures; }
  const computed = compute(root);
  for (const e of computed.errors) fail(e);
  if (!computed.values) return failures;
  const figures = (baseline && baseline.figures) || {};
  for (const [id, value] of Object.entries(computed.values)) {
    const fig = figures[id];
    if (!fig || typeof fig !== 'object') { fail(`stored figure ${id} is missing from the baseline`); continue; }
    for (const field of ['window', 'source', 'bound']) {
      if (typeof fig[field] !== 'string' || fig[field].trim() === '') fail(`figure ${id} has no ${field}`);
    }
    if (!Number.isInteger(fig.n) || fig.n <= 0) fail(`figure ${id} has no positive integer n (got ${JSON.stringify(fig.n)})`);
    if (typeof fig.source === 'string' && fig.source.trim() !== '') {
      const src = fig.source.split('#')[0];
      if (!fileText(root, src).ok) fail(`figure ${id} source ${src} does not exist`);
    }
    if (fig.value !== value) fail(`figure ${id} stores ${JSON.stringify(fig.value)} but the tree has ${value}`);
  }

  // 2. README GENERATED:counts block agrees with the tree
  const readme = fileText(root, 'README.md');
  if (!readme.ok) fail(readme.why);
  else {
    const block = readme.text.match(/<!-- GENERATED:counts -->([\s\S]*?)<!-- \/GENERATED:counts -->/);
    if (!block) fail('README.md has no GENERATED:counts block');
    else {
      const row = (name) => {
        const line = block[1].split('\n').find((l) => l.startsWith(`| ${name} |`));
        if (!line) return null;
        return line.split('|')[2].trim();
      };
      const v = computed.values;
      const testsRow = row('Tests');
      if (testsRow !== `${v.declared_tests} in ${v.test_files} files`) fail(`README counts Tests says ${JSON.stringify(testsRow)}, tree has ${v.declared_tests} in ${v.test_files} files`);
      const bugsRow = row('Planted bugs');
      if (bugsRow !== String(v.planted_bugs)) fail(`README counts Planted bugs says ${JSON.stringify(bugsRow)}, tree has ${v.planted_bugs}`);
      const sealRow = row('Sealed code files');
      if (sealRow !== String(v.sealed_code_files)) fail(`README counts Sealed code files says ${JSON.stringify(sealRow)}, tree has ${v.sealed_code_files}`);
    }
  }

  // 3. version claims all match package.json
  const pkg = fileText(root, `${CONSOLE}/package.json`);
  if (!pkg.ok) { fail(pkg.why); return failures; }
  let version = null;
  try { version = JSON.parse(pkg.text).version; }
  catch (e) { fail(`package.json is not valid JSON: ${e.message}`); }
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) { fail(`package.json version is invalid: ${JSON.stringify(version)}`); return failures; }
  const esc = version.replace(/\./g, '\\.');

  const docsDir = `${CONSOLE}/docs`;
  let docs = [];
  try { docs = readdirSync(join(root, docsDir)).filter((f) => f.endsWith('.md')); }
  catch (e) { fail(`cannot list ${docsDir}: ${e.message}`); }
  for (const d of docs) {
    const t = fileText(root, `${docsDir}/${d}`);
    if (!t.ok) { fail(t.why); continue; }
    const m = t.text.match(/<!-- GENERATED:version -->([\s\S]*?)<!-- \/GENERATED:version -->/);
    if (!m) continue;
    if (!new RegExp(`Version \\*\\*${esc}\\*\\*\\.`).test(m[1])) fail(`${docsDir}/${d} GENERATED:version does not say ${version}`);
  }
  if (readme.ok) {
    if (!new RegExp(`Current console version: \\*\\*${esc}\\*\\*`).test(readme.text)) fail(`README.md does not say current console version ${version}`);
    if (!new RegExp(`package ${esc} \\(`).test(readme.text)) fail(`README.md does not say release package ${version}`);
  }
  const site = fileText(root, 'site/index.html');
  if (!site.ok) fail(site.why);
  else {
    if (!site.text.includes(`v${version} ·`)) fail(`site/index.html header does not say v${version}`);
    if (!site.text.includes(`Chronos v${version}`)) fail(`site/index.html footer does not say Chronos v${version}`);
  }
  const policies = fileText(root, 'POLICIES.md');
  if (!policies.ok) fail(policies.why);
  else {
    const first = policies.text.split('\n')[0];
    if (!first.includes(`Chronos ${version}:`)) fail(`POLICIES.md title does not say Chronos ${version}: (line 1: ${JSON.stringify(first.slice(0, 80))})`);
  }
  return failures;
}

if (isMain(import.meta.url)) {
  const root = rootArg();
  const failures = check(root);
  const c = compute(root).values || {};
  report('stats gate', failures, `✓ stats gate OK: version ${fileText(root, `${CONSOLE}/package.json`).ok ? JSON.parse(fileText(root, `${CONSOLE}/package.json`).text).version : '?'} · ${c.declared_tests} tests in ${c.test_files} files · ${c.planted_bugs} planted bugs · ${c.sealed_code_files} sealed files · 4 stored figures match · version claims agree`);
}
