// PURPOSE: Device base.test module or file in chronos-console.
'use strict';
// The release address must not depend on which database a device syncs to. It used to derive from SUPABASE_URL, so a
// phone whose .env named an older project asked that project for `latest` and never saw a newer release.
// strict-allow: unresolved — the -e script runs with cwd = the console root, where ./lib/device.cjs exists
const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const CANONICAL = 'https://cgahfflzotplqsanetbb.supabase.co/functions/v1/release';

function base(env) {
  const clean = { ...process.env, CHRONOS_DEVICE_KEY: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'devkey-')), 'k') };
  delete clean.SUPABASE_URL;
  delete clean.CHRONOS_RELEASE_BASE;
  const r = spawnSync(process.execPath, ['-e', "process.stdout.write(require('./lib/device.cjs').releaseBase())"], {
    cwd: ROOT, env: { ...clean, ...env }, encoding: 'utf8',
  });
  assert.strictEqual(r.status, 0, r.stderr);
  return r.stdout;
}

test('SUPABASE_URL never decides where releases come from', () => {
  assert.strictEqual(base({ SUPABASE_URL: 'https://qpjbikkfkpzywyzanrgv.supabase.co' }), CANONICAL);
});

test('the built-in release address is the project the installer is served from', () => {
  assert.strictEqual(base({}), CANONICAL);
});

test('CHRONOS_RELEASE_BASE still wins, for a self-hosted release service', () => {
  assert.strictEqual(base({ CHRONOS_RELEASE_BASE: 'https://example.test/functions/v1/release' }), 'https://example.test/functions/v1/release');
});
