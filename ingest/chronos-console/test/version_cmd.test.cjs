// PURPOSE: Version cmd.test module or file in chronos-console.
'use strict';
// The runbook and every support step tell people to run `chronos version`; it must exist and name this build.
const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('child_process');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const expected = require('../package.json').version;

test('chronos version prints the version in package.json', () => {
  for (const flag of ['version', '--version']) {
    const r = spawnSync(process.execPath, ['bin/chronos.cjs', flag], { cwd: ROOT, encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(r.stdout.trim(), `chronos v${expected}`);
  }
});
