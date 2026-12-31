// PURPOSE: Pack exclusions.test module or file in chronos-console.
'use strict';
// chronos build: what may not travel inside the release. A settings backup (.env.bak-<timestamp>) is written next to
// the code by setup and holds live credentials; the packer named only .env and its three variants, so every archive
// from 2.9.22 to 2.9.79 shipped five of them. The rule is now every .env.<variant> except the *.example templates.
const test = require('node:test');
const assert = require('node:assert');
const { KEEP_OUT } = require('../lib/build.cjs');

const EXCLUDED = [
  '.env', '.env.local', '.env.production', '.env.development',
  '.env.bak-20261130-043752-419', '.env.save', '.env.old', '.env.orig', '.env.backup-1',
  'sub/.env', 'sub/.env.bak-20261128-033443',
  'node_modules/ethers/index.js', 'data/live/state.json', 'agent.log',
];
const SHIPPED = [
  '.env.example', '.env.scanner.example', 'env/.env.safe.example',
  'package.json', 'lib/build.cjs', 'POLICIES.md', 'contracts/v2/ChronosFlashArbV2.json',
];

test('a settings backup never travels inside the release', () => {
  for (const p of EXCLUDED) assert.ok(KEEP_OUT.test(p), `${p} must be kept out of the archive`);
});

test('the example templates and the code still ship', () => {
  for (const p of SHIPPED) assert.ok(!KEEP_OUT.test(p), `${p} must be packed`);
});

test('the names that leaked are the ones this pins', () => {
  // the five files found in every published archive, 2.9.22 through 2.9.79
  for (const f of ['20261128-033443', '20261128-033751', '20261129-173412-435', '20261129-174315-404', '20261130-043752-419']) {
    assert.ok(KEEP_OUT.test(`.env.bak-${f}`), `.env.bak-${f} must never be packed`);
  }
});
