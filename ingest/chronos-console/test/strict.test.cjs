'use strict';
// Strict safety-net guards: every silent-failure class fails closed and is counted, never swallowed.
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../lib/strict.cjs');

test('mustParseJson throws with source + preview, never the full body', () => {
  assert.throws(() => S.mustParseJson('{bad', 'venues.json'), /invalid JSON in venues\.json/);
  assert.throws(() => S.mustParseJson(null, 'x'), /not text/);
  const big = 'x'.repeat(6 * 1024 * 1024);
  assert.throws(() => S.mustParseJson(big, 'big'), /over 5 MB/);
  assert.deepStrictEqual(S.mustParseJson('{"a":1}', 'ok'), { a: 1 });
});

test('mustReadJson distinguishes missing vs corrupt', async () => {
  const fs = require('fs'); const os = require('os'); const path = require('path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'strict-'));
  assert.throws(() => S.mustReadJson(path.join(dir, 'no.json'), 'probe'), /missing probe/);
  fs.writeFileSync(path.join(dir, 'bad.json'), '{bad');
  assert.throws(() => S.mustReadJson(path.join(dir, 'bad.json'), 'probe'), /invalid JSON in probe/);
  fs.writeFileSync(path.join(dir, 'ok.json'), '{"v":2}');
  assert.deepStrictEqual(S.mustReadJson(path.join(dir, 'ok.json'), 'probe'), { v: 2 });
});

test('raw signing keys fail closed', () => {
  assert.deepStrictEqual(S.findRawKeys({ ARB_RPC_URL: 'x', PAYOUT_WALLET_PRIVATE_KEY: '0xabc' }), ['PAYOUT_WALLET_PRIVATE_KEY']);
  assert.deepStrictEqual(S.findRawKeys({ GAS_WALLET_PRIVATE_KEY: 'k', TAX_RESERVE_WALLET_PRIVATE_KEY: 'k2' }).sort(), ['GAS_WALLET_PRIVATE_KEY', 'TAX_RESERVE_WALLET_PRIVATE_KEY']);
  assert.deepStrictEqual(S.findRawKeys({ PAYOUT_WALLET_ADDRESS: '0xabc' }), []);
  assert.throws(() => S.assertNoRawKeys({ PRIVATE_KEY: '0x123' }, 'test'), /refusing to run.*PRIVATE_KEY/);
  assert.strictEqual(S.assertNoRawKeys({ ARB_RPC_URL: 'x' }, 'test'), true);
});

test('suppressed failures are counted, never silent', () => {
  S.resetSuppressed();
  assert.strictEqual(S.noteSuppressed('daemon:notify', new Error('x')), 1);
  assert.strictEqual(S.noteSuppressed('daemon:notify', new Error('y')), 2);
  assert.deepStrictEqual(S.suppressedCounts(), { 'daemon:notify': 2 });
  S.resetSuppressed();
});

test('every lib file keeps its use-strict header', () => {
  const fs = require('fs'); const path = require('path');
  for (const d of ['lib', 'bin', 'tui']) {
    for (const f of fs.readdirSync(path.join(__dirname, '..', d)).filter((x) => x.endsWith('.cjs'))) {
      const head = fs.readFileSync(path.join(__dirname, '..', d, f), 'utf8').split('\n').slice(0, 5).join('\n');
      assert.match(head, /use strict/, `${d}/${f} lost its use-strict header`);
    }
  }
});

test('no empty catch blocks remain in daemon hot path', () => {
  const fs = require('fs'); const path = require('path');
  const s = fs.readFileSync(path.join(__dirname, '..', 'lib', 'daemon.cjs'), 'utf8');
  assert.ok(!s.includes('.catch(() => {})'), 'daemon still has silent .catch(()=>{})');
  assert.ok(s.includes("noteSuppressed('daemon:notify'"), 'silent notifies must be counted');
});

test('one run list: chronos test, npm test and every file on disk agree', () => {
  const fs = require('fs'); const path = require('path');
  const root = path.join(__dirname, '..');
  const M = require('./manifest.cjs').files;
  const bin = fs.readFileSync(path.join(root, 'bin', 'chronos.cjs'), 'utf8');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.match(bin, /test\/manifest\.cjs/, 'chronos test must read the one run list');
  assert.match(pkg.scripts.test, /chronos\.cjs test/, 'npm test must run the same suite, not a subset');
  const disk = fs.readdirSync(path.join(root, 'test')).filter((f) => f.endsWith('.test.cjs')).map((f) => 'test/' + f).sort();
  assert.deepStrictEqual(M.slice().sort(), disk, 'every test file on disk is in the run list, and nothing else');
  assert.strictEqual(new Set(M).size, M.length, 'no test file is listed twice');
});

test('bare JSON.parse sites fail with context', () => {
  const fs = require('fs'); const path = require('path');
  const checks = [
    ['lib/agentllm.cjs', 'not valid JSON'],
    ['lib/deploy.cjs', 'mustReadJson'],
    ['lib/docs.cjs', 'mustParseJson'],
    ['lib/device.cjs', 'release archive unreadable'],
    ['lib/v2probe.cjs', 'mustReadJson'],
    ['lib/live.cjs', 'mustReadJson'],
  ];
  for (const [f, mark] of checks) {
    const s = fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
    assert.ok(s.includes(mark), `${f} must fail closed with context (${mark})`);
  }
});
