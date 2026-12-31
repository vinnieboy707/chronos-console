// PURPOSE: Goapi.test module or file in chronos-console.
'use strict';
// go.sh's Termux:API warning: the app counts as installed when the env var is set OR a bounded battery read answers.
// Stand-in: fakeTermuxBins (a fake termux-battery-status); its real counterpart is checked by verify-real 'termux-api-app'.
const test = require('node:test'); const assert = require('node:assert');
const fs = require('fs'); const path = require('path'); const os = require('os'); const { execFileSync } = require('child_process');
const line = fs.readFileSync(path.join(__dirname, '..', 'go.sh'), 'utf8').split('\n').find((l) => l.includes('the Termux:API app is not installed'));
function run(env, fake) {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'goapi-'));
  if (fake) { fs.writeFileSync(path.join(bin, 'termux-battery-status'), `#!/bin/sh\n${fake}\n`); fs.chmodSync(path.join(bin, 'termux-battery-status'), 0o755); }
  const sys = ['/usr/bin', '/bin'].join(':');
  return execFileSync('bash', ['--norc', '--noprofile', '-c', line], { env: { PATH: `${bin}:${sys}`, ...env }, encoding: 'utf8' });
}
test('go.sh: no false "Termux:API not installed" when the app answers without TERMUX_API_VERSION (Google Play build)', () => {
  assert.ok(line, 'the warning line is in go.sh');
  assert.strictEqual(run({}, 'echo \'{"percentage":33}\''), '', 'answers → no warning');
  assert.strictEqual(run({ TERMUX_API_VERSION: '0.53' }, null), '', 'env var set → no warning');
  assert.match(run({}, null), /Termux:API app is not installed/, 'no command at all → warning');
  assert.match(run({}, 'exit 1'), /Termux:API app is not installed/, 'command fails → warning');
});
