// PURPOSE: Crashguard.test module or file in chronos-console.
'use strict';
// One global guard per process for the engine: the last installGlobalGuards() call owns fatal handling. A closed
// websocket connection left behind by a feed reconnect is logged and ignored (never fatal, never recorded as a crash);
// any other uncaught error or unhandled rejection is recorded through onFatal as the crash cause and exits 1 so the
// service manager restarts the engine. Before this guard, bin/chronos.cjs installed a generic guard first, so the
// daemon's benign filter and RM.onCrash never ran: every reconnect could crash the engine with no recorded cause.
// The guard module is read from CHRONOS_STRICT_FILE when set so a red proof can point it at the old guard.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const STRICT = path.resolve(process.env.CHRONOS_STRICT_FILE || path.join(__dirname, '..', 'lib', 'strict.cjs'));

function runChild(body) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-guard-'));
  const file = path.join(dir, 'child.cjs');
  fs.writeFileSync(file, body);
  const r = spawnSync(process.execPath, [file], { encoding: 'utf8', timeout: 8000, env: { ...process.env, CHRONOS_STRICT_FILE: STRICT, GUARD_TMP: dir } });
  return { ...r, dir };
}

test('the latest guard owns the process: a closed-connection rejection is logged and ignored, never fatal', () => {
  const r = runChild(`
    const STRICT = require(process.env.CHRONOS_STRICT_FILE);
    const fs = require('fs'); const path = require('path');
    STRICT.installGlobalGuards({ log: (m) => console.log('first:' + m), exit: () => process.exit(41) });
    STRICT.installGlobalGuards({
      benign: () => true,
      onFatal: () => fs.writeFileSync(path.join(process.env.GUARD_TMP, 'fatal.txt'), 'called'),
      log: (m) => console.log('second:' + m),
      exit: () => process.exit(42),
    });
    Promise.reject(new Error('WebSocket was closed before the connection was established'));
    setTimeout(() => { console.log('ALIVE'); process.exit(0); }, 80);
  `);
  assert.strictEqual(r.status, 0, `benign closed-connection rejection must not exit; status=${r.status} stdout=${r.stdout} stderr=${r.stderr}`);
  assert.match(r.stdout, /ALIVE/);
  assert.match(r.stdout, /ignored/);
  assert.strictEqual(fs.existsSync(path.join(r.dir, 'fatal.txt')), false, 'a benign rejection is not a crash');
});

test('a real uncaught error is recorded through onFatal and exits 1 for the service manager to restart', () => {
  const r = runChild(`
    const STRICT = require(process.env.CHRONOS_STRICT_FILE);
    const fs = require('fs'); const path = require('path');
    STRICT.installGlobalGuards({ log: () => {}, exit: (c) => process.exit(c) });
    STRICT.installGlobalGuards({
      benign: () => false,
      onFatal: (e) => fs.writeFileSync(path.join(process.env.GUARD_TMP, 'fatal.txt'), String(e && e.message)),
      log: () => {},
      exit: (c) => process.exit(c),
    });
    Promise.reject(new TypeError('x is undefined at scan'));
    setTimeout(() => process.exit(0), 500);
  `);
  assert.strictEqual(r.status, 1, `a real fault must exit 1; status=${r.status} stdout=${r.stdout} stderr=${r.stderr}`);
  const fatalFile = path.join(r.dir, 'fatal.txt');
  assert.strictEqual(fs.existsSync(fatalFile), true, 'the crash cause reached onFatal (recorded in data/live/starts.json)');
  assert.match(fs.readFileSync(fatalFile, 'utf8'), /x is undefined at scan/);
});

test('the engine wiring installs one guard: daemon.cjs does not add its own, and the daemon entry routes benign errors and the crash cause', () => {
  const bin = fs.readFileSync(path.join(__dirname, '..', 'bin', 'chronos.cjs'), 'utf8');
  const daemon = fs.readFileSync(path.join(__dirname, '..', 'lib', 'daemon.cjs'), 'utf8');
  assert.ok(!/installGlobalGuards\s*\(/.test(daemon), 'lib/daemon.cjs must not install a second global guard');
  const entry = bin.slice(bin.indexOf("case 'daemon':"), bin.indexOf("case 'autopilot':"));
  assert.match(entry, /installGlobalGuards\s*\(\s*\{/, 'the daemon entry installs its guard before requiring daemon.cjs');
  assert.match(entry, /benign\s*:/, 'the daemon guard names the benign closed-connection filter');
  assert.match(entry, /onFatal\s*:/, 'the daemon guard records the crash cause through onFatal');
  assert.ok(!/process\.on\('uncaughtException',\s*guard\)/.test(entry), 'no duplicate uncaughtException listener after the guard');
});
