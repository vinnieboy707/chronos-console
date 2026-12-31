// PURPOSE: Rehearse module or file in chronos-console.
'use strict';
// chronos rehearse — the install and the upgrade a device performs, run on this machine with no chain and no phone.
// For each shipped archive: extract it where go.sh puts it, check it BEFORE install.sh's reseal can launder a
// difference (verify --install, then the libraries from vendor/deps.tgz, then a plain verify), run the real
// install.sh, and then doctor, verify and the whole release gate on the installed copy. Then the previous release is
// installed the same way, your .env and data/ are put in place, this archive is extracted over it, its installer runs,
// and the upgraded copy is verified, doctored and gated again — and .env and data/ must be untouched.
// Only the release in preparation is gated: an older archive's own tests are not this release's to pass (2.9.66's
// suite, run inside its own archive, failed a test that only holds in the release tree — that is how this was found).
// Release checklist step 7 used to say "fresh install, upgrade and the one-command path against a local chain": the
// chain was the reason it was never run. None of this needs one, and none of it needs a phone.
// A run that passes is also the only thing that makes an archive publishable: it records the archive's sha256 in this
// machine's ledger, and `chronos publish` refuses an archive whose bytes are not in it. Step 7 cannot be skipped, only
// repeated — and because the record is by sha256, an archive rebuilt after its rehearsal is a different archive that
// needs its own.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const REPO = path.join(ROOT, '..', '..');
const ARCHIVE = /^chronos-console-(\d+\.\d+\.\d+)\.tgz$/;
// What a release must never carry: your settings, your data, installed libraries, logs.
const NEVER = /(^|\/)\.env$|(^|\/)data\/|(^|\/)node_modules\/|\.log$/;
// The suite's tools. The archive ships the runtime closure only (vendor/deps.tgz), so a device installs these with
// npm ci; here they are linked from the release tree and the run says so.
const TOOLS = ['@nomicfoundation', 'solc', 'playwright', 'playwright-core'];
const ENV_KEPT = '# what the settings were before the upgrade\nCHRONOS_REHEARSE_KEPT=yes\n';
const DATA_KEPT = '{"kept":"through an upgrade"}\n';
// Where a green rehearsal signs: this machine's record, never the release tree's (a release cannot ship its own approval).
const LEDGER = () => path.join(os.homedir(), '.chronos', 'rehearsals.json');
const KEEP_SIGNOFFS = 50; // plenty for a year of releases, and the file stays small

/** 2.9.9 < 2.9.10: a version is three numbers, never a string */
const compare = (a, b) => {
  const A = String(a || '').split('.').map((x) => Number(x) || 0), B = String(b || '').split('.').map((x) => Number(x) || 0);
  for (let i = 0; i < 3; i++) if ((A[i] || 0) !== (B[i] || 0)) return (A[i] || 0) - (B[i] || 0);
  return 0;
};
const readText = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch (_) { return null; } };
const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const tail = (s, n = 3) => String(s || '').trim().split('\n').filter(Boolean).slice(-n).join(' · ').slice(0, 300);

function exec(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { cwd: opts.cwd, env: opts.env, encoding: 'utf8', timeout: opts.timeout || 1800000, maxBuffer: 32 * 1024 * 1024 });
  return { ok: r.status === 0, code: r.status, out: ((r.stdout || '') + (r.stderr || '')).trim(), error: r.error ? r.error.message : null };
}

/** A device's environment: its own HOME (so ~/.chronos is not this machine's) and its own PREFIX (so install.sh
 *  writes its launcher into the temp folder, never into the PATH of the machine running the rehearsal). */
function deviceEnv(home) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^CHRONOS_/.test(k) && k !== 'PREFIX' && k !== 'TERMUX_VERSION') env[k] = v;
  env.HOME = home;
  env.PREFIX = path.join(home, '.local');
  return env;
}

/** every chronos archive in a folder, oldest first */
function archives(dir) {
  let names = []; try { names = fs.readdirSync(dir); } catch (_) { return []; }
  return names.map((f) => { const m = ARCHIVE.exec(f); return m ? { file: path.join(dir, f), version: m[1] } : null; })
    .filter(Boolean).sort((a, b) => compare(a.version, b.version));
}

