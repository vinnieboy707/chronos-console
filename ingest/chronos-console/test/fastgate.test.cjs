// PURPOSE: Fastgate.test module or file in chronos-console.
'use strict';
// The swap gate on the fast lane (lib/fastgate.cjs): a swap the sequencer feed saw in one of your pools starts a fast
// re-check CHRONOS_FAST_MIN_GAP_MS (default 250) after the last one started, not before; a block or the timer keeps
// HOT_SCAN_MS; and the fast lane's own share of the month's CU still decides whether it may run at all. No stand-ins:
// the budget is the real lib/cubudget.cjs, the pause is real timers, and the daemon is read as it ships.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const FG = require('../lib/fastgate.cjs');
const CUB = require('../lib/cubudget.cjs');
const C = require('../lib/catalog.cjs');

const HOT_MS = 3000;

test('CHRONOS_FAST_MIN_GAP_MS: default 250, whole ms, below 100 counts as 100, above 60000 as 60000', () => {
  for (const raw of [undefined, null, '', '  ', 'abc', 'NaN']) assert.strictEqual(FG.gapMs(raw), 250, `unset or unreadable (${raw}) is the default`);
  assert.deepStrictEqual(['1', '50', '99', '100', '250', '300.4', '60000', '99999'].map(FG.gapMs), [100, 100, 100, 100, 250, 300, 60000, 60000]);
  assert.strictEqual(FG.gapMs(-5), 100, 'a negative gap is the floor, never zero');
  assert.deepStrictEqual([FG.DEFAULT_GAP_MS, FG.MIN_GAP_MS, FG.MAX_GAP_MS], [250, 100, 60000]);
});

test('a swap kick: the fast re-check may start 250 ms after the last one started, not 1 ms before', () => {
  const last = 1000, nextHot = last + HOT_MS;
  const at = (now) => FG.due({ now, swapKick: true, lastFastStart: last, gapMs: 250, nextHot });
  assert.strictEqual(at(1000), false);
  assert.strictEqual(at(1249), false, '249 ms after the last start is too soon');
  assert.strictEqual(at(1250), true, '250 ms after the last start it runs');
  assert.strictEqual(at(2000), true);
  assert.strictEqual(FG.due({ now: 5, swapKick: true, lastFastStart: 0, gapMs: 250, nextHot: 0 }), true, 'the first swap after start runs at once');
});

test('a new block starts the fast re-check at once; a timer tick still waits for HOT_SCAN_MS', () => {
  const last = 1000, nextHot = last + HOT_MS;
  const at = (now) => FG.due({ now, swapKick: false, blockKick: false, lastFastStart: last, gapMs: 250, nextHot });
  assert.strictEqual(at(1250), false, 'a timer tick waits for HOT_SCAN_MS');
  assert.strictEqual(at(3999), false);
  assert.strictEqual(at(4000), true, 'HOT_SCAN_MS after the last start the timer runs');
  // a block kick is due the very millisecond the new block arrives, even right after the last start
  assert.strictEqual(FG.due({ now: 1000, swapKick: false, blockKick: true, lastFastStart: last, gapMs: 250, nextHot }), true, 'a new block does not wait for HOT_SCAN_MS');
  assert.strictEqual(FG.due({ now: 1, swapKick: false, blockKick: true, lastFastStart: 1000, gapMs: 250, nextHot: 5000 }), true, 'nor for the swap gap');
  assert.strictEqual(FG.due({ now: 4000, swapKick: true, blockKick: false, lastFastStart: 3900, gapMs: 250, nextHot: 4000 }), true, 'a swap never makes a due run wait longer');
});

test('the fast lane\'s CU share is spent: no fast re-check, however the swap gate stands (the real budget)', () => {
  const budget = new CUB.CuBudget({ cap: 10000, pct: 0.3, file: null }); // fast share 3000 CU, full share 7000
  const gate = { now: 1250, swapKick: true, lastFastStart: 1000, gapMs: 250, nextHot: 4000 };
  assert.strictEqual(FG.allowed({ ...gate, canSpend: budget.canSpendKind('fast', 2000) }), true, 'with the share left it runs');
  budget.spend('fast', 2000);
  assert.strictEqual(budget.canSpendKind('fast', 2000), false, '1000 CU left of the fast share is less than one re-check');
  assert.strictEqual(FG.allowed({ ...gate, canSpend: budget.canSpendKind('fast', 2000) }), false, 'a spent share stops the swap gate too');
  assert.strictEqual(budget.canSpendKind('full', 2000), true, 'the full scans keep their own share');
  assert.strictEqual(budget.shareOf('fast'), 3000, 'nothing here widened the share');
  assert.strictEqual(FG.allowed({ ...gate, now: 1249, canSpend: true }), false, 'and a paid-for run still waits for the gap');
});

test('the setting is in the catalog with the range the engine applies, and documented', () => {
  const s = C.SETTINGS.find((x) => x.key === 'CHRONOS_FAST_MIN_GAP_MS');
  assert.ok(s, 'CHRONOS_FAST_MIN_GAP_MS is one of your settings');
  assert.deepStrictEqual([s.group, s.min, s.max, s.int, s.suggest], ['Scanner', FG.MIN_GAP_MS, FG.MAX_GAP_MS, true, String(FG.DEFAULT_GAP_MS)]);
  assert.match(s.what, /sequencer feed/); assert.match(s.what, /CHRONOS_FAST_BUDGET_PCT/);
  assert.strictEqual(C.checkSetting(s, '250'), null);
  assert.ok(C.checkSetting(s, '99'), 'below 100 is refused by chronos set');
  assert.ok(C.checkSetting(s, '250.5'), 'whole ms only');
  const doc = fs.readFileSync(path.join(__dirname, '..', 'docs', 'CONFIGURATION.md'), 'utf8');
  assert.ok(doc.includes('`CHRONOS_FAST_MIN_GAP_MS`'), 'chronos docs wrote it into CONFIGURATION.md');
});

