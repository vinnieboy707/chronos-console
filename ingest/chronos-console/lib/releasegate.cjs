'use strict';
// The release gate: every version passes ALL of these before it can be packaged (package.sh runs `chronos
// release-check` and refuses to build on any failure). Nothing is skipped and nothing is marked passed without being
// run. Each failure names its fix.
//   1. version     package.json's version has its own CHANGELOG entry
//   2. syntax      every code file parses (node --check), shell scripts parse (sh -n)
//   3. docs        every generated document matches the code (README, docs/*, API, schema tables, settings, example .env)
//   4. settings    every setting the code reads is documented; none twice; none stale
//   5. contract    the shipped contract source and bytecode match their recorded hashes; the probe embeds that build
//   6. server      every server function and the schema shipped are the ones deployed (server/DEPLOYED.json)
//   7. counterparts every test stand-in has a real counterpart check (test/counterparts.json)
//   8. planted bugs every planted bug still targets real code (test/mutate.cjs anchors)
//   9. prices      no hard-coded price: every price-looking literal is a reviewed exception (test/pricepolicy.test.cjs)
//  10. bundle      the libraries in node_modules (what the seal records) are exactly vendor/deps.tgz (what devices install)
//  11. strict      the strict audit passes: strict lint, server TypeScript parse, security checks (chronos audit --strict;
//                  about 12 s, no network; ESLint/TypeScript come from ../tools on the build machine, never shipped)
//  12. tests       the full suite passes (chronos test)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const run = (cmd, args, extra = {}) => spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8', timeout: 1800000, ...extra });

/** what the deployed server holds, fingerprinted the same way (index.ts + auth.ts per function; the schema file) */
function serverFingerprint() {
  const dir = path.join(ROOT, 'server', 'functions'); const functions = {};
  for (const f of fs.readdirSync(dir).sort()) {
    const idx = path.join(dir, f, 'index.ts'); if (!fs.existsSync(idx)) continue;
    const auth = path.join(dir, f, 'auth.ts');
    functions[f] = sha(fs.readFileSync(idx, 'utf8') + (fs.existsSync(auth) ? fs.readFileSync(auth, 'utf8') : ''));
  }
  return { schema: sha(read('server/schema.sql')), functions };
}