/** the two archives to rehearse: the newest one and the release it upgrades from */
function pick({ files = [], dirs = [] } = {}) {
  if (files.length) {
    const list = [];
    for (const f of files) {
      const abs = path.resolve(f);
      const m = ARCHIVE.exec(path.basename(abs));
      if (!m) return { error: `${f} is not named chronos-console-<version>.tgz, so its version cannot be read` };
      if (!fs.existsSync(abs)) return { error: `${f} does not exist` };
      list.push({ file: abs, version: m[1] });
    }
    list.sort((a, b) => compare(a.version, b.version));
    return list.length > 1 ? { newest: list[list.length - 1], previous: list[list.length - 2] } : { newest: list[0], previous: null };
  }
  const all = [...new Map(dirs.flatMap((d) => archives(d)).map((a) => [a.version, a])).values()].sort((a, b) => compare(a.version, b.version));
  if (!all.length) return { error: 'no chronos-console-<version>.tgz found: chronos build makes one' };
  return all.length > 1 ? { newest: all[all.length - 1], previous: all[all.length - 2] } : { newest: all[0], previous: null };
}

/** the sign-offs this machine holds: { approved: [{ version, sha256, … }], file, error } */
function readLedger(file = LEDGER()) {
  const raw = readText(file);
  if (raw === null) return { approved: [], file };
  try {
    const j = JSON.parse(raw);
    if (!j || !Array.isArray(j.approved)) return { approved: [], file, error: `${file} carries no approved list` };
    return { approved: j.approved.filter((a) => a && typeof a.sha256 === 'string'), file };
  } catch (_) { return { approved: [], file, error: `${file} is not valid JSON` }; }
}

