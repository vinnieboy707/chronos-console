// PURPOSE: Update reason.test module or file in chronos-console.
'use strict';
// A phone can sit on an old build and say only "nothing to download". The reason line now names why, read-only: a
// release base that is not the canonical service, a device the portal has not approved, automatic updates off — or
// simply that the published release is newer. A stale base is `not checked`, never `behind`: a build that is current
// would look stuck for the same reason, so the line fixes the base instead of accusing the build. Read-only throughout:
// it never downloads, installs or writes anything.
const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DV = require('../lib/device.cjs');
const CANONICAL = DV.CANONICAL_BASE;
const STALE = 'https://qpjbikkfkpzywyzanrgv.supabase.co/functions/v1/release';
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

function run(args, env = {}) {
  const clean = { ...process.env };
  for (const k of ['CHRONOS_RELEASE_BASE', 'SUPABASE_URL', 'CHRONOS_DEVICE_KEY']) delete clean[k];
  clean.CHRONOS_DEVICE_KEY = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'why-')), 'device.key');
  return spawnSync(process.execPath, ['bin/chronos.cjs', ...args], { cwd: ROOT, env: { ...clean, ...env }, encoding: 'utf8', timeout: 20000 });
}

test('a stale release base is named as the reason, with the command that fixes it', () => {
  const why = DV.behindReason({ mine: '2.9.23', latest: null, base: STALE });
  assert.match(why, /^not checked: /);
  assert.doesNotMatch(why, /behind/);
  assert.match(why, new RegExp(esc(STALE)));
  assert.match(why, /not the canonical service/);
  assert.match(why, new RegExp('chronos set CHRONOS_RELEASE_BASE ' + esc(CANONICAL)));
});

test('a build that is already current on a stale base is not called behind: the base is fixed, not the build', () => {
  const why = DV.behindReason({ mine: '2.9.61', latest: { version: '2.9.61' }, base: STALE });
  assert.match(why, /^not checked: /);
  assert.doesNotMatch(why, /behind/);
  assert.match(why, /this build v2\.9\.61 asks /);
  assert.match(why, /a build that is current looks stuck exactly the same way/);
  // and a base this device cannot even name is still just 'not checked', never 'behind'
  const none = DV.behindReason({ mine: '2.9.61', base: '' });
  assert.match(none, /^not checked: this build v2\.9\.61 asks \(no base\) /);
});

test('a current device on the canonical base says nothing', () => {
  assert.strictEqual(DV.behindReason({ mine: '2.9.60', latest: { version: '2.9.60' }, base: CANONICAL }), '');
  assert.strictEqual(DV.behindReason({ mine: '2.9.60', latest: { version: '2.9.59' }, base: CANONICAL }), '');
  assert.strictEqual(DV.behindReason({ mine: '2.9.60', latest: null, base: CANONICAL }), '');
});

test('a device behind on the canonical base is told why nothing installed it, and that chronos update will', () => {
  const auto = DV.behindReason({ mine: '2.9.23', latest: { version: '2.9.60' }, base: CANONICAL, autoUpdate: 'on' });
  assert.match(auto, /^behind v2\.9\.60 \(you have v2\.9\.23\): /);
  assert.match(auto, /run chronos update/);
  const off = DV.behindReason({ mine: '2.9.23', latest: { version: '2.9.60' }, base: CANONICAL, autoUpdate: 'off' });
  assert.match(off, /CHRONOS_AUTO_UPDATE=off/);
});

test('an unapproved device says it cannot check rather than claiming it is current', () => {
  const why = DV.behindReason({ mine: '2.9.23', latest: null, base: CANONICAL, approved: false });
  assert.match(why, /^not checked: /);
  assert.match(why, /not approved in your portal/);
});

test('update prints the reason line before it refuses a stale base, and downloads nothing', () => {
  const r = run(['update'], { CHRONOS_RELEASE_BASE: STALE });
  assert.strictEqual(r.status, 2);
  assert.match(r.stdout, new RegExp('not checked: this build v\\d+\\.\\d+\\.\\d+ asks ' + esc(STALE)));
  assert.doesNotMatch(r.stdout, /^  behind/m);
  assert.doesNotMatch(r.stdout, /already installed/);
});
