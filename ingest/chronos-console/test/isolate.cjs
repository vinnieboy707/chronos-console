// PURPOSE: Isolate module or file in chronos-console.
'use strict';
// Loaded before every test file: tests never reach your real portal or release service, and never touch this
// machine's own device key. A test that needs those points them at its own local stand-in.
const os = require('os'); const path = require('path'); const fs = require('fs');
if (!process.env.CHRONOS_RELEASE_BASE) process.env.CHRONOS_RELEASE_BASE = 'http://127.0.0.1:9/release'; // nothing listens on 9: refused at once
// Every process gets its own device key, always. `node --require ./test/isolate.cjs --test` loads this file in the
// runner too, and the runner's environment is every test file's, so a key set only when none was set was ONE key shared
// by every file running at once: test/sync.test.cjs takes it away to prove an unenrolled device sends nothing, and a
// file posting at that moment (test/syncbatch.test.cjs) failed "not enrolled", backed off and counted 1,801 calls, not
// 1,872. A key set outside the tests is this machine's own, and tests never touch it, so it is never used here either.
{ const d = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-test-device-')); process.env.CHRONOS_DEVICE_KEY = path.join(d, 'device.key'); }
for (const k of Object.keys(process.env)) if (/_WALLET_PRIVATE_KEY$/.test(k)) delete process.env[k]; // live Secrets must never leak into tests
// A bare PRIVATE_KEY is refused by the daemon on purpose (fail closed), so a shell that exports one makes every
// test file that loads the daemon fail at require time and the engine test wait for a scan that never starts.
// Tests run with no signing key at all: a test that needs one writes its own into its own temp keystore.
delete process.env.PRIVATE_KEY;
if (!process.env.CHRONOS_DISCOVER_TOKENS) process.env.CHRONOS_DISCOVER_TOKENS = '0'; // tests never reach the public token list
// the per-host day cap counts every Etherscan and Blockscout call, stand-ins included: tests count in a temp file, never
// in the device's own data/live/daycap.json, so a test run cannot spend the real day's allowance
require('../lib/daycap.cjs').shared({ file: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-test-daycap-')), 'daycap.json') });
// A test file's results travel to `node --test` over this child's stdout, a socket on POSIX where Node writes without
// blocking. `chronos test` runs with --test-force-exit, and the runner passes it to every child: once the last test
// ends, the child calls process.exit() without waiting for that socket to drain. When the runner is busy and stops
// reading for a moment, the last results are still queued in the child, the exit throws them away, the child still
// exits 0, and the file reports fewer tests than it declares (test/console.test.cjs lost its last 6 to 8 this way).
// Blocking writes leave nothing queued at exit: a write returns once the bytes are in the socket.
for (const s of [process.stdout, process.stderr]) {
  if (!s.isTTY && s._handle && typeof s._handle.setBlocking === 'function') s._handle.setBlocking(true);
}
