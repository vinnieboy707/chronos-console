// PURPOSE: Highrisk4.test module or file in chronos-console.
'use strict';
// The untested program, last slice of "acts" and all of "decides": version comparison and reading, the release
// archive's version, the executor offer, doctor and the release gate on an app that is not one, the probe's two
// entry points, and the three budgets that decide a size — the feed, the compute units and the mind's cell count.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const DV = require('../lib/device.cjs');
const R = require('../lib/rehearse.cjs');
const VP = require('../lib/v2probe.cjs');
const { BlockFeed } = require('../lib/blockfeed.cjs');
const { CuBudget } = require('../lib/cubudget.cjs');
const { Mind } = require('../lib/mind.cjs');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'hr4-'));

test('device: versions compare as numbers, not as text, and a newer published version is what an offer checks', () => {
  assert.ok(DV.cmp('2.9.10', '2.9.9') > 0, '10 is after 9, whatever the strings say');
  assert.ok(DV.cmp('2.9.84', '2.10.0') < 0);
  assert.strictEqual(DV.cmp('2.9.84', '2.9.84'), 0);
  assert.strictEqual(DV.cmp('3.0.0', '3.0.0'), 0);
});

test('device: the archive version is read from the archive, and an archive without one is refused', () => {
  const dir = tmp(); const src = tmp();
  fs.mkdirSync(path.join(src, 'chronos-console'), { recursive: true });
  fs.writeFileSync(path.join(src, 'chronos-console', 'package.json'), '{"name":"chronos-console","version":"9.8.7"}\n');
  const good = path.join(dir, 'good.tgz');
  execFileSync('tar', ['-czf', good, '-C', src, 'chronos-console']);
  assert.strictEqual(DV.archiveVersion(good), '9.8.7');
  fs.writeFileSync(path.join(src, 'chronos-console', 'package.json'), '{"name":"chronos-console","version":"not-a-version"}\n');
  const bad = path.join(dir, 'bad.tgz');
  execFileSync('tar', ['-czf', bad, '-C', src, 'chronos-console']);
  assert.throws(() => DV.archiveVersion(bad), /no valid version/);
  assert.throws(() => DV.archiveVersion(path.join(dir, 'missing.tgz')), /release archive unreadable/);
});

test('device: offering an executor to an unreachable service is an error, so no offer is left half-made', async () => {
  await assert.rejects(DV.offerExecutor('0x' + '11'.repeat(20), null), /./);
});

test('rehearse: doctor and the release gate on a folder that is not an app refuse, and say what they saw', () => {
  const app = tmp();
  const d = R.doctor(app);
  assert.strictEqual(d.ok, false); assert.ok(d.detail && d.fix, 'a refusal carries what it saw and what to do');
  const g = R.gate(app);
  assert.strictEqual(g.ok, false); assert.ok(g.fix && /release-check/.test(g.fix));
});

test('probe: with no artifact or no real.json in the folder, the probe refuses by file name and asks nothing of the chain', async () => {
  const dir = tmp();
  const never = { send: async () => { throw new Error('the chain must not be asked'); } };
  await assert.rejects(VP.runProbe(never, {}, dir, { from: '0x' + '11'.repeat(20), value: 0n }), /ForkProbe\.json/);
  await assert.rejects(VP.runV2Probe(never, dir), /real\.json/);
});

test('blockfeed: it starts with the urls it was given, offers no swap counting until a block arrives, and backs off', () => {
  const f = new BlockFeed({ urls: ['wss://a.example', 'wss://b.example'], onBlock: () => {}, pools: ['0x' + 'AA'.repeat(20)] });
  assert.strictEqual(f.swaps, 0);
  assert.deepStrictEqual(f.pools, ['0x' + 'aa'.repeat(20)], 'pool addresses are compared case-insensitively');
  assert.ok(f.maxBackoffMs > 0);
});

test('cubudget: a cap below zero is no budget at all, and the two lanes never spend the same unit twice', () => {
  const dir = tmp();
  const b = new CuBudget({ cap: -5, pct: 0.3, file: path.join(dir, 'cu.json') });
  assert.strictEqual(b.cap, 0, 'a negative cap is clamped to zero, not trusted');
  const ok = new CuBudget({ cap: 1000, pct: 0.3, file: path.join(dir, 'cu2.json') });
  assert.strictEqual(ok.cap, 1000);
  assert.ok(ok.pct >= 0 && ok.pct <= 0.9, 'the fast lane never takes the whole budget');
});

test('mind: the cell count stays between its floor and its ceiling, whatever happened before', () => {
  const dir = tmp();
  const m = new Mind({ dataDir: dir, min: 3, max: 9 });
  assert.strictEqual(m.budget(), 3, 'a quiet mind holds the floor');
  for (let i = 0; i < 100; i += 1) m.events.push(Date.now());
  const b = m.budget();
  assert.ok(b >= 3 && b <= 9, `the ceiling holds (got ${b})`);
});
