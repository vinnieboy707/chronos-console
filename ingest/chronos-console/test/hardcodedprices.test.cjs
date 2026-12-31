// PURPOSE: Hardcodedprices.test module or file in chronos-console.
'use strict';
// Tests for lib/scan-hardcoded-prices.cjs on a small fixture tree (written to a temp dir), plus its CLI exit code and the
// release gate's hardcoded-prices step, which runs the same scan on this checkout.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const S = require('../lib/scan-hardcoded-prices.cjs');

function tree(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'scan-fx-'));
  for (const [f, body] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), body); }
  return root;
}

test('finds named price constants and 1e8-scaled price literals, with file:line and class', () => {
  const root = tree({
    'lib/a.cjs': ["const ETH_PRICE = 3000;", "const cfg = { ethUsd: 2500.5 };", "let wethPriceUsd = 1999", "const P8 = { weth: 245000000000n }; // usd x 1e8"].join('\n'),
    'test/b.test.cjs': "const px = { assetPrice8: 100000000n, ethPrice8: 200000000000n };\n",
  });
  const hits = S.scan(root);
  const at = (f, l) => hits.filter((h) => h.file === f && h.line === l);
  assert.deepStrictEqual(at('lib/a.cjs', 1).map((h) => [h.name, h.usd, h.class]), [['ETH_PRICE', 3000, 'production']]);
  assert.deepStrictEqual(at('lib/a.cjs', 2).map((h) => [h.name, h.usd]), [['ethUsd', 2500.5]]);
  assert.deepStrictEqual(at('lib/a.cjs', 3).map((h) => h.name), ['wethPriceUsd']);
  assert.deepStrictEqual(at('lib/a.cjs', 4).map((h) => [h.kind, h.usd]), [['possible', 2450]]);
  assert.deepStrictEqual(at('test/b.test.cjs', 1).map((h) => [h.name, h.usd, h.class]), [['assetPrice8', 1, 'test'], ['ethPrice8', 2000, 'test']]);
});

test('does not flag unit conversions, gas prices, caps, thresholds or non-price dollar amounts', () => {
  const root = tree({
    'lib/c.cjs': [
      'const usd = Number(raw) / 1e8;', 'const w = BigInt(Math.floor(usd * 1e8));', 'const x = (a * 100000000n) / b;',
      'const cfg = { gasPriceWei: 20000000n, maxUsd: 25000, GO_MIN_USD_PER_DAY: 5, premiumUsd: 2.5, callUsd: 0.02 };',
      'const ethUsd = Number(weth.price8) / 1e8;', 'if (price8 === 0n) throw new Error("no price");',
    ].join('\n'),
  });
  assert.deepStrictEqual(S.scan(root), []);
});

test('skips node_modules and vendor', () => {
  const root = tree({ 'node_modules/x/index.js': 'const ethUsd = 3000;', 'vendor/y.cjs': 'const ethUsd = 3000;' });
  assert.deepStrictEqual(S.scan(root), []);
});

test('CLI exits 1 on a production hit (default), 0 when only tests have them', () => {
  const cli = path.join(__dirname, '..', 'lib', 'scan-hardcoded-prices.cjs');
  const prod = tree({ 'lib/a.cjs': 'const ethUsd = 3000;' });
  const onlyTest = tree({ 'test/a.test.cjs': 'const ethUsd = 3000;' });
  assert.strictEqual(spawnSync(process.execPath, [cli, prod]).status, 1);
  assert.strictEqual(spawnSync(process.execPath, [cli, onlyTest]).status, 0);
  assert.strictEqual(spawnSync(process.execPath, [cli, onlyTest, '--fail-on=any']).status, 1);
  const j = JSON.parse(spawnSync(process.execPath, [cli, prod, '--json'], { encoding: 'utf8' }).stdout);
  assert.strictEqual(j[0].file, 'lib/a.cjs'); assert.strictEqual(j[0].line, 1);
});

test('this checkout: no hardcoded USD price in production code (the release gate hardcoded-prices step runs the same scan)', () => {
  const prod = S.scan(path.join(__dirname, '..')).filter((h) => h.class === 'production');
  assert.deepStrictEqual(prod.map((h) => `${h.file}:${h.line} ${h.name || h.kind}`), []);
});

test('the release gate step reports exactly what the scan finds in production code, and passes only on none', () => {
  const G = require('../lib/releasegate.cjs');
  const step = G.STEPS.find((x) => x[0] === 'hardcoded-prices');
  assert.ok(step, 'the release gate has a hardcoded-prices step');
  const prod = S.scan(path.join(__dirname, '..')).filter((h) => h.class === 'production');
  const r = step[2]();
  assert.strictEqual(r.ok, prod.length === 0, r.detail);
  if (prod.length) assert.ok(r.detail.startsWith(`${prod[0].file}:${prod[0].line} `), r.detail);
  else assert.match(r.detail, /^0 in production code/);
});

test('the release gate step fails on a production price constant, names it, and passes on a tree whose only prices are in tests', () => {
  const { hardcodedPrices } = require('../lib/releasegate.cjs');
  const bad = hardcodedPrices(tree({ 'lib/a.cjs': 'const x = 1;\nconst ethUsd = 3000;\n', 'test/a.test.cjs': 'const ethUsd = 2000;' }));
  assert.strictEqual(bad.ok, false); assert.strictEqual(bad.detail, 'lib/a.cjs:2 ethUsd 3000'); assert.ok(bad.fix);
  const good = hardcodedPrices(tree({ 'lib/a.cjs': 'const ethUsd = Number(w.price8) / 1e8;', 'test/a.test.cjs': 'const ethUsd = 2000;' }));
  assert.deepStrictEqual([good.ok, good.detail], [true, '0 in production code (1 in tests, which are stand-ins)']);
  const none = hardcodedPrices(path.join(os.tmpdir(), 'no-such-tree-' + process.pid));
  assert.strictEqual(none.ok, false, 'a scan that cannot run is a failure, never a pass'); assert.match(none.detail, /did not run/);
});
