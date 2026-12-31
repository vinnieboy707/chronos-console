#!/usr/bin/env node
// PURPOSE: Termuxcheck real module or file in chronos-console.
'use strict';
// The real counterpart of test/termuxcheck.test.cjs: runs the real commands on a real Termux phone and prints what is missing for
// 24/7, with the one-line fix for each. It only READS: it starts, stops and changes nothing.
// Off a Termux device (the laptop, CI) it prints "skipped" and exits 0.
//   node lib/termuxcheck-real.cjs                      report
//   node lib/termuxcheck-real.cjs --json               the checks as JSON
//   node lib/termuxcheck-real.cjs --record phone-a.json
//        also saves the command outputs (sanitised: no environment variables, no .bashrc text, PM2 process names and
//        states only) so test/termuxcheck.test.cjs replays this phone from then on
// Exit: 0 nothing missing (some items may need checking by hand) · 1 something missing · 0 skipped (not Termux)
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const C = require('./termuxcheck.cjs');

const ENV_KEEP = ['TERMUX_VERSION', 'TERMUX_APK_RELEASE', 'TERMUX_APP__APK_RELEASE', 'PREFIX', 'HOME', 'PM2_HOME'];

function realDeps() {
  return {
    env: process.env, home: process.env.HOME,
    run: (cmd, args) => {
      const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'] });
      if (r.error) return { code: r.error.code === 'ENOENT' ? 127 : null, stdout: '', stderr: String(r.error.message || '') };
      return { code: r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
    },
    readFile: (f) => fs.readFileSync(f, 'utf8'),
    listDir: (d) => fs.readdirSync(d),
    mode: (f) => fs.statSync(f).mode,
  };
}

/** wrap deps so every answer is kept, sanitised, in the fixture format of test/termuxcheck-fixtures.cjs */
function recording(d) {
  const rec = { env: {}, cmds: {}, files: {}, dirs: {}, modes: {} };
  for (const k of ENV_KEEP) if (d.env[k] !== undefined) rec.env[k] = d.env[k];
  const keepJlist = (out) => { try { return JSON.stringify(C.jsonArray(out).map((a) => ({ name: a.name, pid: a.pid, pm2_env: { status: a.pm2_env && a.pm2_env.status, restart_time: a.pm2_env && a.pm2_env.restart_time } }))); } catch (_) { return ''; } };
  const w = {
    ...d,
    run: (cmd, args) => {
      const r = d.run(cmd, args); const key = [cmd, ...args].join(' ');
      rec.cmds[key] = { code: r.code, stdout: cmd === 'pm2' ? keepJlist(r.stdout) : String(r.stdout).slice(0, 4000), stderr: String(r.stderr || '').slice(0, 400) };
      if (cmd === 'dumpsys' && args[0] === 'power') rec.cmds[key].stdout = String(r.stdout).split('\n').filter((l) => /Wake Locks:|PARTIAL_WAKE_LOCK|Permission Denial/.test(l)).join('\n');
      return r;
    },
    readFile: (f) => {
      const t = d.readFile(f);
      if (f.endsWith('dump.pm2')) { try { rec.files[f] = JSON.stringify(JSON.parse(t).map((a) => ({ name: a.name }))); } catch (_) { rec.files[f] = ''; } }
      else if (f.endsWith('.bashrc')) rec.files[f] = t.includes(C.HOOK_START) ? C.HOOK_START + '\n' : '';
      else rec.files[f] = t.slice(0, 2000); // boot scripts
      return t;
    },
    listDir: (p) => { const x = d.listDir(p); rec.dirs[p] = x; return x; },
    mode: (f) => { const m = d.mode(f); rec.modes[f] = m; return m; },
  };
  return { deps: w, rec };
}

function main(argv) {
  if (!C.isTermux(process.env)) { process.stdout.write('termux-24x7 real check: not running inside Termux, skipped (run it in Termux on each phone).\n'); return 0; }
  const ri = argv.indexOf('--record'); const recFile = ri >= 0 ? argv[ri + 1] : null;
  const base = realDeps(); const r = recFile ? recording(base) : { deps: base };
  const checks = C.check(r.deps);
  if (argv.includes('--json')) process.stdout.write(JSON.stringify(checks, null, 2) + '\n');
  else process.stdout.write('◆ Chronos 24/7 check (read-only)\n\n' + C.report(checks) + '\n');
  if (recFile) {
    r.rec.expect = Object.fromEntries(checks.map((c) => [c.id, c.ok]));
    fs.mkdirSync(path.dirname(path.resolve(recFile)), { recursive: true });
    fs.writeFileSync(recFile, JSON.stringify(r.rec, null, 2) + '\n', { mode: 0o600 });
    process.stdout.write(`\nrecorded to ${recFile}: copy it into test/fixtures/termux-recorded/\n`);
  }
  return checks.some((c) => c.ok === false) ? 1 : 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { main, realDeps, recording };