test('the loop pause ends early when the gate opens, once per pause, and never later than its own end (real timers)', async () => {
  const nap = new FG.Nap();
  assert.strictEqual(nap.wakeIn(0), false, 'no pause running: nothing to wake');
  let t0 = Date.now(); let p = nap.sleep(250);
  assert.strictEqual(nap.wakeIn(10), true);
  assert.strictEqual(nap.wakeIn(0), false, 'one early end per pause: a swap storm cannot spin the loop');
  await p; const woke = Date.now() - t0;
  assert.ok(woke < 200, `woken by the swap at ~10 ms, not at 250 (took ${woke} ms)`);
  t0 = Date.now(); p = nap.sleep(60);
  assert.strictEqual(nap.wakeIn(500), false, 'a gate that opens after the pause ends changes nothing');
  await p; assert.ok(Date.now() - t0 >= 55, 'the pause ran its own length');
  assert.strictEqual(nap.wakes, 1);
});

test('the daemon is wired: swap kick, the gate on the fast lane, detectAt into act and the executor, one notification from onSettled', () => {
  const s = fs.readFileSync(path.join(__dirname, '..', 'lib', 'daemon.cjs'), 'utf8');
  assert.match(s, /const FAST_MIN_GAP_MS = FG\.gapMs\(envGet\('CHRONOS_FAST_MIN_GAP_MS'\)\)/);
  assert.match(s, /if \(!swapKick\) \{ swapKick = true; swapKickAt = seqKick;/, 'the first swap since the last fast run sets the detection time');
  assert.match(s, /FG\.due\(\{ now: Date\.now\(\), swapKick, blockKick, lastFastStart, gapMs: FAST_MIN_GAP_MS, nextHot \}\) && Date\.now\(\) < nextScan - 500/, 'the fast lane asks the gate and keeps the full-scan guard');
  assert.match(s, /onBlock: \(n\) => \{ blockKick = true; blockTick = true;/, 'a new websocket head is a block tick and carries its block number');
  assert.match(s, /blockWatch\.onBlock\('arbitrum', n\)/, 'the new head is pushed to the Arbitrum price watcher');
  assert.match(s, /seqBlock = n; blockKick = true; blockTick = true;/, 'a new sequencer block is a block tick');
  assert.match(s, /fastScan\(blockTriggered \? 'block' : null\)/, 'a block tick reads every pool fresh at that block');
  assert.match(s, /block → fresh prices \$\{ms\} ms/, 'the engine logs block to fresh prices');
  assert.match(s, /S\.blockLatency = \(S\.blockLatency \|\| \[\]\)\.concat\(/, 'and keeps the samples');
  const lane = s.slice(s.indexOf('FG.due({ now: Date.now()'), s.indexOf("log('fast re-check error"));
  assert.ok(lane.indexOf("budget.canSpendKind('fast'") > 0 && lane.indexOf("budget.canSpendKind('fast'") < lane.indexOf('const fastScan = async'), 'every fast re-check is weighed against the fast share first');
  assert.match(lane, /lastFastStart = fastAt; swapKick = false;/);
  assert.match(lane, /swap → fast re-check \$\{ms\} ms/);
  assert.match(lane, /S\.swapLatency = \(S\.swapLatency \|\| \[\]\)\.concat\(.*\)\.slice\(-240\)/);
  assert.match(s, /await act\(res, deps, why === 'feed' \? kickedAt : null\)/, 'a feed-started full scan passes when it saw the swap');
  assert.match(s, /executor\.execute\(\{ cand: \{ \.\.\.win, routeKey: routeKey\(win\) \}, aave: aaveFor\(win\.runParams\.asset\), px, detectAt \}\)/);
  assert.strictEqual((s.match(/dataDir: DATA, log, spend, onSettled \}\)/g) || []).length, 2, 'both executors report their outcome');
  assert.strictEqual((s.match(/id: 'exec:' \+ r\.txHash/g) || []).length, 1, 'one place notifies a trade');
  const settled = s.slice(s.indexOf('const onSettled = (r) =>'), s.indexOf('let executor = null'));
  assert.match(settled, /id: 'exec:' \+ r\.txHash/, 'and it is onSettled');
  assert.match(settled, /sync\.enqueue\('executions'/);
  assert.match(settled, /nextRealized = 0/);
  assert.match(settled, /noteSuppressed\('daemon:settled', e\)/, 'onSettled never throws into the executor');
  assert.match(settled, /RT\.summary\(RT\.read\(DATA, Date\.now\(\) - 86400000\)\)/);
  assert.match(s, /await nap\.sleep\(250\)/, 'the loop keeps its 250 ms pause; only an event shortens it');
  assert.doesNotMatch(s, /CHRONOS_FEED_MIN_GAP_MS'\) \|\| 250/, 'the full-scan gap default stays 2000');
  assert.match(s, /CHRONOS_FEED_MIN_GAP_MS'\) \|\| 2000/);
});
