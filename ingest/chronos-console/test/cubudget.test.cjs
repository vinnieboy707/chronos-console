// PURPOSE: Cubudget.test module or file in chronos-console.
'use strict';
// The month's capacity budget (lib/cubudget.cjs): a scan is only run if the month can pay for it, and the spend is kept
// across restarts and rolled over on the 1st. The real counterpart is the provider's own usage page; the daemon's
// `chronos verify-real` cannot read a bill, so this is checked against the call counts it records.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { CuBudget, CU_PER_CALL, monthOf } = require('../lib/cubudget.cjs');

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cu-')), 'cu.json');
const at = (iso) => () => Date.parse(iso);

test('a scan may run while the month has room, and is refused once the cap is reached', () => {
  const b = new CuBudget({ cap: 100000, now: at('2026-11-10T00:00:00Z') });
  assert.strictEqual(b.canSpend(69000), true);
  b.spend('full', 69000);
  assert.strictEqual(b.remaining(), 31000);
  assert.strictEqual(b.canSpend(69000), false);
  assert.strictEqual(b.canSpend(2000), true);
});

test('spend is kept per kind, so the fast lane can be judged on its own cost', () => {
  const b = new CuBudget({ cap: 1000000, now: at('2026-11-10T00:00:00Z') });
  b.spend('full', 69000); b.spend('fast', 2000); b.spend('fast', 4000);
  const s = b.status();
  assert.deepStrictEqual([s.full.n, s.full.cu, s.fast.n, s.fast.cu], [1, 69000, 2, 6000]);
  assert.strictEqual(b.avg('fast'), 3000);
  assert.strictEqual(b.avg('full'), 69000);
  assert.strictEqual(b.avg('poke'), 69000); // anything but 'fast' is a full scan
});

test('the month rolls over on the 1st and a new month starts at zero', () => {
  let now = Date.parse('2026-11-30T23:59:00Z');
  const b = new CuBudget({ cap: 1000, now: () => now });
  b.spend('full', 900);
  assert.strictEqual(b.remaining(), 100);
  now = Date.parse('2026-12-01T00:01:00Z');
  assert.strictEqual(b.remaining(), 1000);
  assert.strictEqual(b.status().used, 0);
  assert.strictEqual(monthOf(now), '2026-12');
});

test('the spend survives a restart, and a file from another month is ignored', () => {
  const file = tmp();
  const b1 = new CuBudget({ cap: 100000, file, now: at('2026-11-10T00:00:00Z') });
  b1.spend('full', 69000);
  const b2 = new CuBudget({ cap: 100000, file, now: at('2026-11-11T00:00:00Z') });
  assert.strictEqual(b2.remaining(), 31000);
  const later = new CuBudget({ cap: 100000, file, now: at('2026-12-02T00:00:00Z') });
  assert.strictEqual(later.remaining(), 100000);
});

test('a cap of zero means no budget is enforced (a paid plan)', () => {
  const b = new CuBudget({ cap: 0, now: at('2026-11-10T00:00:00Z') });
  assert.strictEqual(b.canSpend(10 ** 9), true);
});

test('the fast lane gets its own share of the month, and full scans cannot borrow from it', () => {
  const b = new CuBudget({ cap: 1000000, pct: 0.3, now: at('2026-11-10T00:00:00Z') });
  assert.strictEqual(b.shareOf('fast'), 300000);
  assert.strictEqual(b.shareOf('full'), 700000);
  assert.strictEqual(b.canSpendKind('fast', 300000), true);
  b.spend('fast', 300000);
  assert.strictEqual(b.canSpendKind('fast', 2000), false);
  assert.strictEqual(b.canSpendKind('full', 69000), true); // the full share is untouched by the lane's spend
  assert.strictEqual(b.canSpend(800000), false); // the month as a whole still has 700k, so 800k is refused
});

test('the full-scan pace is stretched so its share lasts 30 days', () => {
  const b = new CuBudget({ cap: 30000000, pct: 0.3, now: at('2026-11-10T00:00:00Z') });
  assert.strictEqual(Math.floor(b.shareOf('full') / 69212), 303);
  assert.strictEqual(b.paceMs(69212), Math.ceil(2592000000 / 303));
  assert.ok(b.paceMs(69212) > 142 * 60000 && b.paceMs(69212) < 143 * 60000);
  // reserving nothing gives the 100-minute free-tier pace the setting already used
  const z = new CuBudget({ cap: 30000000, pct: 0, now: at('2026-11-10T00:00:00Z') });
  assert.ok(z.paceMs(69212) > 99 * 60000 && z.paceMs(69212) < 100 * 60000);
  assert.strictEqual(z.paceMs(0), 0);
});

test('the CU estimate of a scan is its call count times the price of a call', () => {
  assert.strictEqual(CU_PER_CALL, 26);
  assert.strictEqual(2662 * CU_PER_CALL, 69212); // the measured scan
});
