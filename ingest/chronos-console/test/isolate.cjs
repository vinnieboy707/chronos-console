'use strict';
// Loaded before every test file: tests never reach your real portal or release service, and never touch this
// machine's own device key. A test that needs those points them at its own local stand-in.
const os = require('os'); const path = require('path'); const fs = require('fs');
if (!process.env.CHRONOS_RELEASE_BASE) process.env.CHRONOS_RELEASE_BASE = 'http://127.0.0.1:9/release'; // nothing listens on 9: refused at once
if (!process.env.CHRONOS_DEVICE_KEY) { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-test-device-')); process.env.CHRONOS_DEVICE_KEY = path.join(d, 'device.key'); }
for (const k of Object.keys(process.env)) if (/_WALLET_PRIVATE_KEY$/.test(k)) delete process.env[k]; // live Secrets must never leak into tests
// A bare PRIVATE_KEY is refused by the daemon on purpose (fail closed), so a shell that exports one makes every
// test file that loads the daemon fail at require time and the engine test wait for a scan that never starts.
// Tests run with no signing key at all: a test that needs one writes its own into its own temp keystore.
delete process.env.PRIVATE_KEY;
if (!process.env.CHRONOS_DISCOVER_TOKENS) process.env.CHRONOS_DISCOVER_TOKENS = '0'; // tests never reach the public token list
// the per-host day cap counts every Etherscan and Blockscout call, stand-ins included: tests count in a temp file, never
// in the device's own data/live/daycap.json, so a test run cannot spend the real day's allowance
require('../lib/daycap.cjs').shared({ file: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-test-daycap-')), 'daycap.json') });
