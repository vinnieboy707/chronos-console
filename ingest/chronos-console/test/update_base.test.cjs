// PURPOSE: Update base.test module or file in chronos-console.
'use strict';
// A stale SUPABASE_URL once made `chronos update` ask an old project for `latest` and report "nothing newer" while
// releases piled up elsewhere. The command now says which base it is using, and refuses to run on any other.
const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DV = require('../lib/device.cjs');
const CANONICAL = DV.CANONICAL_BASE;

function run(args, env = {}) {
  const clean = { ...process.env };
  for (const k of ['CHRONOS_RELEASE_BASE', 'SUPABASE_URL', 'CHRONOS_DEVICE_KEY']) delete clean[k];
  clean.CHRONOS_DEVICE_KEY = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'upd-')), 'device.key');
  return spawnSync(process.execPath, ['bin/chronos.cjs', ...args], { cwd: ROOT, env: { ...clean, ...env }, encoding: 'utf8', timeout: 20000 });
}

test('the canonical base is recognised, with or without a trailing slash', () => {
  assert.strictEqual(DV.isCanonical(CANONICAL), true);
  assert.strictEqual(DV.isCanonical(CANONICAL + '/'), true);
  assert.strictEqual(DV.isCanonical('https://qpjbikkfkpzywyzanrgv.supabase.co/functions/v1/release'), false);
  assert.strictEqual(DV.isCanonical(''), false);
  assert.strictEqual(DV.isCanonical(undefined), false);
});

test('update prints the base it uses and refuses a stale one without downloading anything', () => {
  const stale = 'https://qpjbikkfkpzywyzanrgv.supabase.co/functions/v1/release';
  const r = run(['update'], { CHRONOS_RELEASE_BASE: stale });
  assert.strictEqual(r.status, 2, 'a non-canonical base must not proceed');
  assert.match(r.stdout, /release base: https:\/\/qpjbikkfkpzywyzanrgv/);
  assert.match(r.stdout, /not the canonical release project/);
  assert.match(r.stdout, /CHRONOS_RELEASE_BASE/, 'the message must say how to fix it');
  assert.doesNotMatch(r.stdout, /already installed/, 'nothing may be installed or downloaded');
});

test('a SUPABASE_URL pointing at an old project cannot change the base update uses', () => {
  const r = run(['update'], { SUPABASE_URL: 'https://qpjbikkfkpzywyzanrgv.supabase.co' });
  assert.match(r.stdout, new RegExp('release base: ' + CANONICAL.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')));
});

test('--force-base is the explicit way to use your own release service', () => {
  const own = 'https://example.test/functions/v1/release';
  const r = run(['update', '--force-base'], { CHRONOS_RELEASE_BASE: own });
  assert.match(r.stdout, /release base: https:\/\/example\.test/);
  assert.notStrictEqual(r.status, 2, 'an explicit override must not be refused by the guard');
  assert.ok(!/not the canonical release project/.test(r.stdout));
});