const STEPS = [
  ['version', 'the version has its CHANGELOG entry', () => {
    const v = JSON.parse(read('package.json')).version;
    return new RegExp(`^## ${v.replace(/\./g, '\\.')} — `, 'm').test(read('CHANGELOG.md')) ? { ok: true, detail: `v${v}` } : { ok: false, detail: `no "## ${v} — <date>" entry`, fix: 'write the CHANGELOG entry for this version' };
  }],
  ['syntax', 'every code file and script parses', () => {
    const bad = [];
    for (const d of ['bin', 'lib', 'tui', 'test']) for (const f of fs.readdirSync(path.join(ROOT, d)).filter((x) => x.endsWith('.cjs'))) { const r = run(process.execPath, ['--check', path.join(d, f)]); if (r.status !== 0) bad.push(`${d}/${f}`); }
    for (const f of ['install.sh', 'go.sh', 'sync/workspace-sync.sh', 'sync/laptop-setup.sh', 'cloud/gcp-setup.sh', 'cloud/mainnet-cloud.sh', 'deploy/cloud/bootstrap.sh']) if (fs.existsSync(path.join(ROOT, f)) && run('sh', ['-n', f]).status !== 0) bad.push(f);
    return bad.length ? { ok: false, detail: bad.join(', '), fix: 'fix the syntax error in each file' } : { ok: true, detail: 'all parse' };
  }],
  ['docs', 'documentation matches the code', () => { const r = run(process.execPath, ['bin/chronos.cjs', 'docs', '--check']); return r.status === 0 ? { ok: true, detail: 'current' } : { ok: false, detail: (r.stdout + r.stderr).trim().split('\n').slice(-3).join(' · '), fix: 'chronos docs' }; }],
  ['settings', 'every setting documented once, none stale', () => { const r = run(process.execPath, ['--require', './test/isolate.cjs', '--test', 'test/envkeys.test.cjs']); return r.status === 0 ? { ok: true, detail: 'documented' } : { ok: false, detail: 'see test/envkeys.test.cjs', fix: 'document the setting in lib/catalog.cjs or lib/envkeys.cjs' }; }],
  ['contract', 'contract source, bytecode and probe agree', () => {
    try {
      const D = require('./deploy.cjs'); D.loadArtifact(D.ARTIFACT); D.loadArtifact(D.ARTIFACT_V2);
      const a = JSON.parse(read('contract/ChronosFlashArbV2.json')), b = JSON.parse(read('contracts/v2/ChronosFlashArbV2.json'));
      if (a.bytecode !== b.bytecode) return { ok: false, detail: 'contract/ and contracts/v2/ builds differ', fix: 'copy the tested build to both' };
      return { ok: true, detail: `v2 build ${a.bytecodeSha256.slice(0, 12)}` };
    } catch (e) { return { ok: false, detail: e.message, fix: 'rebuild the artifact from the tested source' }; }
  }],
  ['server', 'the server functions and schema shipped are the ones deployed', () => {
    let rec; try { rec = JSON.parse(read('server/DEPLOYED.json')); } catch (_) { return { ok: false, detail: 'server/DEPLOYED.json missing', fix: 'deploy, then record what was deployed' }; }
    const now = serverFingerprint(); const diff = [];
    if (rec.schema !== now.schema) diff.push('schema.sql (apply its change to the live database, then record it)');
    for (const [f, h] of Object.entries(now.functions)) if (rec.functions[f] !== h) diff.push(`function ${f} (deploy it)`);
    for (const f of Object.keys(rec.functions)) if (!now.functions[f]) diff.push(`function ${f} is deployed but no longer shipped`);
    return diff.length ? { ok: false, detail: diff.join('; '), fix: 'deploy / migrate, then node bin/chronos.cjs release-check --record-deployed' } : { ok: true, detail: `${Object.keys(now.functions).length} functions + schema, as deployed` };
  }],
  ['counterparts', 'every stand-in has a real counterpart', () => {
    // the named test must actually run and pass: a pattern that matches nothing used to "pass" with zero tests run
    const NAME = 'every stand-in is paired with a real system and a real check that exists';
    const r = run(process.execPath, ['--require', './test/isolate.cjs', '--test', `--test-name-pattern=${NAME}`, 'test/realcheck.test.cjs']);
    const ran = new RegExp(`^\\s*ok \\d+ - ${NAME}`, 'm').test(r.stdout + r.stderr);
    if (!ran) return { ok: false, detail: r.status === 0 ? 'the counterpart test did not run (renamed or filtered out)' : 'see test/realcheck.test.cjs', fix: r.status === 0 ? 'keep the test name in lib/releasegate.cjs in step with test/realcheck.test.cjs' : 'register the stand-in in test/counterparts.json with its real check' };
    return { ok: true, detail: 'complete (the test ran and passed)' };
  }],
  ['planted-bugs', 'every planted bug targets real code', () => { const r = run(process.execPath, ['test/mutate.cjs', ROOT], { env: { ...process.env, MUTANT_CHECK: '1' } }); const miss = (r.stdout + r.stderr).split('\n').filter((l) => /MISSING|not found/i.test(l)); return r.status === 0 && !miss.length ? { ok: true, detail: 'all anchors present' } : { ok: false, detail: miss.slice(0, 3).join(' · ') || 'see test/mutate.cjs', fix: 'repoint each planted bug at the code it guards' }; }],
  ['prices', 'no hard-coded prices (every price comes from a live feed)', () => {
    const a = require('./pricepolicy.cjs').audit(); // in process, then the test itself (which also proves the scanner)
    if (a.unallowed.length || a.unused.length || a.noReason.length) return { ok: false, detail: `${a.unallowed.length} price literal(s) not allowlisted${a.unallowed.length ? ' (' + a.unallowed.slice(0, 3).map((f) => `${f.file}:${f.line} ${f.value}`).join(', ') + ')' : ''}, ${a.unused.length} stale entr(ies), ${a.noReason.length} without a reason`, fix: 'read the price from a live feed (lib/pricefeed.cjs); only a value that is not a price goes in lib/pricepolicy-allow.json, with its reason' };
    const env = { ...process.env }; delete env.NODE_TEST_CONTEXT; // a plain run, even when the gate itself runs inside a test
    const r = run(process.execPath, ['--require', './test/isolate.cjs', '--test', 'test/pricepolicy.test.cjs'], { env });
    const m = (r.stdout + r.stderr).match(/# pass (\d+)[\s\S]*# fail (\d+)/);
    return r.status === 0 && m && Number(m[1]) > 0 ? { ok: true, detail: `${a.findings.length} price-looking literals, every one a reviewed exception` } : { ok: false, detail: 'see test/pricepolicy.test.cjs', fix: 'read the price from a live feed (lib/pricefeed.cjs); only a value that is not a price goes in lib/pricepolicy-allow.json, with its reason' };
  }],
  ['bundle', 'the library bundle devices install is complete and is what the seal records', () => {
    // the seal records node_modules; devices install vendor/deps.tgz. They must be the same bytes, or every device
    // refuses the update (2.9.22 sealed the build machine's own node_modules)
    const I = require('./integrity.cjs'); const b = I.bundleDigest();
    if (!b) return { ok: false, detail: 'vendor/deps.tgz is missing or holds no ethers', fix: 'sh vendor/build-deps.sh' };
    const want = I.bundlePackages().length;
    if (b.packages !== want) return { ok: false, detail: `vendor/deps.tgz holds ${b.packages} of the ${want} runtime packages in package-lock.json (type-only packages excepted)`, fix: 'sh vendor/build-deps.sh' };
    return { ok: true, detail: `vendor/deps.tgz holds all ${want} runtime packages; the seal records this bundle` };
  }],
  ['strict', 'the strict audit passes (lint, server TypeScript, security checks)', () => {
    const r = run(process.execPath, ['bin/chronos.cjs', 'audit', '--strict', '--json'], { timeout: 300000, maxBuffer: 64 * 1024 * 1024 });
    let a; try { a = JSON.parse(r.stdout); } catch (_) { return { ok: false, detail: 'chronos audit --strict gave no report: ' + (r.stderr || r.stdout || '').trim().split('\n').slice(-2).join(' · '), fix: 'run node bin/chronos.cjs audit --strict and fix what it says' }; }
    if (a.problem) return { ok: false, detail: a.problem, fix: require('./strictaudit.cjs').INSTALL };
    const parts = [`lint ${a.lint.errors} error(s)`, `server TypeScript ${a.ts.findings.length} problem(s)`, `security ${a.security.findings.length} finding(s)`];
    return r.status === 0 && a.ok ? { ok: true, detail: `${a.lint.files} files lint clean · ${a.ts.files} server files parse · ${a.security.waived.length} written waivers · ${(a.ms / 1000).toFixed(1)} s` } : { ok: false, detail: parts.join(', '), fix: 'node bin/chronos.cjs audit --strict, then fix each line it prints' };
  }],
  ['tests', 'the full suite passes', () => { const r = run(process.execPath, ['bin/chronos.cjs', 'test']); const m = (r.stdout + r.stderr).match(/# pass (\d+)[\s\S]*# fail (\d+)/); return r.status === 0 ? { ok: true, detail: m ? `${m[1]} passed` : 'passed' } : { ok: false, detail: m ? `${m[2]} failing` : 'failed', fix: 'chronos test, then fix each failure' }; }],
];

/** run every step in order (none skipped) → { ok, results } */
function check({ only = null, log = () => {} } = {}) {
  const results = [];
  // 2.10.1: a name that is not a step fails the gate (before, `release-check --tools DIR` ran no step and printed "passed")
  const known = new Set(STEPS.map((x) => x[0]));
  for (const u of (only || []).filter((x) => !known.has(x))) { const r = { ok: false, detail: `"${u}" is not a step of the gate`, fix: `name steps from: ${[...known].join(', ')}, or none to run them all` }; results.push({ id: u, title: 'unknown step', ...r }); log(`✗ ${u}: ${r.detail}\n    fix: ${r.fix}`); }
  for (const [id, title, fn] of STEPS) {
    if (only && !only.includes(id)) continue;
    let r; try { r = fn(); } catch (e) { r = { ok: false, detail: e.message, fix: 'see the error' }; }
    results.push({ id, title, ...r }); log(`${r.ok ? '✓' : '✗'} ${id.padEnd(13)} ${title}: ${r.detail}${r.ok ? '' : `\n    fix: ${r.fix}`}`);
  }
  return { ok: results.length > 0 && results.every((r) => r.ok), results }; // a gate that ran nothing has not passed
}

function recordDeployed() { const f = serverFingerprint(); fs.writeFileSync(path.join(ROOT, 'server', 'DEPLOYED.json'), JSON.stringify({ note: 'what is deployed on your Supabase project (functions and the schema applied); written right after each deploy/migration', at: new Date().toISOString(), ...f }, null, 2) + '\n'); return f; }

module.exports = { check, recordDeployed, serverFingerprint, STEPS };
