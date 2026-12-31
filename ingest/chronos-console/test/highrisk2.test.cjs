// PURPOSE: Highrisk2.test module or file in chronos-console.
'use strict';
// The untested program, group "acts or refuses", second slice: the paths that talk to the release service, size a
// gas bill, read a threshold, or unpack an archive. Each one either refuses by name or hands back a value that a
// later decision depends on; none of them reaches the network, because test/isolate.cjs points the release base at
// a closed port, so "cannot reach" is the case proven here.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const DV = require('../lib/device.cjs');
const R = require('../lib/rehearse.cjs');
const T = require('../lib/thresholds.cjs');
const E = require('../lib/engine.cjs');

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));

test('device: the engine name is the host, and a host called localhost gets this device\'s own four characters', () => {
  assert.strictEqual(DV.engineName('box.example'), 'box.example', 'a real host name is used as it is');
  const n = DV.engineName('localhost');
  assert.match(n, /^localhost-(>|[A-Z2-9]{4}|device)$/, 'every phone reports localhost, so the name is made unique');
});

test('device: with the release service unreachable, latest, executors and download refuse instead of inventing a result', async () => {
  await assert.rejects(DV.latest('2.9.84'), /./, 'no answer from the service is an error, not an empty version');
  await assert.rejects(DV.executors(), /./);
  await assert.rejects(DV.download('2.9.84', path.join(tmp('chronos-dl-'), 'a.tgz')), /./);
});

test('thresholds: a value comes from the environment first, then the file, and a missing one stays undefined', () => {
  const dir = tmp('chronos-thr-');
  const file = path.join(dir, '.env');
  fs.writeFileSync(file, 'GO_MIN_EPISODES=7\nGO_MIN_USD_PER_DAY=12.5\nMEASURE_INTERVAL_SEC=45\nPOLICY_T1_TAX_BPS=2500\n');
  const saved = { ...process.env };
  try {
    for (const k of ['GO_MIN_EPISODES', 'GO_MIN_USD_PER_DAY', 'MEASURE_INTERVAL_SEC', 'POLICY_T1_TAX_BPS', 'TUI_REFRESH_SEC']) delete process.env[k];
    const t = T.readThresholds(file);
    assert.strictEqual(t.GO_MIN_EPISODES, 7); assert.strictEqual(t.GO_MIN_USD_PER_DAY, 12.5);
    assert.strictEqual(t.interval, 45); assert.strictEqual(t.taxBps, 2500);
    assert.strictEqual(t.GO_MIN_DISTINCT_BLOCKS, undefined, 'an unset threshold is not a zero');
    process.env.GO_MIN_EPISODES = '3';
    assert.strictEqual(T.readThresholds(file).GO_MIN_EPISODES, 3, 'the environment wins over the file');
    assert.strictEqual(T.readThresholds(path.join(dir, 'missing')).interval, 20, 'the default interval is twenty seconds');
  } finally {
    process.env = saved;
  }
});

test('engine: the gas bill in dollars is price × units × the ether price, and nothing else', () => {
  assert.ok(Math.abs(E.gasCostUsd({ gasPriceWei: 10n ** 9n, gasUnits: 21000, ethUsd: 2000 }) - 0.042) < 1e-12, '21 000 gas at 1 gwei and $2 000 is 4.2 cents');
  assert.strictEqual(E.gasCostUsd({ gasPriceWei: 0n, gasUnits: 100000, ethUsd: 3000 }), 0);
});

test('rehearse: an archive with no vendor bundle says so, and a bundle unpacks into the app it is given', () => {
  const app = tmp('chronos-app-');
  const noBundle = R.libraries(app);
  assert.strictEqual(noBundle.ok, false);
  assert.match(noBundle.detail, /carries no vendor\/deps\.tgz/);
  // a real bundle: one small module, made with tar exactly as vendor/build-deps.sh does
  const src = tmp('chronos-src-');
  fs.mkdirSync(path.join(src, 'probe'), { recursive: true });
  fs.writeFileSync(path.join(src, 'probe', 'package.json'), '{"name":"probe","version":"1.0.0"}\n');
  fs.mkdirSync(path.join(app, 'vendor'), { recursive: true });
  execFileSync('tar', ['-czf', path.join(app, 'vendor', 'deps.tgz'), '-C', src, 'probe']);
  const ok = R.libraries(app);
  assert.strictEqual(ok.ok, true);
  assert.ok(fs.existsSync(path.join(app, 'node_modules', 'probe', 'package.json')), 'the bundle lands in node_modules');
});

test('rehearse: tools links only what the archived app is missing, and leaves a present tool alone', () => {
  const app = tmp('chronos-tools-');
  fs.mkdirSync(path.join(app, 'node_modules'), { recursive: true });
  const linked = R.tools(app);
  assert.ok(Array.isArray(linked));
  const again = R.tools(app);
  assert.deepStrictEqual(again, [], 'a second run has nothing left to link');
});
