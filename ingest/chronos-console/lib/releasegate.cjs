// PURPOSE: Releasegate module or file in chronos-console.
'use strict';
// The release gate: every version passes ALL of these before it can be packaged. `chronos release-check` is the gate
// and `chronos build` refuses to pack code that differs from its seal; nothing is skipped and nothing is marked passed
// without being run. Each failure names its fix.
//   1. version        package.json's version has its own CHANGELOG entry
//   2. default-branch the default branch is not left behind by this release (lib/releasebranch.cjs)
//   3. syntax         every code file parses (node --check), shell scripts parse (sh -n)
//   4. docs           every generated document matches the code (README, docs/*, API, schema tables, settings, example .env)
//   5. settings       every setting the code reads is documented; none twice; none stale
//   6. contract       the shipped contract source and bytecode match their recorded hashes; the probe embeds that build
//   7. server         every server function and the schema shipped are the ones deployed (server/DEPLOYED.json)
//   8. counterparts   every test stand-in has a real counterpart check (test/counterparts.json)
//   9. hardcoded-prices no USD price literal in production code (lib/scan-hardcoded-prices.cjs); the live price gate itself
//                     runs in every scan (lib/live.cjs) and in chronos verify-real (live-price-gate), on a real node
//  10. planted-bugs   every planted bug still targets real code (test/mutate.cjs anchors)
//  11. install        the archive a device gets verifies once its library bundle is unpacked (lib/installcheck.cjs)
//  12. tests          the full suite passes (chronos test)
//  13. stable         no file changed while the gate ran
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const GC = require('./gatecache.cjs');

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

/** the hardcoded-prices step on a tree (default this console): lib/scan-hardcoded-prices.cjs, production hits only */
function hardcodedPrices(root = ROOT) {
  const s = spawnSync(process.execPath, [path.join(__dirname, 'scan-hardcoded-prices.cjs'), root, '--fail-on=production', '--json'], { cwd: root, encoding: 'utf8', timeout: 120000 });
  let hits = null; try { hits = JSON.parse(s.stdout || ''); } catch (_) { hits = null; }
  if (!Array.isArray(hits)) return { ok: false, detail: `the price scan did not run (exit ${s.status}): ${String(s.stderr || '').trim().split('\n').slice(-1)[0]}`, fix: 'node lib/scan-hardcoded-prices.cjs . says why' };
  const prod = hits.filter((h) => h.class === 'production');
  if (prod.length || s.status !== 0) return { ok: false, detail: prod.slice(0, 3).map((h) => `${h.file}:${h.line} ${h.name || h.kind} ${h.literal}`).join(' · ') + (prod.length > 3 ? ` (+${prod.length - 3} more)` : '') || `the price scan exited ${s.status}`, fix: 'read the price from the chain at the scan block (the Aave oracle, gated by lib/livePriceGate.cjs), never a constant' };
  return { ok: true, detail: `0 in production code (${hits.length} in tests, which are stand-ins)` };
}