/** Record the archive a green rehearsal signed off on. Keyed by sha256, so the same version rebuilt is not approved. */
function signOff({ file, version = (ARCHIVE.exec(path.basename(file)) || [])[1] || null, previous = null, results = [], ledger = LEDGER(), at = new Date() }) {
  const digest = sha256(file);
  const { approved, error } = readLedger(ledger);
  if (error) throw new Error(error);
  const entry = { version, sha256: digest, size: fs.statSync(file).size, archive: path.basename(file), previous, checks: results.filter((r) => r.ok).length, at: at.toISOString() };
  const kept = [entry, ...approved.filter((a) => a.sha256 !== digest)].slice(0, KEEP_SIGNOFFS);
  fs.mkdirSync(path.dirname(ledger), { recursive: true, mode: 0o700 });
  const tmp = `${ledger}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ note: 'the archive sha256 values a chronos rehearse signed off on; chronos publish refuses any archive that is not in this list', approved: kept }, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, ledger);
  return { ...entry, ledger };
}

/** Is this exact archive one a rehearsal signed off on? The answer is by sha256, never by version or file name. */
function approval(file, opts = {}) {
  const ledger = opts.ledger || LEDGER();
  if (!file) return { ok: false, ledger, detail: 'no archive named', fix: 'chronos publish chronos-console-<version>.tgz' };
  if (!fs.existsSync(file)) return { ok: false, ledger, detail: `${file} does not exist` };
  let digest; try { digest = sha256(file); } catch (e) { return { ok: false, ledger, detail: `${file} cannot be read: ${e.message}` }; }
  const { approved, error } = readLedger(ledger);
  if (error) return { ok: false, ledger, sha256: digest, detail: error, fix: `delete ${ledger} and run chronos rehearse again: an unreadable record approves nothing` };
  const name = (ARCHIVE.exec(path.basename(file)) || [])[1] || null;
  const entry = approved.find((a) => a.sha256 === digest);
  if (entry) return { ok: true, ledger, sha256: digest, entry, detail: `v${entry.version} was rehearsed and signed off on ${entry.at}` };
  const how = `run chronos rehearse ${path.basename(file)} chronos-console-<the release before it>.tgz first: release checklist step 7 is what makes an archive publishable`;
  const stale = name ? approved.filter((a) => a.version === name) : [];
  if (stale.length) return { ok: false, ledger, sha256: digest, detail: `this is not the v${name} a rehearsal signed off on: the rehearsal approved sha256 ${stale[0].sha256}, this file is ${digest}`, fix: `${how} — an archive rebuilt after its rehearsal has not been rehearsed` };
  return { ok: false, ledger, sha256: digest, detail: `no rehearsal has approved this archive (${name ? 'v' + name + ', ' : ''}sha256 ${digest})`, fix: how };
}

function listing(file) {
  const r = exec('tar', ['-tzf', file]);
  return r.ok ? r.out.split('\n').map((l) => l.replace(/^\.\//, '')).filter(Boolean) : null;
}

/** the archive's inventory: a release carries code, not the owner's settings, data, libraries or logs */
function contents(file) {
  const names = listing(file);
  if (!names) return { ok: false, detail: 'the archive cannot be listed: ' + tail(exec('tar', ['-tzf', file]).out, 2) };
  if (!names.includes('chronos-console/bin/chronos.cjs')) return { ok: false, detail: 'the archive has no chronos-console/bin/chronos.cjs', fix: 'chronos build packs the console folder; check it' };
  const leaks = names.filter((n) => NEVER.test(n));
  if (leaks.length) return { ok: false, detail: `it carries what a release must never carry: ${leaks.slice(0, 3).join(', ')}`, fix: 'chronos build skips node_modules, data, .env and logs (lib/build.cjs KEEP_OUT)' };
  return { ok: true, detail: `${names.length} entries: code only, no .env, node_modules, data/ or logs` };
}

/** extract where go.sh installs: <dir>/chronos-console */
function extract(file, dir) {
  fs.mkdirSync(dir, { recursive: true });
  const r = exec('tar', ['-xzf', file, '-C', dir]);
  if (!r.ok) return { ok: false, detail: 'the archive does not extract: ' + tail(r.out, 2) };
  const app = path.join(dir, 'chronos-console');
  return fs.existsSync(path.join(app, 'bin', 'chronos.cjs')) ? { ok: true, app, detail: `unpacked into ${path.basename(dir)}/chronos-console, as go.sh does it` } : { ok: false, app: null, detail: 'the archive has no chronos-console/bin/chronos.cjs' };
}

function versionOf(app) { try { return JSON.parse(fs.readFileSync(path.join(app, 'package.json'), 'utf8')).version || null; } catch (_) { return null; } }

/** install.sh step 2: the runtime libraries a device gets, offline, from the bundle the seal covers */
function libraries(app) {
  const bundle = path.join(app, 'vendor', 'deps.tgz');
  if (!fs.existsSync(bundle)) return { ok: false, detail: 'the archive carries no vendor/deps.tgz, so a device has no libraries', fix: 'vendor/build-deps.sh makes the bundle; chronos build ships it' };
  fs.mkdirSync(path.join(app, 'node_modules'), { recursive: true });
  const r = exec('tar', ['-xzf', bundle, '-C', path.join(app, 'node_modules')]);
  return r.ok ? { ok: true, detail: 'unpacked from vendor/deps.tgz (no network, no npm)' } : { ok: false, detail: 'vendor/deps.tgz does not unpack: ' + tail(r.out, 2) };
}

const chronos = (app, args, env) => exec(process.execPath, [path.join(app, 'bin', 'chronos.cjs'), ...args], { cwd: app, env });

/** what the console says about its own integrity: a plain verify, exactly as a device runs it */
function verify(app, env, args = []) {
  const r = chronos(app, ['verify', ...args], env);
  const lines = r.out.split('\n').map((l) => l.trim()).filter(Boolean);
  if (r.ok) return { ok: true, detail: (lines.find((l) => /^✓ integrity:/.test(l)) || 'the seal matches').replace(/^✓\s*/, '') };
  const bad = lines.filter((l) => /^✗ |^changed |^missing |^new /.test(l)).slice(0, 4).map((l) => l.replace(/^✗\s*/, ''));
  return { ok: false, detail: bad.join(' · ') || tail(r.out, 2), fix: 'the archive does not match the seal it carries: fix what it reports, never reseal over it' };
}

/** doctor must run to the end and confirm the seal; a device with no .env yet is a fresh device, not a failure */
function doctor(app, env) {
  const r = chronos(app, ['doctor'], env);
  const out = r.out;
  if (!r.ok) return { ok: false, detail: `doctor exited ${r.code}: ${tail(out, 2)}`, fix: 'chronos doctor in the archived folder names the error' };
  const lines = out.split('\n').map((l) => l.trim()).filter(Boolean);
  if (!lines.some((l) => /CHRONOS doctor/.test(l))) return { ok: false, detail: 'doctor printed no report: ' + tail(out, 2), fix: 'chronos doctor in the archived folder' };
  const seal = lines.find((l) => /^✓ integrity:/.test(l));
  if (!seal) return { ok: false, detail: 'doctor did not confirm the seal', fix: 'chronos doctor in the archived folder says why' };
  const envLine = (out.match(/^\s*\.env\s+(.+)$/m) || [])[1] || '';
  const last = (lines[lines.length - 1] || '').replace(/^[✓✗]\s*/, '');
  return { ok: true, detail: `${seal.replace(/^✓\s*/, '')} · ${/NOT FOUND/.test(envLine) ? 'no .env yet (setup creates it)' : '.env read'} · ${last}` };
}

/** the whole gate on the installed copy: twelve checks, none skipped (its install check says "not checked" here,
 *  because an installed copy cannot build a release, and it says so rather than passing silently) */
function gate(app, env) {
  const r = chronos(app, ['release-check', '--fresh'], env);
  const lines = r.out.split('\n').map((l) => l.trim()).filter(Boolean);
  if (r.ok) return { ok: true, detail: 'every check passed on the installed copy' };
  const bad = lines.filter((l) => /^✗ /.test(l)).slice(0, 3).map((l) => l.replace(/^✗\s*/, '').replace(/\s{2,}/g, ' '));
  return { ok: false, detail: bad.join(' · ') || tail(r.out, 3), fix: `run it here: node ${path.join(app, 'bin', 'chronos.cjs')} release-check --fresh` };
}

/** the real installer, install only: the autopilot asks for keys and writes your .env, which is setup, not install */
function installer(app, env) {
  if (!fs.existsSync(path.join(app, 'install.sh'))) return { ok: false, detail: 'the archive has no install.sh', fix: 'chronos build ships it from the console folder' };
  const r = exec('sh', ['install.sh', '--no-auto', '--no-service'], { cwd: app, env });
  if (!r.ok) return { ok: false, detail: `install.sh exited ${r.code}: ${tail(r.out, 2)}`, fix: 'read the steps above: the installer refused to go on' };
  const moved = Number((r.out.match(/moved (\d+) file\(s\) left by an older version/) || [])[1]) || 0;
  return { ok: true, detail: `the real installer ran${moved ? ` and moved ${moved} file(s) an older version left behind` : ''}` };
}

/** the suite's tools, linked from the release tree: the archive ships the runtime closure, not the test tools */
function tools(app) {
  let have = []; try { have = fs.readdirSync(path.join(app, 'node_modules')); } catch (_) { return []; }
  const linked = [];
  for (const t of TOOLS) {
    if (have.includes(t)) continue;
    const from = path.join(ROOT, 'node_modules', t);
    if (!fs.existsSync(from)) continue;
    try { fs.symlinkSync(from, path.join(app, 'node_modules', t), 'dir'); linked.push(t); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* the suite reports it */ }
  }
  return linked;
}

function makeSteps(log) {
  const steps = [];
  /** record one step; returns its ok, so a caller stops at the first failure */
  const add = (id, r) => {
    steps.push({ id, ...r });
    log(`${r.ok ? '✓' : '✗'} ${id}: ${r.detail}${r.ok || !r.fix ? '' : `\n      fix: ${r.fix}`}`);
    return !!r.ok;
  };
  return { steps, add };
}

/** a fresh device: unpack, check, install, then doctor, verify and the gate on what a device now has */
function installFresh({ file, dir, home, log = () => {}, gate: withGate = true }) {
  const { steps, add } = makeSteps(log);
  const env = deviceEnv(home);
  if (!add('contents', contents(file))) return { ok: false, app: null, steps };
  const x = extract(file, dir);
  if (!add('extract', x)) return { ok: false, app: null, steps };
  const app = x.app;
  const named = (ARCHIVE.exec(path.basename(file)) || [])[1];
  const inside = versionOf(app);
  if (!add('version', inside === named ? { ok: true, detail: `v${inside}, as the file name says` } : { ok: false, detail: `the file is named v${named} but holds v${inside}`, fix: 'rebuild the archive for this version: chronos seal --yes && chronos build' })) return { ok: false, app, steps };
  // install.sh's first step, before any library exists: "not installed yet" is not "differs"
  if (!add('seal (before the libraries exist)', verify(app, env, ['--install']))) return { ok: false, app, steps };
  if (!add('libraries', libraries(app))) return { ok: false, app, steps };
  // the plain verify 2.9.63 failed: no --install, no --replace-deps, exit 0, because install.sh's step 4 reseals
  if (!add('verify', verify(app, env))) return { ok: false, app, steps };
  if (!add('install.sh', installer(app, env))) return { ok: false, app, steps };
  if (!add('verify after install.sh', verify(app, env))) return { ok: false, app, steps };
  if (!add('doctor', doctor(app, env))) return { ok: false, app, steps };
  if (!withGate) { log('  · release-check: not run on the previous release (its own gate ran when it shipped, and its tests are not this release\'s to pass); the gate runs on this release below, again after the upgrade'); return { ok: steps.every((s) => s.ok), app, steps }; }
  const linked = tools(app);
  if (linked.length) log(`  · test tools linked from the release tree (a device installs them with npm ci): ${linked.join(', ')}`);
  add('release-check', gate(app, env));
  return { ok: steps.every((s) => s.ok), app, steps };
}

/** the upgrade a device does: the previous release is installed, your .env and data/ are there, the new archive is
 *  extracted over it and its installer runs; nothing you wrote may move and the result must verify and pass the gate */
function simulateUpgrade({ app, dir, from, to, home, log = () => {} }) {
  const { steps, add } = makeSteps(log);
  const env = deviceEnv(home);
  const before = versionOf(app);
  if (!add('the previous release is installed', before === from.version ? { ok: true, detail: `v${before} is installed and verified` } : { ok: false, detail: `the folder holds v${before}, not v${from.version}` })) return { ok: false, app, steps };
  if (!add('an older release to upgrade from', compare(from.version, to.version) < 0 ? { ok: true, detail: `v${from.version} → v${to.version}` } : { ok: false, detail: `both archives are v${to.version}: an upgrade needs an older one` })) return { ok: false, app, steps };
  // what the owner already has when the update arrives: .env and data/ (neither ships in an archive)
  fs.writeFileSync(path.join(app, '.env'), ENV_KEPT, { mode: 0o600 });
  fs.mkdirSync(path.join(app, 'data'), { recursive: true });
  fs.writeFileSync(path.join(app, 'data', 'live.json'), DATA_KEPT);
  // go.sh step 3: extract the new archive over the folder, then run its installer
  if (!add('the new archive extracts over it', extract(to.file, dir))) return { ok: false, app, steps };
  if (!add('install.sh', installer(app, env))) return { ok: false, app, steps };
  const after = versionOf(app);
  if (!add('version', after === to.version ? { ok: true, detail: `it is v${after} now` } : { ok: false, detail: `package.json still says v${after}` })) return { ok: false, app, steps };
  if (!add('verify', verify(app, env))) return { ok: false, app, steps };
  const envNow = readText(path.join(app, '.env')), dataNow = readText(path.join(app, 'data', 'live.json'));
  const kept = envNow === ENV_KEPT && dataNow === DATA_KEPT;
  if (!add('your .env and data/ survived', kept ? { ok: true, detail: '.env and data/live.json are exactly what they were' }
    : { ok: false, detail: `.env ${envNow === ENV_KEPT ? 'kept' : 'CHANGED'} · data/live.json ${dataNow === DATA_KEPT ? 'kept' : 'CHANGED'}`, fix: 'an upgrade must not touch what you wrote: .env and data/ never ship in an archive' })) return { ok: false, app, steps };
  if (!add('doctor', doctor(app, env))) return { ok: false, app, steps };
  // the updated copy is gated too, so it needs the suite's tools: the first run of this forgot them here and the gate
  // reported "the tests need the test tools" instead of the upgrade's own verdict
  const linked = tools(app);
  if (linked.length) log(`  · test tools linked from the release tree (a device installs them with npm ci): ${linked.join(', ')}`);
  add('release-check', gate(app, env));
  return { ok: steps.every((s) => s.ok), app, steps };
}

/** the whole rehearsal: the release in preparation as a fresh device gets it, the previous release the same way, then
 *  the upgrade between them. Returns { ok, results, work }; the folder is kept when something failed. */
function run(opts = {}) {
  const log = opts.log || (() => {});
  const dirs = [...new Set([opts.dir || REPO, process.cwd()])];
  const picked = pick({ files: opts.files || [], dirs });
  if (picked.error) { log('✗ ' + picked.error); return { ok: false, results: [], error: picked.error }; }
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-rehearse-'));
  const home = path.join(work, 'home');
  fs.mkdirSync(home, { recursive: true });
  const results = [];
  let signed = null;
  const collect = (prefix, r) => { for (const s of r.steps) results.push({ ...s, id: prefix + s.id }); };
  let ok = true;
  try {
    log(`◆ chronos rehearse — v${picked.newest.version}${picked.previous ? ` and the upgrade from v${picked.previous.version}` : ''}, the way a device installs them`);
    log(`\n◆ fresh install · v${picked.newest.version} (${path.basename(picked.newest.file)})`);
    const fresh = installFresh({ file: picked.newest.file, dir: path.join(work, 'fresh-' + picked.newest.version), home, log });
    collect('fresh: ', fresh); ok = ok && fresh.ok;
    if (picked.previous) {
      const prevDir = path.join(work, 'from-' + picked.previous.version);
      log(`\n◆ fresh install · v${picked.previous.version} (the device the upgrade starts from)`);
      const prev = installFresh({ file: picked.previous.file, dir: prevDir, home, log, gate: false });
      collect('previous: ', prev); ok = ok && prev.ok;
      // an upgrade needs both ends to install on their own: never upgrade into an archive that just failed
      const why = !fresh.ok ? 'the release in preparation did not install cleanly' : !prev.ok ? 'the previous release did not install cleanly' : null;
      if (!why) {
        log(`\n◆ upgrade · v${picked.previous.version} → v${picked.newest.version}`);
        const up = simulateUpgrade({ app: prev.app, dir: prevDir, from: picked.previous, to: picked.newest, home, log });
        collect('upgrade: ', up); ok = ok && up.ok;
      } else {
        results.push({ id: 'upgrade', ok: false, detail: 'not run: ' + why });
        log('✗ upgrade: not run: ' + why);
        ok = false;
      }
    } else {
      results.push({ id: 'upgrade', ok: true, detail: 'not checked: no earlier archive beside it, so there is nothing to upgrade from' });
      log('  · upgrade: not checked (no earlier archive beside it; the first release has nothing to upgrade from)');
    }
    // the sign-off: a green run is the approval `chronos publish` looks for, so a run that cannot record it is not green
    if (ok) {
      try {
        signed = signOff({ file: picked.newest.file, version: picked.newest.version, previous: picked.previous ? picked.previous.version : null, results, ledger: opts.ledger || LEDGER() });
        log(`\n✓ signed off: v${signed.version} sha256 ${signed.sha256} recorded in ${signed.ledger}\n  chronos publish will refuse any other archive`);
      } catch (e) {
        ok = false;
        signed = { error: e.message };
        log(`\n✗ could not record the sign-off: ${e.message}`);
      }
    }
  } finally {
    if (ok) fs.rmSync(work, { recursive: true, force: true });
    else log(`\n  the install tree is kept for inspection: ${work}`);
  }
  return { ok, results, work: ok ? null : work, signed };
}

module.exports = { run, pick, archives, compare, contents, libraries, verify, doctor, gate, tools, installFresh, simulateUpgrade, deviceEnv, signOff, approval, sha256, LEDGER, ARCHIVE, NEVER, TOOLS };
