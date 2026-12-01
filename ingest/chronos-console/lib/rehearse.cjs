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
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const REPO = path.join(ROOT, '..', '..');
const ARCHIVE = /^chronos-console-(\d+\.\d+\.\d+)\.tgz$/;
// What a release must never carry: your settings, your data, installed libraries, logs.
const NEVER = /(^|\/)\.env$|(^|\/)data\/|(^|\/)node_modules\/|\.log$/;
// The suite's tools. The archive ships the runtime closure only (vendor/deps.tgz), so a device installs these with
// npm ci; here they are linked from the release tree and the run says so.
const TOOLS = ['ganache', 'solc', 'playwright', 'playwright-core'];
const ENV_KEPT = '# what the settings were before the upgrade\nCHRONOS_REHEARSE_KEPT=yes\n';
const DATA_KEPT = '{"kept":"through an upgrade"}\n';

/** 2.9.9 < 2.9.10: a version is three numbers, never a string */
const compare = (a, b) => {
  const A = String(a || '').split('.').map((x) => Number(x) || 0), B = String(b || '').split('.').map((x) => Number(x) || 0);
  for (let i = 0; i < 3; i++) if ((A[i] || 0) !== (B[i] || 0)) return (A[i] || 0) - (B[i] || 0);
  return 0;
};
const readText = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch (_) { return null; } };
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
    try { fs.symlinkSync(from, path.join(app, 'node_modules', t), 'dir'); linked.push(t); } catch (_) { /* the suite reports it */ }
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
  } finally {
    if (ok) fs.rmSync(work, { recursive: true, force: true });
    else log(`\n  the install tree is kept for inspection: ${work}`);
  }
  return { ok, results, work: ok ? null : work };
}

module.exports = { run, pick, archives, compare, contents, extract, versionOf, libraries, verify, doctor, gate, installer, tools, installFresh, simulateUpgrade, deviceEnv, ARCHIVE, NEVER, TOOLS };