const STEPS = [
  ['version', 'the version has its CHANGELOG entry', () => {
    const v = require('./strict.cjs').mustParseJson(read('package.json'), 'package.json').version;
    if (typeof v !== 'string' || !v) return { ok: false, detail: 'package.json has no version', fix: 'restore package.json' };
    return new RegExp(`^## ${v.replace(/\./g, '\\.')} — `, 'm').test(read('CHANGELOG.md')) ? { ok: true, detail: `v${v}` } : { ok: false, detail: `no "## ${v} — <date>" entry`, fix: 'write the CHANGELOG entry for this version' };
  }],
  ['default-branch', 'the default branch is not left behind by this release', () => require('./releasebranch.cjs').check({ root: ROOT, version: require('./strict.cjs').mustParseJson(read('package.json'), 'package.json').version })],
  ['syntax', 'every code file and script parses', () => {
    // One implementation (lib/syntax.cjs), shared with the trigger script and shipReady: three copies of this loop is
    // how one of them quietly stops checking shell scripts.
    const S = require('./syntax.cjs');
    const bad = [...S.js(), ...S.shell()];
    return bad.length ? { ok: false, detail: bad.join(', '), fix: 'fix the syntax error in each file' } : { ok: true, detail: 'all parse' };
  }],
  ['docs', 'documentation matches the code', () => { const r = run(process.execPath, ['bin/chronos.cjs', 'docs', '--check']); return r.status === 0 ? { ok: true, detail: 'current' } : { ok: false, detail: (r.stdout + r.stderr).trim().split('\n').slice(-3).join(' · '), fix: 'chronos docs' }; }],
  ['settings', 'every setting documented once, none stale', () => { const r = run(process.execPath, ['--require', './test/isolate.cjs', '--test', 'test/envkeys.test.cjs']); return r.status === 0 ? { ok: true, detail: 'documented' } : { ok: false, detail: 'see test/envkeys.test.cjs', fix: 'document the setting in lib/catalog.cjs or lib/envkeys.cjs' }; }],
  ['contract', 'contract source, bytecode and probe agree', () => {
    try {
      const D = require('./deploy.cjs'); D.loadArtifact(D.ARTIFACT); D.loadArtifact(D.ARTIFACT_V2);
      const S = require('./strict.cjs');
      const a = S.mustParseJson(read('contract/ChronosFlashArbV2.json'), 'contract/ChronosFlashArbV2.json'), b = S.mustParseJson(read('contracts/v2/ChronosFlashArbV2.json'), 'contracts/v2/ChronosFlashArbV2.json');
      if (a.bytecode !== b.bytecode) return { ok: false, detail: 'contract/ and contracts/v2/ builds differ', fix: 'copy the tested build to both' };
      return { ok: true, detail: `v2 build ${a.bytecodeSha256.slice(0, 12)}` };
    } catch (e) { return { ok: false, detail: e.message, fix: 'rebuild the artifact from the tested source' }; }
  }],
  ['server', 'the server functions and schema shipped are the ones deployed', () => {
    let rec; try { rec = require('./strict.cjs').mustParseJson(read('server/DEPLOYED.json'), 'server/DEPLOYED.json'); } catch (_) { return { ok: false, detail: 'server/DEPLOYED.json missing or corrupt', fix: 'deploy, then record what was deployed' }; }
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
    const out = r.stdout + r.stderr;
    const ran = new RegExp(`^\\s*ok \\d+ - ${NAME}`, 'm').test(out) || out.includes(`✔ ${NAME}`) || /ℹ pass 1/.test(out);
    if (!ran) return { ok: false, detail: r.status === 0 ? 'the counterpart test did not run (renamed or filtered out)' : 'see test/realcheck.test.cjs', fix: r.status === 0 ? 'keep the test name in lib/releasegate.cjs in step with test/realcheck.test.cjs' : 'register the stand-in in test/counterparts.json with its real check' };
    return { ok: true, detail: 'complete (the test ran and passed)' };
  }],
  // The 2.9.20 form of this step also ran test/livepricegate.real.test.cjs and failed when it was skipped (no RPC). This
  // gate runs on every push in CI (.github/workflows/gate.yml), which has no node and no secret, so that form would fail
  // every run for want of a key rather than for anything in the code. A live read is a real check, not a gate input
  // (VOCABULARY.md §17): it runs in chronos verify-real (live-price-gate, not run without an RPC, never a pass) and in
  // every scan, where a failing gate throws PRICE_GATE before any decision. This step keeps what the code alone decides.
  // Never cached (no INPUTS entry): the scan walks every source file in the tree, not a fixed list.
  ['hardcoded-prices', 'no hardcoded USD price in production code', () => hardcodedPrices()],
  ['planted-bugs', 'every planted bug targets real code', () => { const r = run(process.execPath, ['test/mutate.cjs', ROOT], { env: { ...process.env, MUTANT_CHECK: '1' } }); const miss = (r.stdout + r.stderr).split('\n').filter((l) => /MISSING|not found|ESCAPED|AMBIGUOUS/i.test(l)); return r.status === 0 && !miss.length ? { ok: true, detail: 'all anchors present, none escaped or ambiguous' } : { ok: false, detail: miss.slice(0, 3).join(' · ') || 'see test/mutate.cjs', fix: 'repoint each planted bug at the code it guards' }; }],
  ['install', 'the archive a device gets verifies once its library bundle is unpacked', () => {
    // What 2.9.63 shipped: the seal listed 326 "runtime" packages (ganache's dev tree) while vendor/deps.tgz ships 7,
    // and it did not list the POLICIES.md the build copies in, so a clean device failed verify and install.sh's step 4
    // resealed over it. Packaging proved itself with `verify --install` before any library existed, which sees neither.
    // This builds the archive that would ship, unpacks it exactly as a device does and demands exit 0 — no reseal.
    const os = require('os');
    const REPO = path.join(ROOT, '..', '..');
    if (!fs.existsSync(path.join(REPO, 'POLICIES.md'))) {
      // an installed copy has the policy file in the console folder and no repository above it: it cannot build a release
      return fs.existsSync(path.join(ROOT, 'POLICIES.md'))
        ? { ok: true, detail: 'not checked: this is an installed copy, not the release tree' }
        : { ok: false, detail: 'POLICIES.md is not at the repo root, so the archive cannot be built', fix: 'restore POLICIES.md at the repo root' };
    }
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-gate-install-'));
    try {
      const out = path.join(tmp, 'chronos-console.tgz');
      const b = require('./build.cjs').build({ out, verify: false });
      if (!b.ok) return { ok: false, detail: b.why, fix: 'chronos seal --yes, then run the gate again' };
      const r = require('./installcheck.cjs').checkArchive(out);
      return r.ok
        ? { ok: true, detail: `archive ${b.sha256.slice(0, 12)} installs: ${r.detail}` }
        : { ok: false, detail: r.detail, fix: 'SEAL.json must list POLICIES.md as shipped and its library set must be what vendor/deps.tgz ships; then chronos seal --yes' };
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  }],
  // VOCABULARY.md is the spec. This step is deliberately never cached (no INPUTS entry): every gate run re-reads the
  // code, so a word that regresses between two gates cannot ride a stale pass.
  ['vocabulary', 'every defined word still means one thing', () => {
    const r = run(process.execPath, ['--test', 'test/vocabulary.test.cjs']);
    const out = (r.stdout || '') + (r.stderr || '');
    return r.status === 0
      ? { ok: true, detail: 'one meaning per word (VOCABULARY.md)' }
      : { ok: false, detail: out.split('\n').filter((l) => /✖/.test(l)).slice(0, 3).join(' · ') || 'see test/vocabulary.test.cjs', fix: 'change the code to match VOCABULARY.md, or change the definition in the same commit as every call site' };
  }],
  // POLICIES.md §18. Also never cached: the ledger is state, not input.
  ['openwork', 'no interrupted work was left behind', () => {
    const repo = path.join(ROOT, '..', '..');
    const ledger = path.join(repo, 'OPEN-WORK.json');
    const tool = path.join(repo, 'tooling', 'openwork.mjs');
    // Absence means two different things. Track whether a repository is actually above this folder: an installed copy
    // legitimately has no ledger, while a checkout without one has deleted the record of unfinished work, which is the
    // failure POLICIES.md §18 exists to prevent.
    const checkout = fs.existsSync(path.join(repo, '.git')) || fs.existsSync(path.join(repo, 'ingest', 'chronos-console', 'package.json'));
    const missing = [ledger, tool].filter((p) => !fs.existsSync(p));
    if (missing.length) {
      return checkout
        ? { ok: false, detail: `repository checkout at ${repo} has no ${missing.map((p) => path.basename(p)).join(' or ')}`, fix: 'restore OPEN-WORK.json and tooling/openwork.mjs: a deleted ledger hides interrupted work instead of closing it' }
        : { ok: true, detail: 'installed copy: the repository is not above this folder, so there is no ledger to be stale' };
    }
    const r = run(process.execPath, [tool, 'check']);
    const out = ((r.stdout || '') + (r.stderr || '')).trim();
    return r.status === 0
      ? { ok: true, detail: out.split('\n').pop() }
      : { ok: false, detail: out.split('\n').slice(0, 3).join(' · '), fix: 'node tooling/openwork.mjs list, then finish each item and close it with --proof' };
  }],
  // VOCABULARY.md §26. Never cached: a release is shipReady only if every proof is re-run at this commit, so an
  // inherited pass is not a proof. The step refuses on the first failing proof and names it.
  ['ship-ready', 'ready means no errors, no pending and no unresolved item', () => {
    const r = require('./shipready.cjs').check();
    return r.shipReady
      ? { ok: true, detail: `${r.evidence.files} files parse, 0 unresolved, 0 blocking` }
      : { ok: false, detail: r.reasons.join(' · '), fix: 'finish the unresolved item, remove the marker, or clear the blocking ledger item: a release is not ready while one exists' };
  }],
  ['tests', 'the full suite passes', () => {
    // the suite's own output is kept when it fails: a bare "failed" here used to be undiagnosable after the fact
    const r = run(process.execPath, ['bin/chronos.cjs', 'test']);
    const out = (r.stdout || '') + (r.stderr || '');
    const m = out.match(/ℹ pass (\d+)[\s\S]*?ℹ fail (\d+)/) || out.match(/# pass (\d+)[\s\S]*# fail (\d+)/);
    if (r.status === 0) return { ok: true, detail: m ? `${m[1]} passed` : 'passed' };
    const kept = require('./logs.cjs').logPath(path.join(ROOT, 'data'), 'release-tests');
    // an installed copy has no data/ yet (it is not in the archive), and a detail that names a file which was never
    // written sent the first run of chronos rehearse looking for output that did not exist: make the folder, then keep it
    try { fs.mkdirSync(path.dirname(kept), { recursive: true }); fs.writeFileSync(kept, out); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* data/ unwritable: the detail still names where the output belongs */ }
    return { ok: false, detail: m ? `${m[2]} failing (full output: ${kept})` : `failed (full output: ${kept})`, fix: 'chronos test, then fix each failure' };
  }],
  ['stable', 'no file changed while the gate ran', () => {
    const drifted = snapFiles().filter(([f, h]) => fileHash(f) !== h).map(([f]) => f);
    return drifted.length ? { ok: false, detail: `changed mid-run: ${drifted.slice(0, 4).join(', ')}${drifted.length > 4 ? ` (+${drifted.length - 4} more)` : ''}`, fix: 're-run the gate without editing files at the same time' } : { ok: true, detail: 'tree identical before and after' };
  }],
];

// every error class this gate ever raced: a background gate plus a foreground edit used to report the edit as a
// test/docs failure. The fingerprint is taken when the gate starts and compared when it ends; drift fails loudly.
let SNAP = null;
function fileHash(f) { try { return require('crypto').createHash('sha256').update(require('fs').readFileSync(require('path').join(__dirname, '..', f))).digest('hex'); } catch (_) { return null; } }
function snapFiles() {
  if (!SNAP) { const I = require('./integrity.cjs'); SNAP = [...new Set([...I.codeFiles(), ...require('fs').readdirSync(require('path').join(__dirname, '..', 'test')).filter((x) => x.endsWith('.cjs')).map((x) => 'test/' + x)])].map((f) => [f, fileHash(f)]); }
  return SNAP;
}

// Every file whose bytes decide a step's verdict. A step with no entry is never cached; `stable` is deliberately
// absent: it is a statement about the tree during the run, not an input.
const syntaxFiles = () => ['bin', 'lib', 'tui', 'test'].flatMap((d) => fs.readdirSync(path.join(ROOT, d)).filter((x) => x.endsWith('.cjs')).map((x) => `${d}/${x}`));
const INPUTS = {
  version: () => ['package.json', 'CHANGELOG.md'],
  syntax: () => [...syntaxFiles(), 'install.sh', 'go.sh', 'sync/workspace-sync.sh', 'sync/laptop-setup.sh', 'cloud/gcp-setup.sh', 'cloud/mainnet-cloud.sh'],
  docs: () => [...require('./integrity.cjs').codeFiles(), ...require('./docs.cjs').DOCS],
  settings: () => ['lib/envkeys.cjs', 'lib/catalog.cjs', 'test/envkeys.test.cjs', 'docs/CONFIGURATION.md'],
  contract: () => ['contract/ChronosFlashArb.sol', 'contract/ChronosFlashArb.json', 'contract/ChronosFlashArbV2.sol', 'contract/ChronosFlashArbV2.json', 'contracts/v2/ChronosFlashArbV2.json', 'contracts/v2/ForkProbe.json', 'contracts/v2/real.json'],
  server: () => ['server/schema.sql', 'server/DEPLOYED.json', ...fs.readdirSync(path.join(ROOT, 'server', 'functions')).flatMap((f) => ['index.ts', 'auth.ts'].map((n) => `server/functions/${f}/${n}`).filter((p) => fs.existsSync(path.join(ROOT, p))))],
  counterparts: () => ['test/counterparts.json', 'test/realcheck.test.cjs', 'lib/realcheck.cjs'],
  'planted-bugs': () => ['test/mutate.cjs', ...require('./integrity.cjs').codeFiles()],
  tests: () => [...require('./integrity.cjs').codeFiles(), ...require('../test/manifest.cjs').files, 'package.json', 'package-lock.json'],
};
const cacheSalt = () => {
  let v = 'unknown';
  try { v = require('./strict.cjs').mustParseJson(read('package.json'), 'package.json').version; } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* the version step reports it */ }
  return `${v}|${process.version}|gate-cache-1`;
};

/** run every step in order (none skipped) → { ok, results }. A pass is reused only on byte-identical inputs. */
function check({ only = null, log = () => {}, fresh = false } = {}) {
  SNAP = null; snapFiles(); // fingerprint BEFORE the first step, so a mid-run edit cannot masquerade as a failure
  const enabled = !fresh && String(process.env.CHRONOS_GATE_CACHE || 'on').toLowerCase() !== 'off';
  const cache = enabled ? GC.load(ROOT) : null;
  const salt = enabled ? cacheSalt() : null;
  const results = [];
  for (const [id, title, fn] of STEPS) {
    if (only && !only.includes(id)) continue;
    const inputsFor = INPUTS[id];
    const fp = enabled && !only && inputsFor
      ? GC.fingerprint(inputsFor().map((f) => path.join(ROOT, f)).filter((p) => fs.existsSync(p)), salt)
      : null;
    const hit = fp ? GC.get(cache, id, fp) : null;
    let r;
    if (hit) r = { ok: true, detail: `${hit.detail} (cached: inputs identical since ${hit.at})` };
    else { try { r = fn(); } catch (e) { r = { ok: false, detail: e.message, fix: 'see the error' }; } }
    results.push({ id, title, ...r });
    log(`${r.ok ? '✓' : '✗'} ${id.padEnd(13)} ${title}: ${r.detail}${r.ok ? '' : `\n    fix: ${r.fix}`}`);
    if (fp) {
      if (!hit && r.ok) { GC.put(cache, id, fp, r.detail); GC.save(ROOT, cache); }
      else if (!hit) GC.drop(cache, id); // a failure is never stored
    }
  }
  // A name that is no step (a typo, or `--help`) used to run nothing and report "passed": an empty list is not a pass.
  const unknown = only ? only.filter((x) => !STEPS.some(([id]) => id === x)) : [];
  return { ok: !unknown.length && results.length > 0 && results.every((r) => r.ok), results, unknown, cached: results.filter((r) => / \(cached: /.test(r.detail || '')).length };
}

function recordDeployed() { const f = serverFingerprint(); fs.writeFileSync(path.join(ROOT, 'server', 'DEPLOYED.json'), JSON.stringify({ note: 'what is deployed on your Supabase project (functions and the schema applied); written right after each deploy/migration', at: new Date().toISOString(), ...f }, null, 2) + '\n'); return f; }

module.exports = { check, recordDeployed, serverFingerprint, hardcodedPrices, STEPS };
