'use strict';
// Policy: no hard-coded prices (docs/PRICES.md). lib/pricepolicy.cjs finds every numeric literal near a price-like name
// in lib/, bin/, tui/ and server/; each must be a reviewed exception in lib/pricepolicy-allow.json, with its reason.
// This test fails on a finding that is not allowlisted, on an allowlist entry that matches nothing (stale), and on an
// entry with no reason. The release gate runs it (step "prices"). Real counterpart of the prices themselves:
// chronos verify-real price-feeds-live.
const test = require('node:test');
const assert = require('node:assert');
const PP = require('../lib/pricepolicy.cjs');

test('no hard-coded price: every price-looking literal in the shipped code is a reviewed exception with a reason', () => {
  const a = PP.audit();
  assert.ok(a.findings.length > 50, 'the scanner sees the code (it found ' + a.findings.length + ')');
  assert.deepStrictEqual(a.unallowed.map((f) => `${f.file}:${f.line} ${f.value} (${f.role}, near ${f.name}): ${f.text.slice(0, 120)}`), [], 'read these from a live feed (lib/pricefeed.cjs) or, if it is truly not a price, add a reviewed entry with its reason to lib/pricepolicy-allow.json');
  assert.deepStrictEqual(a.unused.map((e) => JSON.stringify(e)), [], 'stale allowlist entries: remove them');
  assert.deepStrictEqual(a.noReason.map((e) => JSON.stringify(e)), [], 'every allowlist entry needs a reason');
});

test('the scanner catches a constant price, a price fallback and a gas price fallback; comments and prose are not code', () => {
  const src = [
    'const ethUsd = 3000;',
    'const px = { price8: 300000000000n };',
    'const p = a.price8 || 165000000000n;',
    'const g = BigInt(rc.gasPrice || 0n);',
    "const q = opt('ETH_PRICE_USD', 3000, 1, 1e6);",
    "const s = { gasPriceGwei: '0.01' };",
    'const w = weth ? weth.price8 : 200000000000n;',
    '// ETH = 3000 is only a comment',
    "log('ETH was 3000 yesterday');",
    'const decimals = 18; const t = addr.slice(0, 8); const u = amountUsd.toFixed(2);',
    'const x = price[0];',
  ].join('\n');
  const f = PP.scanText(src);
  const lines = [...new Set(f.map((x) => x.line))];
  assert.deepStrictEqual(lines, [1, 2, 3, 4, 5, 6, 7], JSON.stringify(f));
  assert.strictEqual(f.find((x) => x.line === 3).role, 'fallback');
  assert.strictEqual(f.find((x) => x.line === 4).role, 'fallback');
  // the global exceptions (zero guards, unit constants) never cover one of these
  const allow = PP.loadAllow().filter((e) => e.file === '*');
  const planted = f.map((x) => ({ ...x, file: 'lib/planted.cjs' })).filter((x) => !(x.line === 5 && x.value !== '3000'));
  assert.deepStrictEqual(planted.filter((x) => allow.some((e) => PP.covers(e, x))).map((x) => x.line), [], 'a planted price is not hidden by a global exception');
  assert.strictEqual(PP.scanText('if (a.price8 > 0n) ok();')[0].role, 'compare');
  assert.strictEqual(PP.scanText('const usd = Number(raw * price8) / 1e8;')[0].role, 'arith');
});

test('the guard objects to a stale entry, an entry without a reason and an unlisted finding', () => {
  const allow = PP.loadAllow();
  const stale = PP.audit({ allow: [...allow, { file: 'lib/engine.cjs', value: '31337', reason: 'a planted stale entry for this test' }] });
  assert.strictEqual(stale.unused.length, 1);
  const bare = PP.audit({ allow: [...allow.slice(0, -1), { ...allow[allow.length - 1], reason: '' }] });
  assert.strictEqual(bare.noReason.length, 1);
  const missing = PP.audit({ allow: allow.filter((e) => !(e.file === 'lib/config.cjs' && /PRICE_MAX_AGE/.test(e.name || ''))) });
  assert.ok(missing.unallowed.some((f) => f.file === 'lib/config.cjs' && f.value === '90000'), 'removing an entry surfaces its findings');
});
